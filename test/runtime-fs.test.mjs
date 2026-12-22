import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { allocateRuntimeRun, appendRuntimeText, ensureRuntimeDirectory, readRuntimeJson, runtimeFileExists, runtimeRoot, saveRuntimeJson, selectRuntimeRun } from '../src/runtime-fs.mjs';

const root = ensureRuntimeDirectory(`.runtime/security-${randomUUID()}`);
fs.mkdirSync('coverage', { recursive: true });
const outside = fs.mkdtempSync(resolve('coverage', 'guard-fixtures-'));
const marker = '{"marker":"synthetic-unchanged"}';
const refused = { code: 'ERR_RUNTIME_PATH' };
const dir = name => ensureRuntimeDirectory(join(root, name));
function link(t, target, path, type = 'dir') {
  try {
    fs.symlinkSync(target, path, process.platform === 'win32' && type === 'dir' ? 'junction' : type);
    return true;
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) throw error;
    t.skip(`OS does not permit ${type} links: ${error.code}`);
    return false;
  }
}

test('valid nested and authorized absolute paths preserve append, atomic replacement and JSON reads', () => {
  const path = dir('valid/nested');
  appendRuntimeText(path, 'events.jsonl', 'one\n');
  appendRuntimeText(path, 'events.jsonl', 'two\n');
  assert.equal(fs.readFileSync(join(path, 'events.jsonl'), 'utf8'), 'one\ntwo\n');
  const file = join(path, 'checkpoint.json');
  assert.equal(runtimeFileExists(file), false);
  saveRuntimeJson(file, { step: 1 });
  saveRuntimeJson(file, { step: 2 });
  assert.deepEqual(readRuntimeJson(file), { step: 2 });
  assert.equal(runtimeFileExists(file), true);
  assert.equal(fs.readdirSync(path).filter(name => name.endsWith('.tmp')).length, 0);
});

const invalid = [
  ['', 'empty'], [null, 'null'], [42, 'number'], [Buffer.from('x'), 'buffer'],
  ['.runtime/../coverage/escape', 'parent traversal'],
  ['.runtime/a/../../escape', 'nested traversal'],
  ['.runtime/./a', 'dot component'], ['.runtime\\..\\coverage\\escape', 'backslash traversal'],
  ['.runtime/a/..\\escape', 'mixed separators'], ['.runtime/escape\0x', 'NUL'],
  ['.runtime/a\nb', 'control character'], ['.runtime/a%2f..%2fb', 'encoded traversal'],
  ['C:escape', 'drive relative'], ['C:', 'bare drive'], ['\\escape', 'rooted drive path'],
  ['\\\\server\\share\\escape', 'UNC'], ['//server/share/escape', 'slash UNC'],
  ['\\\\?\\C:\\escape', 'extended device path'], ['\\\\.\\pipe\\escape', 'device namespace'],
  ['.runtime/a:stream', 'alternate data stream'], ['.runtime/NUL.json', 'device filename'],
  ['.runtime/COM1', 'serial device'], ['.runtime/LPT9.txt', 'printer device'],
  ['.runtime/trailing.', 'trailing dot'], ['.runtime/trailing ', 'trailing space'],
  [runtimeRoot, 'absolute root itself'], ['.runtime', 'relative root itself'], [outside, 'outside absolute'],
  ['not-a-project-runtime-path', 'relative path outside the runtime root'],
  [resolve('.runtime-sibling/escape'), 'shared string prefix'],
  [join(runtimeRoot, 'safe', '..', '..', 'outside'), 'normalized outside absolute'],
];
for (const [value, name] of invalid) {
  test(`reject path: ${name}`, () => assert.throws(() => ensureRuntimeDirectory(value), refused));
}

test('event filename cannot traverse even to another location inside the allowed root', () => {
  const path = dir('name-check');
  for (const name of ['../other.json', 'sub/file', 'sub\\file', '', 'a:stream', 'CON', '/absolute']) {
    assert.throws(() => appendRuntimeText(path, name, 'data'), refused);
  }
});

test('missing file and invalid JSON keep their original error classes', () => {
  const path = dir('parse-errors');
  assert.throws(() => readRuntimeJson(join(path, 'missing.json')), { code: 'ENOENT' });
  fs.writeFileSync(join(path, 'bad.json'), '{broken');
  assert.throws(() => readRuntimeJson(join(path, 'bad.json')), SyntaxError);
  assert.throws(() => saveRuntimeJson(join(path, 'missing-parent', 'x.json'), {}), { code: 'ENOENT' });
});

