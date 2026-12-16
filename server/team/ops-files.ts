import { createHash } from 'node:crypto';
import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync,
  readSync, realpathSync, renameSync, rmSync, statfsSync, writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { acquireLease } from './lease.ts';

export const backupFormat = 'e2e-flow-team-backup';
const leaseName = /^\.lease\.sqlite(?:-journal|-wal|-shm)?$/;
const sqliteMagic = Buffer.from('SQLite format 3\0', 'latin1');
const sidecarSuffixes = ['-wal', '-journal', '-shm'];
const workspaceFiles = new Set(['workspace.sqlite', ...sidecarSuffixes.map(suffix => `workspace.sqlite${suffix}`)]);
const chunkSize = 1 << 20;
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW;
const createFlags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;

export class OpsError extends Error {}

function fail(message: string): never {
  throw new OpsError(message);
}

export type FileEntry = { path: string; size: number };
export type Tree = { directories: string[]; files: FileEntry[] };
export type ManifestFile = FileEntry & { sha256: string };
export type Manifest = {
  format: typeof backupFormat;
  version: 1;
  createdAt: string;
  projects: string[];
  unregisteredProjectDirectories: string[];
  directories: string[];
  files: ManifestFile[];
  totalBytes: number;
  sqlite: { path: string; userVersion: number; quickCheck: 'ok' }[];
  sha256sums: string;
};

function owner(stat: { uid: number }) {
  return stat.uid === process.getuid?.();
}

export function absolutePath(value: unknown, label: string) {
  if (typeof value !== 'string' || !isAbsolute(value) || value !== resolve(value)) {
    fail(`${label} must be an absolute, normalized path`);
  }
  return value;
}

