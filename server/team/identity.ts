import { createHash, createPublicKey, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { roles, type Role, type TeamSession } from '../../shared/team.ts';
import { privateDirectory } from './lease.ts';

export const identifier = /^[a-z][a-z0-9-]{0,47}$/;
export const sessionSeconds = 8 * 3600;
export const cookieName = '__Host-e2e-flow';

function passwordHash(password: string, salt: Uint8Array) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

export function validPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 12 && value.length <= 256 && !/[\r\n\0]/.test(value);
}

export function validateKey(spki: string) {
  const key = createPublicKey({ key: Buffer.from(spki, 'base64'), type: 'spki', format: 'der' });
  if (key.asymmetricKeyType !== 'ed25519' ||
    key.export({ type: 'spki', format: 'der' }).toString('base64') !== spki) throw new Error('Invalid public key');
  return key;
}

const grants = `
  CREATE TABLE membership_grants (
    project TEXT NOT NULL, handle TEXT NOT NULL, generation TEXT NOT NULL,
    PRIMARY KEY (project,handle),
    FOREIGN KEY (project,handle) REFERENCES memberships(project,handle) ON DELETE CASCADE
  ) STRICT;
  INSERT INTO membership_grants SELECT project,handle,hex(randomblob(16)) FROM memberships;
  CREATE TRIGGER membership_created AFTER INSERT ON memberships BEGIN
    INSERT INTO membership_grants VALUES (NEW.project, NEW.handle, hex(randomblob(16)));
  END;
  CREATE TRIGGER membership_regranted AFTER UPDATE OF role ON memberships BEGIN
    UPDATE membership_grants SET generation=hex(randomblob(16))
      WHERE project=NEW.project AND handle=NEW.handle;
  END;
  PRAGMA user_version=2;
`;

export class UpgradeRequired extends Error {}

export function openIdentities(root: string, initialize = false, mode: 'current' | 'upgrade' | 'list' = 'current') {
  const path = join(privateDirectory(root), 'workspace.sqlite');
  if (initialize) closeSync(openSync(path, 'wx', 0o600));
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) {
    throw new Error('Invalid workspace database');
  }
  const db = new DatabaseSync(path, { readOnly: mode === 'list', timeout: 2000 });
  try {
    if (initialize || mode === 'upgrade') db.exec('BEGIN IMMEDIATE');
    if (initialize) {
      mkdirSync(join(root, 'projects'), { mode: 0o700 });
      db.exec(`
        CREATE TABLE users (
          handle TEXT PRIMARY KEY, salt BLOB NOT NULL, digest BLOB NOT NULL,
          version INTEGER NOT NULL DEFAULT 1, enabled INTEGER NOT NULL DEFAULT 1, admin INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE projects (slug TEXT PRIMARY KEY) STRICT;
        CREATE TABLE memberships (
          project TEXT NOT NULL REFERENCES projects(slug), handle TEXT NOT NULL REFERENCES users(handle),
          role TEXT NOT NULL CHECK (role IN ('viewer','contributor','reviewer')), PRIMARY KEY (project,handle)
        ) STRICT;
        CREATE TABLE runners (
          project TEXT NOT NULL REFERENCES projects(slug), id TEXT NOT NULL, spki TEXT UNIQUE NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (project,id)
        ) STRICT;
        PRAGMA user_version=1;
      `);
    }
    const version = db.prepare('PRAGMA user_version').get()?.user_version;
    if (version !== 1 && version !== 2) throw new Error('Unsupported workspace database');
    if (version === 1 && !initialize && mode === 'current') throw new UpgradeRequired();
    privateDirectory(join(root, 'projects'));
    if (initialize || mode === 'upgrade') {
      if (version === 1) db.exec(grants);
      db.exec('COMMIT');
    }
    return db;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    db.close();
    throw error;
  }
}

export async function setPassword(db: DatabaseSync, handle: string, password: string, admin = false) {
  if (!identifier.test(handle) || !validPassword(password)) throw new Error('Invalid account');
  const salt = randomBytes(16);
  const digest = await passwordHash(password, salt);
  db.prepare(`INSERT INTO users(handle,salt,digest,admin) VALUES(?,?,?,?)
    ON CONFLICT(handle) DO UPDATE SET salt=excluded.salt, digest=excluded.digest,
      enabled=1, version=users.version+1`).run(handle, salt, digest, Number(admin));
}

function sessionHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function cookieHash(cookie?: string) {
  const values = cookie?.split(/;\s*/).filter(item => item.startsWith(`${cookieName}=`));
  if (values?.length !== 1) return;
  const token = values[0].slice(cookieName.length + 1);
  if (/^[A-Za-z0-9_-]{43}$/.test(token)) return sessionHash(token);
}