test('existing nondirectory components and nonregular files are refused', () => {
  const path = dir('wrong-types');
  fs.writeFileSync(join(path, 'leaf'), marker);
  assert.throws(() => ensureRuntimeDirectory(join(path, 'leaf', 'child')), refused);
  assert.throws(() => readRuntimeJson(path), refused);
  assert.throws(() => saveRuntimeJson(path, {}), refused);
});

test('junction/symlink ancestor cannot redirect creation or checkpoint reads and writes', t => {
  const path = dir('directory-link');
  fs.writeFileSync(join(outside, 'checkpoint.json'), marker);
  if (!link(t, outside, join(path, 'redirect'))) return;
  assert.throws(() => ensureRuntimeDirectory(join(path, 'redirect', 'new', 'deep')), refused);
  assert.throws(() => saveRuntimeJson(join(path, 'redirect', 'checkpoint.json'), {}), refused);
  assert.throws(() => readRuntimeJson(join(path, 'redirect', 'checkpoint.json')), refused);
  assert.equal(fs.existsSync(join(outside, 'new')), false);
  assert.equal(fs.readFileSync(join(outside, 'checkpoint.json'), 'utf8'), marker);
});

test('links to other authorized directories are also refused', t => {
  const path = dir('internal-link');
  if (!link(t, dir('internal-target'), join(path, 'redirect'))) return;
  assert.throws(() => ensureRuntimeDirectory(join(path, 'redirect', 'child')), refused);
});

test('leaf symlinks cannot redirect read, append or atomic replacement', t => {
  const path = dir('file-link');
  const target = join(outside, 'file-target.json');
  fs.writeFileSync(target, marker);
  if (!link(t, target, join(path, 'checkpoint.json'), 'file')) return;
  assert.throws(() => readRuntimeJson(join(path, 'checkpoint.json')), refused);
  assert.throws(() => saveRuntimeJson(join(path, 'checkpoint.json'), {}), refused);
  assert.throws(() => appendRuntimeText(path, 'checkpoint.json', 'changed'), refused);
  assert.equal(fs.readFileSync(target, 'utf8'), marker);
});

test('dangling links are refused rather than followed to create missing destinations', t => {
  const path = dir('dangling');
  const target = join(outside, 'not-created.json');
  if (!link(t, target, join(path, 'checkpoint.json'), 'file')) return;
  assert.throws(() => saveRuntimeJson(join(path, 'checkpoint.json'), {}), refused);
  assert.throws(() => appendRuntimeText(path, 'checkpoint.json', 'changed'), refused);
  assert.equal(fs.existsSync(target), false);
});

test('hard-linked files cannot be read, appended or replaced by runtime helpers', () => {
  const path = dir('hard-link');
  const target = join(outside, 'hard-target.json');
  fs.writeFileSync(target, marker);
  fs.linkSync(target, join(path, 'checkpoint.json'));
  assert.throws(() => readRuntimeJson(join(path, 'checkpoint.json')), refused);
  assert.throws(() => saveRuntimeJson(join(path, 'checkpoint.json'), {}), refused);
  assert.throws(() => appendRuntimeText(path, 'checkpoint.json', 'changed'), refused);
  assert.equal(fs.readFileSync(target, 'utf8'), marker);
});

test('legacy predictable .tmp trap is not opened or truncated', () => {
  const path = dir('legacy-temp');
  const target = join(outside, 'legacy-target.json');
  fs.writeFileSync(target, marker);
  fs.linkSync(target, join(path, 'checkpoint.json.tmp'));
  saveRuntimeJson(join(path, 'checkpoint.json'), { valid: true });
  assert.deepEqual(readRuntimeJson(join(path, 'checkpoint.json')), { valid: true });
  assert.equal(fs.readFileSync(target, 'utf8'), marker);
});

