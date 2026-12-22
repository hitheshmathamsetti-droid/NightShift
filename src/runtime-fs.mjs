import fs from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

// Trust the installed module location, never argv, cwd, checkpoint data or environment.
const projectRoot = fs.realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const projectIdentity = fs.lstatSync(projectRoot, { bigint: true });
export const runtimeRoot = join(projectRoot, '.runtime');
const runStore = join(runtimeRoot, 'runs');
const runIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let rootIdentity;
const noFollow = fs.constants.O_NOFOLLOW ?? 0;

export class RuntimePathError extends Error {
  constructor() {
    super('Runtime filesystem access refused');
    this.name = 'RuntimePathError';
    this.code = 'ERR_RUNTIME_PATH';
  }
}
const refuse = () => { throw new RuntimePathError(); };
const same = (a, b) => a.dev === b.dev && a.ino === b.ino;

function component(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(value) ||
      value === '.' || value === '..' || value.endsWith('.') ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) refuse();
}

function contained(base, path) {
  const suffix = relative(base, path);
  return suffix !== '' && !isAbsolute(suffix) && !suffix.split(sep).includes('..');
}

function lexicalPath(input) {
  if (typeof input !== 'string' || !input || /[\u0000-\u001f\u007f]/.test(input) ||
      /^[\\/]{2}/.test(input) || input.startsWith('\\') ||
      /^[A-Za-z]:(?![\\/])/.test(input) ||
      (win32.isAbsolute(input) && !isAbsolute(input)) ||
      (process.platform === 'win32' && isAbsolute(input) && !/^[A-Za-z]:[\\/]/.test(input)) ||
      input.split(/[\\/]/).some(p => p === '.' || p === '..')) refuse();

  // Preserve the programmatic API: relative paths are project-relative and
  // must already name a descendant of .runtime. Never reinterpret a rejection.
  const candidate = isAbsolute(input) ? input : resolve(projectRoot, input);
  if (!contained(runtimeRoot, candidate)) refuse();
  const parts = relative(runtimeRoot, candidate).split(sep);
  for (const part of parts) component(part);
  return join(runtimeRoot, ...parts);
}