type Session = { id: string; handle: string; version: number; expires: number };

export function workspace(root: string) {
  const db = openIdentities(root);
  const sessions = new Map<string, Session>();
  const attempts = new Map<string, { until: number; count: number }>();
  let active = 0;

  function logout(cookie?: string) {
    const key = cookieHash(cookie);
    if (key) sessions.delete(key);
  }

  function session(cookie?: string): TeamSession | null {
    const key = cookieHash(cookie);
    return key ? current(key) : null;
  }

  function current(key: string): TeamSession | null {
    const state = sessions.get(key);
    if (!state) return null;
    const user = db.prepare('SELECT admin FROM users WHERE handle=? AND enabled=1 AND version=?')
      .get(state.handle, state.version);
    if (!user || state.expires <= Date.now()) {
      sessions.delete(key);
      return null;
    }
    const projects = db.prepare('SELECT project AS slug,role FROM memberships WHERE handle=? ORDER BY project')
      .all(state.handle).map(row => {
        if (!roles.includes(row.role as Role) || !identifier.test(String(row.slug))) throw new Error('Invalid membership');
        return { slug: String(row.slug), role: row.role as Role };
      });
    return { handle: state.handle, admin: Boolean(user.admin), projects };
  }

  function limited(key: string, limit: number) {
    const now = Date.now();
    const entry = attempts.get(key);
    if (entry && entry.until > now) return ++entry.count > limit;
    if (attempts.size >= 4096) {
      for (const [name, item] of attempts) if (item.until <= now) attempts.delete(name);
      if (attempts.size >= 4096) return true;
    }
    attempts.set(key, { count: 1, until: now + 60_000 });
    return false;
  }

  async function login(handle: string, password: string, ip: string, cookie?: string) {
    if (active >= 4 || limited(`ip:${ip}`, 40) || limited(`user:${handle}`, 10)) return 'limited';
    active++;
    try {
      const record = db.prepare('SELECT salt,digest,version FROM users WHERE handle=? AND enabled=1').get(handle);
      const digest = await passwordHash(password, record ? record.salt as Uint8Array : randomBytes(16));
      if (!record || !timingSafeEqual(digest, record.digest as Uint8Array)) return null;
      logout(cookie);
      for (const [key, state] of sessions) if (state.expires <= Date.now()) sessions.delete(key);
      if (sessions.size >= 4096) return 'limited';
      const token = randomBytes(32).toString('base64url');
      sessions.set(sessionHash(token), { id: randomUUID(), handle, version: Number(record.version),
        expires: Date.now() + sessionSeconds * 1000 });
      attempts.delete(`user:${handle}`);
      return token;
    } finally {
      active--;
    }
  }

  return {
    login, logout, session,
    instance: randomUUID(),
    // A grant change between two checks must invalidate work even when the final role is identical.
    sessionRef(cookie: string | undefined, project: string) {
      const key = cookieHash(cookie);
      const state = key && sessions.get(key);
      if (!state) return;
      const row = db.prepare('SELECT generation FROM membership_grants WHERE project=? AND handle=?')
        .get(project, state.handle);
      if (row) return `${state.id}:${row.generation}`;
    },
    activeRole(ref: string, handle: string, slug: string) {
      const [id, grant] = ref.split(':');
      if (!grant) return;
      for (const state of sessions.values()) {
        if (state.id === id && state.handle === handle && state.expires > Date.now()) {
          const row = db.prepare(`SELECT role FROM memberships
            JOIN membership_grants USING(project,handle) JOIN users USING(handle)
            WHERE project=? AND handle=? AND enabled=1 AND version=? AND generation=?`)
            .get(slug, handle, state.version, grant);
          return row?.role as Role | undefined;
        }
      }
    },
    projectDir(slug: string) {
      if (!identifier.test(slug)) throw new Error('Invalid project');
      return privateDirectory(join(root, 'projects', slug));
    },
    members(slug: string) {
      return db.prepare(`SELECT handle FROM memberships JOIN users USING(handle)
        WHERE project=? AND enabled=1 ORDER BY handle`).all(slug).map(row => String(row.handle));
    },
    runners(slug: string) {
      return db.prepare('SELECT id,spki FROM runners WHERE project=? AND enabled=1').all(slug)
        .map(row => ({ id: String(row.id), spki: String(row.spki) }));
    },
    close() { sessions.clear(); db.close(); },
  };
}

export type Workspace = ReturnType<typeof workspace>;
