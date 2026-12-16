import { createHash, randomUUID } from 'node:crypto'
import { closeSync, lstatSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Card } from '../../shared/board.ts'
import type { Run } from '../../shared/schema.ts'
import type { TeamCard, TeamIssue, TeamOccurrence } from '../../shared/team-board.ts'
import { boardEvidence } from './board-evidence.ts'
import { privateDirectory } from './lease.ts'

const schema = `
  CREATE TABLE cards (id TEXT PRIMARY KEY, fingerprint TEXT UNIQUE, body TEXT NOT NULL) STRICT;
  CREATE TABLE deliveries (run TEXT PRIMARY KEY) STRICT;
  CREATE TABLE failures (
    seq INTEGER PRIMARY KEY, card TEXT NOT NULL REFERENCES cards(id), started INTEGER NOT NULL,
    title TEXT NOT NULL, evidence TEXT NOT NULL
  ) STRICT;
  CREATE INDEX failures_by_card ON failures(card, started DESC, seq DESC);
  CREATE TABLE passes (fingerprint TEXT PRIMARY KEY, started INTEGER NOT NULL, evidence TEXT NOT NULL) STRICT;
  CREATE TABLE verifications (
    seq INTEGER PRIMARY KEY, card TEXT NOT NULL REFERENCES cards(id), evidence TEXT NOT NULL
  ) STRICT;
  CREATE INDEX verified_by_card ON verifications(card, seq DESC);
`

export function withBoard<T>(dir: string, work: (db: DatabaseSync) => T): T {
  const path = join(privateDirectory(dir), 'board.sqlite')
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) closeSync(openSync(path, 'wx', 0o600))
  else if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || stat.mode & 0o077) {
    throw new Error('Invalid Board database')
  }
  const db = new DatabaseSync(path, { timeout: 2000 })
  try {
    db.exec('BEGIN IMMEDIATE')
    const version = db.prepare('PRAGMA user_version').get()?.user_version
    if (version === 0) db.exec(schema)
    // V1 matched without actor or phase. Retain the history but retire those candidate links.
    if (version === 1) db.exec(`
      UPDATE cards SET fingerprint=NULL, body=json_set(body, '$.revision', hex(randomblob(16)))
      WHERE fingerprint IS NOT NULL;
    `)
    if (version === 0 || version === 1) {
      db.exec(`
        CREATE TABLE board_revision (token TEXT NOT NULL) STRICT;
        INSERT INTO board_revision VALUES (hex(randomblob(16)));
        CREATE TRIGGER board_created AFTER INSERT ON cards BEGIN
          UPDATE board_revision SET token=hex(randomblob(16));
        END;
        CREATE TRIGGER board_changed AFTER UPDATE ON cards BEGIN
          UPDATE board_revision SET token=hex(randomblob(16));
        END;
        PRAGMA user_version=2;
      `)
    } else if (version !== 2) throw new Error('Unsupported Board version')
    const result = work(db)
    db.exec('COMMIT')
    return result
  } finally {
    db.close()
  }
}

export function boardRevision(db: DatabaseSync, project: string, members: string[]) {
  // Each visible evidence change also updates its card in the same transaction.
  const { token } = db.prepare('SELECT token FROM board_revision').get()!
  return createHash('sha256').update(JSON.stringify([project, members, token])).digest('hex')
}

export function insertCard(db: DatabaseSync, fields: Omit<Card, 'id' | 'revision'>, fingerprint?: string): Card {
  const card = { ...fields, id: randomUUID(), revision: randomUUID() }
  db.prepare('INSERT INTO cards VALUES (?, ?, ?)').run(card.id, fingerprint ?? null, JSON.stringify(card))
  return card
}

export function saveCard(db: DatabaseSync, card: TeamCard) {
  const { issue, ...fields } = card
  db.prepare('UPDATE cards SET body=? WHERE id=?').run(JSON.stringify({ ...fields, revision: randomUUID() }), card.id)
}

export function verify(db: DatabaseSync, card: TeamCard, candidate: TeamOccurrence, by: string) {
  const event = { ...candidate, by, at: new Date().toISOString() }
  db.prepare('INSERT INTO verifications(card,evidence) VALUES (?,?)').run(card.id, JSON.stringify(event))
  saveCard(db, { ...card, status: 'Done' })
}

function verification(db: DatabaseSync, id: string): TeamIssue['verified'] {
  const row = db.prepare('SELECT evidence FROM verifications WHERE card=? ORDER BY seq DESC LIMIT 1').get(id)
  if (row) return JSON.parse(String(row.evidence))
}

export function getCard(db: DatabaseSync, id: string): TeamCard | undefined {
  const row = db.prepare('SELECT body, fingerprint FROM cards WHERE id=?').get(id)
  if (!row) return
  const card: TeamCard = JSON.parse(String(row.body))
  const failures = db.prepare('SELECT * FROM failures WHERE card=? ORDER BY started DESC, seq DESC').all(id)
  if (!failures.length) return card
  const occurrences: TeamOccurrence[] = failures.map(failure => JSON.parse(String(failure.evidence)))
  const latest = Number(failures[0].started)
  const verified = verification(db, id)
  const recurred = !!verified && latest >= Date.parse(verified.startedAt)
  const after = verified ? Math.max(latest, Date.parse(verified.startedAt)) : latest
  const pass = card.status === 'Done' ? undefined :
    db.prepare('SELECT evidence FROM passes WHERE fingerprint=? AND started>?').get(row.fingerprint, after)
  const candidate = pass ? JSON.parse(String(pass.evidence)) : undefined
  return {
    ...card, title: String(failures[0].title), url: occurrences[0].url,
    issue: { reliable: !!row.fingerprint, occurrences, candidate, verified, recurred },
  }
}

export function deliver(dir: string, run: Run) {
  const evidence = boardEvidence(run)
  const started = Date.parse(run.startedAt)
  withBoard(dir, db => {
    if (!db.prepare('INSERT OR IGNORE INTO deliveries VALUES (?)').run(run.id).changes) return
    const find = db.prepare('SELECT body FROM cards WHERE fingerprint=?')
    const fail = db.prepare('INSERT INTO failures(card,started,title,evidence) VALUES (?,?,?,?)')
    // A later run can reach the Board before a failed upload is retried.
    const pass = db.prepare(`INSERT INTO passes VALUES (?,?,?) ON CONFLICT(fingerprint)
      DO UPDATE SET started=excluded.started, evidence=excluded.evidence WHERE excluded.started>passes.started`)
    for (const { occurrence, fingerprint, title } of evidence) {
      const value = JSON.stringify(occurrence)
      if (!title && (!fingerprint || !pass.run(fingerprint, started, value).changes)) continue
      const row = fingerprint && find.get(fingerprint)
      let card: Card
      if (row) {
        card = JSON.parse(String(row.body))
        if (card.status === 'Done') {
          if (!title) continue
          const verified = verification(db, card.id)
          if (verified && started >= Date.parse(verified.startedAt)) card.status = 'To do'
        }
        saveCard(db, card)
      } else if (title) {
        card = insertCard(db, { kind: 'Bug', status: 'To do', assignee: '', description: '', title }, fingerprint)
      } else continue
      if (title) fail.run(card.id, started, title, value)
    }
  })
}