test('exclusive staging rejects a raced-in hard link without truncating its target', t => {
  const path = dir('stage-race');
  const target = join(outside, 'stage-race.json');
  fs.writeFileSync(target, marker);
  const checkpoint = join(path, 'checkpoint.json');
  saveRuntimeJson(checkpoint, { previous: true });
  const original = fs.openSync;
  let raced = false;
  t.mock.method(fs, 'openSync', (file, ...args) => {
    if (String(file).includes('.checkpoint-')) {
      raced = true;
      fs.linkSync(target, file);
    }
    return original(file, ...args);
  });
  assert.throws(() => saveRuntimeJson(checkpoint, { previous: false }), { code: 'EEXIST' });
  assert.equal(raced, true);
  assert.equal(fs.readFileSync(target, 'utf8'), marker);
  assert.deepEqual(JSON.parse(fs.readFileSync(checkpoint, 'utf8')), { previous: true });
});

for (const operation of ['read', 'append']) {
  test(`opened-handle validation stops a leaf substitution before ${operation}`, t => {
    const path = dir(`leaf-race-${operation}`);
    const file = join(path, 'checkpoint.json');
    const target = join(outside, `race-${operation}.json`);
    fs.writeFileSync(file, '{"safe":true}');
    fs.writeFileSync(target, marker);
    const original = fs.openSync;
    t.mock.method(fs, 'openSync', (name, ...args) => {
      if (name === file) {
        fs.renameSync(file, `${file}.original`);
        fs.linkSync(target, file);
      }
      return original(name, ...args);
    });
    assert.throws(() => operation === 'read' ? readRuntimeJson(file) : appendRuntimeText(path, 'checkpoint.json', 'changed'), refused);
    assert.equal(fs.readFileSync(target, 'utf8'), marker);
  });
}

test('parent substitution observed after open fails before appending payload', t => {
  const path = dir('parent-race');
  const targetDir = fs.mkdtempSync(join(outside, 'parent-target-'));
  const target = join(targetDir, 'events.jsonl');
  fs.writeFileSync(target, marker);
  fs.writeFileSync(join(path, 'events.jsonl'), 'safe');
  const probe = join(root, 'junction-probe');
  if (!link(t, targetDir, probe)) return;
  fs.unlinkSync(probe);
  const original = fs.openSync;
  t.mock.method(fs, 'openSync', (file, ...args) => {
    if (file === join(path, 'events.jsonl')) {
      fs.renameSync(path, `${path}-original`);
      fs.symlinkSync(targetDir, path, process.platform === 'win32' ? 'junction' : 'dir');
    }
    return original(file, ...args);
  });
  assert.throws(() => appendRuntimeText(path, 'events.jsonl', 'changed'), refused);
  assert.equal(fs.readFileSync(target, 'utf8'), marker);
});

test('serialization hooks run before path checks, not inside the validated write window', () => {
  const path = dir('serialization');
  const target = join(outside, 'serialize-target.json');
  fs.writeFileSync(target, marker);
  const file = join(path, 'checkpoint.json');
  const value = { toJSON() { fs.linkSync(target, file); return { changed: true }; } };
  assert.throws(() => saveRuntimeJson(file, value), refused);
  assert.equal(fs.readFileSync(target, 'utf8'), marker);
});

test('ordinary-file replacement after validation is rejected by descriptor identity', t => {
  const path = dir('inode-race');
  const file = join(path, 'checkpoint.json');
  fs.writeFileSync(file, '{"original":true}');
  const original = fs.openSync;
  let swapping = false;
  t.mock.method(fs, 'openSync', (name, ...args) => {
    if (name === file && !swapping) {
      swapping = true;
      fs.renameSync(file, `${file}.original`);
      fs.writeFileSync(file, marker);
    }
    return original(name, ...args);
  });
  assert.throws(() => readRuntimeJson(file), refused);
});

test('ordinary parent-directory replacement is detected without requiring links', t => {
  const path = dir('directory-identity-race');
  fs.writeFileSync(join(path, 'events.jsonl'), 'original');
  const original = fs.openSync;
  let swapping = false;
  t.mock.method(fs, 'openSync', (file, ...args) => {
    if (file === join(path, 'events.jsonl') && !swapping) {
      swapping = true;
      fs.renameSync(path, `${path}-original`);
      fs.mkdirSync(path);
      fs.writeFileSync(file, marker);
    }
    return original(file, ...args);
  });
  assert.throws(() => appendRuntimeText(path, 'events.jsonl', 'changed'), refused);
  assert.equal(fs.readFileSync(join(path, 'events.jsonl'), 'utf8'), marker);
});

