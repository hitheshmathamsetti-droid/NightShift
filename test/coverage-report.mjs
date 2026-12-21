import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Validate the report produced by c8; never synthesize or adjust coverage counts.
function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sources(path) : entry.name.endsWith('.mjs') ? [path.replaceAll('\\', '/')] : [];
  });
}

const report = readFileSync('coverage/lcov.info', 'utf8');
const records = report.split('end_of_record').filter(record => record.trim());
const files = [];
let totalLines = 0;
let hitLines = 0;
let workerCalls = 0;
for (const record of records) {
  const rows = record.trim().split(/\r?\n/);
  const path = rows.find(row => row.startsWith('SF:'))?.slice(3).replaceAll('\\', '/');
  assert.ok(path && !path.includes('..') && /^src\//.test(path), 'LCOV must use repository-relative source paths');
  assert.ok(!files.includes(path), 'Duplicate LCOV source record');
  files.push(path);
  const lineCount = readFileSync(path, 'utf8').split(/\r?\n/).length;
  const lines = rows.filter(row => row.startsWith('DA:')).map(row => row.slice(3).split(',').map(Number));
  assert.ok(lines.length > 0, 'Missing LCOV line data');
  assert.equal(new Set(lines.map(([line]) => line)).size, lines.length);
  for (const [line, count] of lines) {
    assert.ok(Number.isInteger(line) && line > 0 && line <= lineCount);
    assert.ok(Number.isInteger(count) && count >= 0);
  }
  const hits = lines.filter(([, count]) => count > 0).length;
  assert.equal(Number(rows.find(row => row.startsWith('LF:'))?.slice(3)), lines.length);
  assert.equal(Number(rows.find(row => row.startsWith('LH:'))?.slice(3)), hits);
  totalLines += lines.length;
  hitLines += hits;
  if (path === 'src/recovery.mjs') {
    for (const row of rows.filter(row => row.startsWith('FNDA:') && row.endsWith(',runWorker'))) {
      workerCalls += Number(row.slice(5).split(',')[0]);
    }
  }
}
assert.deepEqual(files.sort(), sources('src').sort(), 'Every production module must appear, even if uncovered');
assert.ok(workerCalls > 0, 'Missing child-process runWorker execution in LCOV');
console.log(JSON.stringify({ timestamp: new Date().toISOString(), files, hitLines, totalLines, workerCalls, status: 'verified' }));
