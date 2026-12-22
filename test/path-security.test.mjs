import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { appendEvent, saveJson, readJson, runWorker } from '../src/recovery.mjs';

// Owned synthetic fixtures only: outside the authorized .runtime root, not outside the checkout.
mkdirSync('coverage', { recursive: true });
const outside = mkdtempSync(resolve('coverage', 'path-security-'));
console.log(`Security fixtures: ${outside}`);

test('finding line 11: reject append outside the trusted runtime root', () => {
  assert.throws(() => appendEvent(outside, 'events.jsonl', { synthetic: true }));
  assert.equal(existsSync(join(outside, 'events.jsonl')), false);
});

test('finding line 20: reject staging a JSON file outside the trusted root', () => {
  const path = join(outside, 'new-checkpoint.json');
  assert.throws(() => saveJson(path, { synthetic: true }));
  assert.equal(existsSync(path), false);
  assert.equal(existsSync(`${path}.tmp`), false);
});

test('finding line 26: reject replacement of an unauthorized destination', () => {
  const path = join(outside, 'existing-checkpoint.json');
  writeFileSync(path, '{"marker":"unchanged"}');
  assert.throws(() => saveJson(path, { marker: 'changed' }));
  assert.equal(readFileSync(path, 'utf8'), '{"marker":"unchanged"}');
});

test('finding line 29: reject reading JSON outside the trusted root', () => {
  const path = join(outside, 'read-marker.json');
  writeFileSync(path, '{"synthetic":true}');
  assert.throws(() => readJson(path));
});

test('finding line 98: reject creation of an unauthorized worker directory', async () => {
  const dir = join(outside, 'new-run');
  await assert.rejects(runWorker('normal', dir));
  assert.equal(existsSync(dir), false);
});