test('changed replacement destination is rejected after staging flush', t => {
  const path = dir('rename-target-race');
  const file = join(path, 'checkpoint.json');
  saveRuntimeJson(file, { original: true });
  const original = fs.fsyncSync;
  t.mock.method(fs, 'fsyncSync', fd => {
    original(fd);
    fs.renameSync(file, `${file}.original`);
    fs.writeFileSync(file, marker);
  });
  assert.throws(() => saveRuntimeJson(file, { overwrite: true }), refused);
  assert.equal(fs.readFileSync(file, 'utf8'), marker);
  assert.equal(fs.readdirSync(path).filter(name => name.endsWith('.tmp')).length, 1);
});

for (const kind of ['link', 'canonical-redirect', 'identity-change']) {
  test(`root policy refuses simulated ${kind} metadata`, t => {
    // Deterministic policy unit checks supplement (not replace) real link tests.
    if (kind === 'canonical-redirect') {
      const original = fs.realpathSync;
      t.mock.method(fs, 'realpathSync', (path, ...args) => path === runtimeRoot ? outside : original(path, ...args));
    } else {
      const original = fs.lstatSync;
      t.mock.method(fs, 'lstatSync', (path, ...args) => {
        const stat = original(path, ...args);
        if (path !== runtimeRoot) return stat;
        return Object.assign(Object.create(stat), kind === 'link'
          ? { isSymbolicLink: () => true } : { ino: stat.ino + 1n });
      });
    }
    assert.throws(() => ensureRuntimeDirectory(join(root, 'root-tamper')), refused);
  });
}

test('run selector only opens existing managed IDs, never paths or other runtime directories', () => {
  const { id, path } = allocateRuntimeRun();
  const unknown = randomUUID();
  ensureRuntimeDirectory(join(runtimeRoot, unknown));
  assert.equal(selectRuntimeRun(id), path);
  for (const input of [unknown, id.toUpperCase(), `${id}\n`, `${id}\0`, undefined,
    '.runtime/../coverage/run', '..\\coverage\\run', path, outside, resolve('.runtime-sibling/run'),
    'C:run', '\\\\server\\share\\run', 'NUL', `${id}:stream`]) {
    assert.throws(() => selectRuntimeRun(input), refused);
  }
  assert.equal(fs.existsSync(join(runtimeRoot, 'runs', unknown)), false);
});

test('run selector rejects matching non-directory and linked entries', t => {
  const { path } = allocateRuntimeRun();
  const store = join(path, '..');
  const fileId = randomUUID();
  fs.writeFileSync(join(store, fileId), marker, { mode: 0o600 });
  assert.throws(() => selectRuntimeRun(fileId), refused);
  const linkId = randomUUID();
  if (!link(t, outside, join(store, linkId))) return;
  assert.throws(() => selectRuntimeRun(linkId), refused);
});

function workerCli(...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ['systemroot', 'windir', 'path', 'temp', 'tmp', 'comspec', 'pathext', 'node_v8_coverage'].includes(key.toLowerCase())));
  const result = spawnSync(process.execPath, [resolve('src/recovery.mjs'), ...args], {
    cwd: outside, env, encoding: 'utf8', timeout: 30000,
  });
  if (result.error) throw result.error;
  return result;
}

test('CLI allocates a managed run and executes it from another working directory', () => {
  const initialized = workerCli('init');
  assert.equal(initialized.status, 0, initialized.stderr);
  const id = initialized.stdout.trim();
  const path = selectRuntimeRun(id);
  const result = workerCli('normal', id);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readRuntimeJson(join(path, 'result.json')).status, 'succeeded');
  assert.equal(fs.existsSync(join(outside, '.runtime')), false);
});

test('CLI refuses caller-selected directories and does not create unknown runs', () => {
  const unknown = randomUUID();
  const allocated = allocateRuntimeRun();
  for (const input of ['.runtime/../coverage/cli-escape', join(outside, 'cli-escape'), 'C:cli-escape', unknown, allocated.path]) {
    const result = workerCli('normal', input);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /RuntimePathError/);
    assert.equal(result.stdout, '');
  }
  assert.equal(workerCli('init', allocated.path).status, 1);
  assert.equal(fs.existsSync(join(outside, 'cli-escape')), false);
  assert.equal(fs.existsSync(join(runtimeRoot, 'runs', unknown)), false);
  assert.deepEqual(fs.readdirSync(allocated.path), []);
});