function lstat(path, missing = false) {
  try { return fs.lstatSync(path, { bigint: true }); }
  catch (error) {
    if (missing && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

function privateObject(stat) {
  // Windows ACLs must be provisioned by the operator; POSIX writable sharing is refused.
  if (process.platform !== 'win32' &&
      ((stat.mode & 0o022n) !== 0n || stat.uid !== BigInt(process.getuid()))) refuse();
}

function directoryState(path) {
  const stat = lstat(path);
  if (stat.isSymbolicLink() || !stat.isDirectory()) refuse();
  if (relative(path, fs.realpathSync(path)) !== '') refuse();
  privateObject(stat);
  return stat;
}

function checkChain(chain) {
  if (!same(projectIdentity, directoryState(projectRoot))) refuse();
  for (const [path, identity] of chain) {
    if (!same(identity, directoryState(path))) refuse();
  }
}

function makeDirectory(path) {
  try { fs.mkdirSync(path, { mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
}

function directoryChain(path, create) {
  if (!same(projectIdentity, directoryState(projectRoot))) refuse();
  if (!lstat(runtimeRoot, true) && create) makeDirectory(runtimeRoot);
  const root = directoryState(runtimeRoot);
  if (rootIdentity && !same(rootIdentity, root)) refuse();
  rootIdentity ??= root;
  const chain = [[runtimeRoot, root]];
  let current = runtimeRoot;
  const suffix = relative(runtimeRoot, path);
  for (const part of suffix ? suffix.split(sep) : []) {
    checkChain(chain);
    current = join(current, part);
    if (!lstat(current, true) && create) makeDirectory(current);
    chain.push([current, directoryState(current)]);
  }
  checkChain(chain);
  return chain;
}

function prepare(input) {
  const path = lexicalPath(input);
  return { path, chain: directoryChain(dirname(path), false) };
}

function fileState(info, missing = false) {
  checkChain(info.chain);
  const stat = lstat(info.path, missing);
  if (!stat) return undefined;
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1n ||
      relative(info.path, fs.realpathSync(info.path)) !== '') refuse();
  privateObject(stat);
  return stat;
}

function verifyHandle(info, fd, expected) {
  const actual = fs.fstatSync(fd, { bigint: true });
  const current = fileState(info);
  if (!actual.isFile() || actual.nlink !== 1n || !same(actual, current) ||
      (expected && !same(actual, expected))) refuse();
  return actual;
}

function withFile(info, flags, create, consume) {
  const before = fileState(info, create);
  // Never truncate a path before validating its opened handle. Exclusive creation
  // also refuses pre-existing symlinks, junctions and hard links at new leaves.
  const fd = fs.openSync(info.path,
    flags | noFollow | (before ? 0 : fs.constants.O_CREAT | fs.constants.O_EXCL), 0o600);
  try {
    const identity = verifyHandle(info, fd, before);
    const result = consume(fd);
    verifyHandle(info, fd, identity);
    return result;
  } finally { fs.closeSync(fd); }
}

export function ensureRuntimeDirectory(input, { create = true } = {}) {
  const path = lexicalPath(input);
  directoryChain(path, create);
  return path;
}

export function allocateRuntimeRun() {
  const chain = directoryChain(runStore, true);
  const id = randomUUID();
  const path = join(runStore, id);
  checkChain(chain);
  // Non-recursive: an existing entry, including a link, is never adopted.
  fs.mkdirSync(path, { mode: 0o700 });
  const identity = directoryState(path);
  checkChain([...chain, [path, identity]]);
  return { id, path };
}

function isRunId(value) {
  return typeof value === 'string' && value.length === 36 && runIdPattern.test(value);
}

export function selectRuntimeRun(id) {
  if (!isRunId(id)) refuse();
  let chain;
  try {
    chain = directoryChain(runStore, false);
  } catch (error) {
    if (error.code === 'ENOENT') refuse();
    throw error;
  }
  // The CLI ID is only a selector. Path components come from existing entries
  // in the private, fixed run store, never from the CLI. Unknown IDs create nothing.
  const entry = fs.readdirSync(runStore).find(name => isRunId(name) && name === id);
  checkChain(chain);
  if (!entry) refuse();
  const path = join(runStore, entry);
  const identity = directoryState(path);
  checkChain([...chain, [path, identity]]);
  return path;
}

export function runtimeFileExists(input) {
  return Boolean(fileState(prepare(input), true));
}

export function appendRuntimeText(dir, name, text) {
  component(name);
  const path = lexicalPath(dir);
  directoryChain(path, false);
  withFile(prepare(join(path, name)), fs.constants.O_WRONLY | fs.constants.O_APPEND, true, fd => {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  });
}

export function readRuntimeJson(input) {
  return withFile(prepare(input), fs.constants.O_RDONLY, false,
    fd => JSON.parse(fs.readFileSync(fd, 'utf8')));
}

export function saveRuntimeJson(input, value) {
  // Serialize before path checks: a caller's toJSON hook must not run between them.
  const text = JSON.stringify(value, null, 2);
  const target = prepare(input);
  const previous = fileState(target, true);
  const temporary = {
    path: join(dirname(target.path), `.checkpoint-${randomUUID()}.tmp`),
    chain: target.chain,
  };
  checkChain(temporary.chain);
  let staged;
  // A fresh, exclusive temporary file replaces the predictable, truncating .tmp path.
  const fd = fs.openSync(temporary.path, fs.constants.O_WRONLY | fs.constants.O_CREAT |
    fs.constants.O_EXCL | noFollow, 0o600);
  try {
    staged = verifyHandle(temporary, fd);
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
    verifyHandle(temporary, fd, staged);
  } finally { fs.closeSync(fd); }
  if (!same(staged, fileState(temporary))) refuse();
  const current = fileState(target, true);
  if (previous ? !current || !same(previous, current) : current) refuse();
  checkChain(temporary.chain);
  // Portable Node has no directory-handle-relative rename/open API on Windows.
  // Rechecks detect observed swaps but do not defeat a hostile same-user process
  // changing parents in the remaining syscall window. Private directories and
  // single-writer ownership are required; this is not an OS sandbox.
  fs.renameSync(temporary.path, target.path);
  if (!same(staged, fileState(target))) refuse();
  // On failure retain the unique staging file as evidence; do not unlink by a
  // potentially raced path. A killed writer's orphan is never treated as a checkpoint.
}