export function within(child: string, parent: string) {
  const path = relative(parent, child);
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function newDirectoryPath(path: string, label: string) {
  absolutePath(path, label);
  if (lstatSync(path, { throwIfNoEntry: false })) fail(`${label} already exists; choose a new path`);
  const parent = dirname(path);
  const stat = lstatSync(parent, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || realpathSync(parent) !== parent) {
    fail(`${label} parent must be an existing directory reached without links`);
  }
}

function privateExisting(path: string, label: string) {
  const stat = lstatSync(absolutePath(path, label), { throwIfNoEntry: false });
  if (!stat?.isDirectory() || realpathSync(path) !== path) fail(`${label} must be an existing directory without links`);
  if (!owner(stat) || (stat.mode & 0o077) !== 0) fail(`${label} must be owned by you and private (mode 0700)`);
}

/** Lists a tree, refusing anything a byte-for-byte copy could not faithfully and safely preserve. */
export function scan(root: string, { excludeLease = false } = {}): Tree {
  const directories: string[] = [];
  const files: FileEntry[] = [];
  const visit = (dir: string, prefix: string) => {
    for (const name of readdirSync(dir).sort()) {
      if (excludeLease && prefix === '' && leaseName.test(name)) continue;
      const path = prefix ? `${prefix}/${name}` : name;
      if (/[\0-\x1f\x7f\\]/.test(name)) fail(`Refusing unusual file name under ${prefix || 'the root'}`);
      const stat = lstatSync(join(dir, name));
      if (stat.isSymbolicLink()) fail(`Refusing symbolic link: ${path}`);
      if (!owner(stat)) fail(`Refusing entry owned by another user: ${path}`);
      if (stat.isDirectory()) {
        directories.push(path);
        visit(join(dir, name), path);
      } else if (stat.isFile()) {
        if (stat.nlink !== 1) fail(`Refusing hard-linked file: ${path}`);
        files.push({ path, size: stat.size });
      } else {
        fail(`Refusing special file: ${path}`);
      }
    }
  };
  visit(root, '');
  return { directories, files };
}

function writeAll(fd: number, buffer: Buffer, length: number) {
  for (let offset = 0; offset < length;) offset += writeSync(fd, buffer, offset, length - offset);
}

function stable(before: ReturnType<typeof fstatSync>, after: ReturnType<typeof fstatSync>) {
  return before.ino === after.ino && before.dev === after.dev && before.size === after.size &&
    before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs;
}

/** Streams a regular file into a hash and, optionally, a new owner-only file. */
function stream(source: string, target?: string) {
  const input = openSync(source, readFlags);
  let output: number | undefined;
  try {
    const before = fstatSync(input);
    if (!before.isFile() || before.nlink !== 1) fail(`Refusing non-regular or linked file: ${source}`);
    if (target !== undefined) output = openSync(target, createFlags, 0o600);
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(chunkSize);
    let size = 0;
    for (let read; (read = readSync(input, buffer, 0, chunkSize, null)) > 0; size += read) {
      hash.update(buffer.subarray(0, read));
      if (output !== undefined) writeAll(output, buffer, read);
    }
    if (output !== undefined) fsyncSync(output);
    const after = fstatSync(input);
    if (!stable(before, after) || after.size !== size) fail(`File changed while it was read: ${source}`);
    return { size, sha256: hash.digest('hex') };
  } finally {
    closeSync(input);
    if (output !== undefined) closeSync(output);
  }
}

function writeNew(path: string, text: string) {
  const fd = openSync(path, createFlags, 0o600);
  try {
    const buffer = Buffer.from(text);
    writeAll(fd, buffer, buffer.length);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function readRegular(path: string, limit: number) {
  const fd = openSync(path, readFlags);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) fail(`Unexpected backup file: ${path}`);
    const buffer = Buffer.alloc(stat.size);
    for (let offset = 0; offset < stat.size;) {
      const read = readSync(fd, buffer, offset, stat.size - offset, offset);
      if (!read) fail(`Backup file changed while it was read: ${path}`);
      offset += read;
    }
    return buffer.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

function syncDirectory(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function sha256(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

function isSqlite(path: string) {
  const fd = openSync(path, readFlags);
  try {
    const header = Buffer.alloc(16);
    return readSync(fd, header, 0, 16, 0) === 16 && header.equals(sqliteMagic);
  } finally {
    closeSync(fd);
  }
}

type SqliteResult = { path: string; userVersion: number; projects?: string[] };

/**
 * Opens a scratch copy of each SQLite database with its journal, so recovery or checks never
 * modify the workspace, the backup or the restored files.
 */
function checkSqlite(dataRoot: string, files: string[]): SqliteResult[] {
  const present = new Set(files);
  const results: SqliteResult[] = [];
  const scratch = mkdtempSync(join(tmpdir(), 'e2e-flow-ops-'));
  try {
    for (const path of files) {
      const sidecar = sidecarSuffixes.find(suffix => path.endsWith(suffix));
      if (sidecar && present.has(path.slice(0, -sidecar.length))) continue;
      if (!isSqlite(join(dataRoot, path))) {
        if (path.endsWith('.sqlite')) fail(`Not a SQLite database: ${path}`);
        continue;
      }
      const copy = join(mkdtempSync(join(scratch, 'db-')), 'check.sqlite');
      stream(join(dataRoot, path), copy);
      for (const suffix of ['-wal', '-journal']) {
        if (present.has(path + suffix)) stream(join(dataRoot, path + suffix), copy + suffix);
      }
      let db: DatabaseSync | undefined;
      try {
        db = new DatabaseSync(copy);
        const rows = db.prepare('PRAGMA quick_check').all();
        if (rows.length !== 1 || Object.values(rows[0])[0] !== 'ok') fail(`SQLite consistency check failed: ${path}`);
        const userVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version);
        const result: SqliteResult = { path, userVersion };
        if (path === 'workspace.sqlite') {
          if (userVersion !== 1 && userVersion !== 2) fail('Unsupported workspace database version');
          const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => row.name);
          const required = ['users', 'projects', 'memberships', 'runners'];
          if (userVersion === 2) required.push('membership_grants');
          for (const table of required) {
            if (!tables.includes(table)) fail(`Workspace database lacks the ${table} table`);
          }
          result.projects = db.prepare('SELECT slug FROM projects ORDER BY slug').all().map(row => String(row.slug));
        }
        results.push(result);
      } catch (error) {
        if (error instanceof OpsError) throw error;
        fail(`SQLite consistency check failed: ${path}`);
      } finally {
        db?.close();
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return results;
}

function completeness(tree: Tree, sqlite: SqliteResult[]) {
  const workspace = sqlite.find(result => result.path === 'workspace.sqlite');
  if (!workspace?.projects) fail('Incomplete workspace: workspace.sqlite is missing');
  if (!tree.directories.includes('projects')) fail('Incomplete workspace: the projects directory is missing');
  const directories = tree.directories.filter(path => /^projects\/[^/]+$/.test(path)).map(path => path.slice(9));
  const missing = workspace.projects.filter(slug => !directories.includes(slug));
  if (missing.length) fail(`Incomplete workspace: missing project directories ${missing.join(', ')}`);
  return { projects: workspace.projects, unregistered: directories.filter(slug => !workspace.projects!.includes(slug)) };
}

function sums(files: ManifestFile[]) {
  return files.map(file => `${file.sha256}  data/${file.path}\n`).join('');
}

function ordered(files: ManifestFile[]) {
  // The server cannot open a restored workspace without workspace.sqlite, so it is written last.
  return [...files.filter(file => !workspaceFiles.has(file.path)), ...files.filter(file => workspaceFiles.has(file.path))];
}

export function backup(root: string, destination: string) {
  absolutePath(root, 'E2E_FLOW_TEAM_DIR');
  newDirectoryPath(destination, 'Backup destination');
  if (within(destination, root) || within(root, destination)) fail('Backup destination must be outside the workspace');
  const release = acquireLease(root, 'offline');
  let created = false;
  try {
    const tree = scan(root, { excludeLease: true });
    mkdirSync(destination, { mode: 0o700 });
    created = true;
    const data = join(destination, 'data');
    mkdirSync(data, { mode: 0o700 });
    for (const path of tree.directories) mkdirSync(join(data, path), { mode: 0o700 });
    const files = tree.files.map(file => ({ path: file.path, ...stream(join(root, file.path), join(data, file.path)) }));
    if (JSON.stringify(scan(root, { excludeLease: true })) !== JSON.stringify(tree)) fail('Workspace changed during backup');
    const sqlite = checkSqlite(data, files.map(file => file.path));
    const { projects, unregistered } = completeness(tree, sqlite);
    const list = sums(files);
    writeNew(join(destination, 'SHA256SUMS'), list);
    const manifest: Manifest = {
      format: backupFormat, version: 1, createdAt: new Date().toISOString(), projects,
      unregisteredProjectDirectories: unregistered, directories: tree.directories, files,
      totalBytes: files.reduce((total, file) => total + file.size, 0),
      sqlite: sqlite.map(({ path, userVersion }) => ({ path, userVersion, quickCheck: 'ok' as const })),
      sha256sums: sha256(list),
    };
    for (const path of [...tree.directories].reverse()) syncDirectory(join(data, path));
    syncDirectory(data);
    // The manifest appears last and atomically: a backup without it is incomplete.
    writeNew(join(destination, 'manifest.json.partial'), `${JSON.stringify(manifest, null, 2)}\n`);
    renameSync(join(destination, 'manifest.json.partial'), join(destination, 'manifest.json'));
    syncDirectory(destination);
    return summary(destination, manifest);
  } catch (error) {
    if (created) rmSync(destination, { recursive: true, force: true });
    throw error;
  } finally {
    release();
  }
}

function summary(path: string, manifest: Manifest) {
  return {
    path, createdAt: manifest.createdAt, files: manifest.files.length, bytes: manifest.totalBytes,
    projects: manifest.projects, unregisteredProjectDirectories: manifest.unregisteredProjectDirectories,
    sqlite: manifest.sqlite.map(item => item.path),
  };
}

const safePath = /^(?!\.{1,2}(?:\/|$))[^/\0-\x1f\x7f\\]+(?:\/(?!\.{1,2}(?:\/|$))[^/\0-\x1f\x7f\\]+)*$/;

function parseManifest(text: string): Manifest {
  let value: Manifest;
  try {
    value = JSON.parse(text);
  } catch {
    fail('Backup manifest is not valid JSON');
  }
  const strings = (items: unknown) => Array.isArray(items) && items.every(item => typeof item === 'string');
  if (value?.format !== backupFormat || value.version !== 1 || !strings(value.projects) ||
    !strings(value.unregisteredProjectDirectories) || !strings(value.directories) || !Array.isArray(value.files) ||
    !Array.isArray(value.sqlite) || typeof value.sha256sums !== 'string' || !Number.isSafeInteger(value.totalBytes)) {
    fail('Unsupported or damaged backup manifest');
  }
  for (const file of value.files) {
    if (typeof file?.path !== 'string' || !Number.isSafeInteger(file.size) || file.size < 0 ||
      typeof file.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256)) fail('Damaged backup manifest entry');
  }
  for (const path of [...value.directories, ...value.files.map(file => file.path)]) {
    if (!safePath.test(path) || leaseName.test(path)) fail('Backup manifest contains an unsafe path');
  }
  return value;
}

/** Checks a backup completely without changing it. */
export function verify(backupDir: string) {
  privateExisting(backupDir, 'Backup');
  const top = readdirSync(backupDir).sort();
  if (!top.includes('manifest.json')) fail('Backup is incomplete: manifest.json is missing');
  if (JSON.stringify(top) !== JSON.stringify(['SHA256SUMS', 'data', 'manifest.json'])) {
    fail('Backup has unexpected or missing top-level entries');
  }
  const manifest = parseManifest(readRegular(join(backupDir, 'manifest.json'), 256 * 1024 * 1024));
  const data = join(backupDir, 'data');
  privateExisting(data, 'Backup data directory');
  const tree = scan(data);
  const expected = { directories: manifest.directories, files: manifest.files.map(({ path, size }) => ({ path, size })) };
  if (JSON.stringify(tree) !== JSON.stringify(expected)) fail('Backup contents do not match the manifest');
  const list = readRegular(join(backupDir, 'SHA256SUMS'), 256 * 1024 * 1024);
  if (list !== sums(manifest.files) || sha256(list) !== manifest.sha256sums) fail('SHA256SUMS does not match the manifest');
  for (const file of manifest.files) {
    const actual = stream(join(data, file.path));
    if (actual.size !== file.size || actual.sha256 !== file.sha256) fail(`Checksum mismatch: ${file.path}`);
  }
  const sqlite = checkSqlite(data, manifest.files.map(file => file.path));
  const { projects } = completeness(tree, sqlite);
  if (JSON.stringify(projects) !== JSON.stringify(manifest.projects)) fail('Backup projects do not match the manifest');
  return { manifest, summary: summary(backupDir, manifest) };
}

export function restore(backupDir: string, target: string, live?: string) {
  const { manifest } = verify(backupDir);
  newDirectoryPath(target, 'Restore target');
  if (within(target, backupDir) || within(backupDir, target)) fail('Restore target must be outside the backup');
  if (live && (within(target, live) || within(live, target))) fail('Restore target must be outside the current workspace');
  mkdirSync(target, { mode: 0o700 });
  let release: (() => void) | undefined;
  try {
    // Holding the new root's lease keeps a server from starting on a partial restore.
    release = acquireLease(target, 'offline');
    const data = join(backupDir, 'data');
    for (const path of manifest.directories) mkdirSync(join(target, path), { mode: 0o700 });
    for (const file of ordered(manifest.files)) {
      const copied = stream(join(data, file.path), join(target, file.path));
      if (copied.size !== file.size || copied.sha256 !== file.sha256) fail(`Backup changed during restore: ${file.path}`);
    }
    for (const path of [...manifest.directories].reverse()) syncDirectory(join(target, path));
    syncDirectory(target);
    const tree = scan(target, { excludeLease: true });
    const expected = { directories: manifest.directories, files: manifest.files.map(({ path, size }) => ({ path, size })) };
    if (JSON.stringify(tree) !== JSON.stringify(expected)) fail('Restored files do not match the manifest');
    for (const file of manifest.files) {
      if (stream(join(target, file.path)).sha256 !== file.sha256) fail(`Restored checksum mismatch: ${file.path}`);
    }
    return { ...summary(target, manifest), from: backupDir };
  } catch (error) {
    release?.();
    release = undefined;
    rmSync(target, { recursive: true, force: true });
    throw error;
  } finally {
    release?.();
  }
}

const assetName = /^([0-9a-f]{64})(?:\.[a-z0-9]{1,8})?$/;

function category(name: string) {
  if (/^history\.sqlite/.test(name)) return 'history';
  if (name === 'runs') return 'runs';
  if (name === 'bug-delivery') return 'bugDelivery';
  if (name === 'assets') return 'assets';
  if (name === 'board' || /^board\.sqlite/.test(name)) return 'board';
  return 'other';
}

/** Records each known asset digest found in a file as hex text or as raw 32 bytes. */
function references(path: string, known: Map<string, Buffer>, found: Set<string>) {
  const fd = openSync(path, readFlags);
  try {
    const overlap = 63;
    const buffer = Buffer.allocUnsafe(chunkSize + overlap);
    let kept = 0;
    for (let read; (read = readSync(fd, buffer, kept, chunkSize, null)) > 0;) {
      const view = buffer.subarray(0, kept + read);
      // A digest can sit beside other hex characters in a database record, so check every window.
      for (const match of view.toString('latin1').matchAll(/[0-9a-fA-F]{64,}/g)) {
        const run = match[0].toLowerCase();
        for (let start = 0; start + 64 <= run.length; start++) {
          const hash = run.slice(start, start + 64);
          if (known.has(hash)) found.add(hash);
        }
      }
      for (const [hash, raw] of known) if (!found.has(hash) && view.includes(raw)) found.add(hash);
      kept = Math.min(overlap, view.length);
      view.copy(buffer, 0, view.length - kept);
    }
  } finally {
    closeSync(fd);
  }
}

type Bucket = { count: number; bytes: number };
const bucket = (): Bucket => ({ count: 0, bytes: 0 });
const add = (target: Bucket, bytes: number) => { target.count++; target.bytes += bytes; };

/** Reports disk use for review. It never deletes and never recommends deleting evidence. */
export function diskUsage(root: string) {
  absolutePath(root, 'E2E_FLOW_TEAM_DIR');
  const release = acquireLease(root, 'admin');
  try {
    const tree = scan(root, { excludeLease: true });
    const lease = readdirSync(root).filter(name => leaseName.test(name))
      .reduce((total, name) => total + lstatSync(join(root, name)).size, 0);
    const workspace = bucket();
    const other = bucket();
    const sidecars = bucket();
    const projects = new Map<string, {
      slug: string; bytes: number; categories: Record<string, Bucket>; files: FileEntry[];
    }>();
    for (const path of tree.directories) {
      const match = /^projects\/([^/]+)$/.exec(path);
      if (match) projects.set(match[1], { slug: match[1], bytes: 0, categories: {}, files: [] });
    }
    for (const file of tree.files) {
      if (sidecarSuffixes.some(suffix => file.path.endsWith(suffix))) add(sidecars, file.size);
      const [first, slug, name] = file.path.split('/');
      const project = first === 'projects' && name !== undefined ? projects.get(slug) : undefined;
      if (project) {
        project.bytes += file.size;
        add(project.categories[category(name)] ??= bucket(), file.size);
        project.files.push(file);
      } else if (workspaceFiles.has(file.path)) {
        add(workspace, file.size);
      } else {
        add(other, file.size);
      }
    }
    const report = [...projects.values()].map(project => {
      const assets = project.files.filter(file => file.path.split('/')[2] === 'assets');
      const known = new Map<string, Buffer>();
      for (const file of assets) {
        const hash = assetName.exec(file.path.slice(file.path.lastIndexOf('/') + 1))?.[1];
        if (hash) known.set(hash, Buffer.from(hash, 'hex'));
      }
      const found = new Set<string>();
      for (const file of project.files) {
        if (file.path.split('/')[2] !== 'assets') references(join(root, file.path), known, found);
      }
      const referenced = bucket();
      const noReference = bucket();
      const unrecognized = bucket();
      const mismatched: string[] = [];
      for (const file of assets) {
        const hash = assetName.exec(file.path.slice(file.path.lastIndexOf('/') + 1))?.[1];
        if (!hash) {
          add(unrecognized, file.size);
          continue;
        }
        if (stream(join(root, file.path)).sha256 !== hash) mismatched.push(file.path.split('/').slice(2).join('/'));
        add(found.has(hash) ? referenced : noReference, file.size);
      }
      return {
        slug: project.slug, bytes: project.bytes, categories: project.categories,
        assets: { referenced, noReferenceFound: noReference, unrecognizedNames: unrecognized, digestMismatches: mismatched },
      };
    });
    const fs = statfsSync(root);
    return {
      dryRun: true,
      deleted: 0,
      root,
      totalBytes: tree.files.reduce((total, file) => total + file.size, 0),
      filesystem: { freeBytes: fs.bavail * fs.bsize, totalBytes: fs.blocks * fs.bsize },
      workspace, leaseBytes: lease, sqliteSidecars: sidecars, otherRootFiles: other,
      projects: report,
      note: 'Preview only; nothing was deleted. Evidence with no reference found may still be needed by ' +
        'approvals, issues, exports or retained bundles, so keep it unless you have confirmed otherwise. ' +
        'Only a stopped-workspace backup preserves data; there is no automatic pruning.',
    };
  } finally {
    release();
  }
}
