import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function privateDirectory(path: string) {
  const stat = lstatSync(path);
  if (!isAbsolute(path) || realpathSync(path) !== resolve(path) || !stat.isDirectory() ||
    stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) {
    throw new Error('Expected an absolute owner-only workspace directory without links');
  }
  return path;
}

export function acquireLease(root: string, mode: 'offline' | 'server' | 'admin' = 'offline'): () => void {
  const file = join(privateDirectory(root), '.lease.sqlite');
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Invalid workspace lease');
  const db = new DatabaseSync(file);
  try {
    // Rollback-journal mode allows a single reserved writer (server) plus admin readers.
    // Offline maintenance requires an exclusive lock. Process exit releases all locks.
    if (db.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'delete') throw new Error();
    db.exec(mode === 'offline' ? 'BEGIN EXCLUSIVE' : mode === 'server' ? 'BEGIN IMMEDIATE' : 'BEGIN');
    db.prepare('SELECT COUNT(*) FROM sqlite_schema').get();
    return () => db.close();
  } catch {
    db.close();
    throw new Error('Workspace in use or unavailable');
  }
}
