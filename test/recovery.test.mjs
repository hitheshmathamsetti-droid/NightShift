import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, openSync, closeSync, readFileSync, readdirSync, existsSync, copyFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { appendEvent, readJson, saveJson, fixture, steps } from '../src/recovery.mjs';
import { allocateRuntimeRun } from '../src/runtime-fs.mjs';

const root = resolve('.runtime', `${new Date().toISOString().replaceAll(':', '-')}-${randomUUID()}`);
mkdirSync(root, { recursive: true, mode: 0o700 });
console.log(`Evidence directory: ${root}`);
const outcomes = [];
const worker = resolve('src/recovery.mjs');
const coverageDirectory = process.env.NODE_V8_COVERAGE ? resolve(process.env.NODE_V8_COVERAGE) : undefined;
const workerPids = [];
const runIds = new Map();
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  ['systemroot', 'windir', 'path', 'temp', 'tmp', 'comspec', 'pathext'].includes(key.toLowerCase())));

function rows(dir, file) {
  const path = join(dir, file);
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
}
function launch(dir, mode) {
  const out = openSync(join(dir, `${mode}.stdout.log`), 'a', 0o600);
  const err = openSync(join(dir, `${mode}.stderr.log`), 'a', 0o600);
  const preload = coverageDirectory ? ['--import', pathToFileURL(resolve('test/helpers/coverage-preload.mjs')).href] : [];
  const env = coverageDirectory ? { ...environment, NODE_V8_COVERAGE: coverageDirectory } : environment;
  const stdio = coverageDirectory ? ['ignore', out, err, 'ipc'] : ['ignore', out, err];
  const child = spawn(process.execPath, [...preload, worker, mode, runIds.get(dir)], { cwd: dir, env, stdio });
  workerPids.push(child.pid);
  closeSync(out);
  closeSync(err);
  appendEvent(dir, 'supervisor.jsonl', { kind: 'spawn', mode, childPid: child.pid });
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, 20000);
  const done = new Promise((resolveExit, reject) => {
    child.once('error', (error) => { clearTimeout(timeout); reject(error); });
    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      const outcome = { code, signal, childPid: child.pid, timedOut };
      appendEvent(dir, 'supervisor.jsonl', { kind: 'exit', mode, ...outcome });
      resolveExit(outcome);
    });
  });
  return { child, done };
}
async function flushWorkerCoverage(child, dir) {
  if (!coverageDirectory) return;
  await new Promise((resolveFlush, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      child.off('message', onMessage);
      child.off('exit', onExit);
    };
    const onExit = () => { cleanup(); reject(new Error('Worker exited before coverage flush')); };
    const onMessage = (message) => {
      if (message?.kind !== 'dayzero-coverage-flushed' || message.pid !== child.pid) return;
      cleanup();
      appendEvent(dir, 'supervisor.jsonl', { kind: 'worker-coverage-flushed', childPid: child.pid });
      resolveFlush();
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error('Worker coverage flush timed out')); }, 5000);
    child.on('message', onMessage);
    child.once('exit', onExit);
    child.send('dayzero-flush-coverage', (error) => { if (error) { cleanup(); reject(error); } });
  });
}

async function success(dir, mode) {
  const outcome = await launch(dir, mode).done;
  assert.equal(outcome.timedOut, false);
  assert.equal(outcome.code, 0, `Worker failed; inspect ${mode}.stderr.log in ${dir}`);
  assert.equal(outcome.signal, null);
  const result = readJson(join(dir, 'result.json'));
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(result.output, {
    ...fixture, source: 'local-synthetic-fixture', category: 'server-error',
    assessment: 'synthetic server failure; root cause unverified', disposition: 'human-review', repaired: false,
  });
  return result;
}
function scenario(name, body) {
  test(name, { timeout: 60000 }, async () => {
    const { id, path: dir } = allocateRuntimeRun();
    runIds.set(dir, id);
    appendEvent(root, 'tests.jsonl', { kind: 'test-start', name, runId: id });
    try {
      await body(dir);
      outcomes.push({ name, status: 'passed' });
      appendEvent(root, 'tests.jsonl', { kind: 'test-pass', name });
    } catch (error) {
      outcomes.push({ name, status: 'failed' });
      appendEvent(root, 'tests.jsonl', { kind: 'test-fail', name, errorName: error.name });
      throw error;
    }
  });
}
after(() => {
  saveJson(join(root, 'summary.json'), { timestamp: new Date().toISOString(), node: process.version, platform: process.platform, outcomes });
  if (coverageDirectory) {
    const files = readdirSync(coverageDirectory);
    for (const pid of workerPids) {
      const snapshots = files.filter((name) => name.startsWith(`coverage-${pid}-`) && name.endsWith('.json'));
      assert.ok(snapshots.length > 0, `Missing real V8 coverage for worker ${pid}`);
      const executed = snapshots.some((name) => JSON.parse(readFileSync(join(coverageDirectory, name), 'utf8')).result.some((script) =>
        script.url === pathToFileURL(worker).href && script.functions.some((fn) =>
          fn.functionName === 'runWorker' && fn.ranges.some((range) => range.count > 0))));
      assert.ok(executed, `Worker ${pid} did not record execution of runWorker`);
    }
    saveJson(join(root, 'coverage-workers.json'), { timestamp: new Date().toISOString(), workerPids, status: 'verified' });
  }
});

scenario('crash-resume', async (dir) => {
  const { child, done } = launch(dir, 'crash');
  try {
    const deadline = Date.now() + 15000;
    while (!rows(dir, 'execution.jsonl').some((row) => row.kind === 'unfinished-step-ready')) {
      assert.equal(child.exitCode, null, 'Worker exited before unfinished step');
      assert.equal(child.signalCode, null, 'Worker killed before unfinished step');
      assert.ok(Date.now() < deadline, 'Worker did not reach unfinished step');
      await delay(25);
    }
    const before = readJson(join(dir, 'checkpoint.json'));
    assert.equal(before.checkpoint.phase, 'after_superstep');
    assert.deepEqual(before.checkpoint.completedNodeIds, ['input', 'collect', 'classify']);
    assert.deepEqual(before.checkpoint.nextNodeIds, ['investigate']);
    assert.equal(before.checkpoint.state.nodes.classify.content.category, 'server-error');
    assert.equal(rows(dir, 'checkpoints.jsonl').length, 3);
    assert.ok(!rows(dir, 'execution.jsonl').some((row) => row.kind === 'tool-complete' && row.step === 'investigate'));
    copyFileSync(join(dir, 'checkpoint.json'), join(dir, 'checkpoint-before-kill.json'));
    await flushWorkerCoverage(child, dir);
    appendEvent(dir, 'supervisor.jsonl', { kind: 'kill-request', childPid: child.pid, signal: 'SIGKILL' });
    assert.equal(child.kill('SIGKILL'), true);
    const death = await done;
    assert.equal(death.timedOut, false);
    assert.equal(death.signal, 'SIGKILL');
    assert.equal(existsSync(join(dir, 'result.json')), false);
    assert.deepEqual(readJson(join(dir, 'checkpoint.json')), before);
    const boundary = rows(dir, 'execution.jsonl').length;
    const result = await success(dir, 'resume');
    assert.notEqual(result.id, before.workflowRunId);
    const events = rows(dir, 'execution.jsonl');
    const resumed = events.slice(boundary);
    assert.notEqual(resumed.find((row) => row.kind === 'worker-start').pid, child.pid);
    assert.deepEqual(resumed.filter((row) => row.kind === 'omega-step-start').map((row) => row.step), ['investigate', 'report', 'final']);
    const counts = Object.fromEntries(steps.map((step) => [step, events.filter((row) => row.kind === 'tool-start' && row.step === step).length]));
    assert.deepEqual(counts, { collect: 1, classify: 1, investigate: 2, report: 1 });
    for (const step of steps) assert.equal(events.filter((row) => row.kind === 'tool-complete' && row.step === step).length, 1);
    const checkpoints = rows(dir, 'checkpoints.jsonl');
    assert.deepEqual(checkpoints.filter((row) => row.phase === 'after_superstep').map((row) => row.superstep), [0, 1, 2, 3, 4, 5]);
    assert.equal(readJson(join(dir, 'checkpoint.json')).checkpoint.phase, 'finished');
    saveJson(join(dir, 'verification.json'), { timestamp: new Date().toISOString(), killedPid: child.pid, resumedPid: resumed[0].pid, death, counts, resumedSteps: ['investigate', 'report', 'final'], status: 'passed' });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await done;
  }
});

scenario('uninterrupted', async (dir) => {
  await success(dir, 'normal');
  const events = rows(dir, 'execution.jsonl');
  assert.deepEqual(events.filter((row) => row.kind === 'tool-start').map((row) => row.step), steps);
  assert.deepEqual(rows(dir, 'checkpoints.jsonl').filter((row) => row.phase === 'after_superstep').map((row) => row.superstep), [0, 1, 2, 3, 4, 5]);
});

scenario('checkpoint-write-failure', async (dir) => {
  const outcome = await launch(dir, 'saver-failure').done;
  assert.equal(outcome.timedOut, false);
  assert.equal(outcome.code, 1);
  assert.deepEqual(rows(dir, 'execution.jsonl').filter((row) => row.kind === 'tool-start').map((row) => row.step), ['collect']);
  // A failed save must not permit the dependent classify step to run.
  assert.deepEqual(readJson(join(dir, 'checkpoint.json')).checkpoint.completedNodeIds, ['input']);
});

for (const kind of ['missing', 'corrupt', 'wrong-workflow']) {
  scenario(`${kind}-checkpoint`, async (dir) => {
    if (kind === 'corrupt') writeFileSync(join(dir, 'checkpoint.json'), '{incomplete', { mode: 0o600 });
    if (kind === 'wrong-workflow') saveJson(join(dir, 'checkpoint.json'), { workflowId: 'other' });
    const outcome = await launch(dir, 'resume').done;
    assert.equal(outcome.timedOut, false);
    assert.equal(outcome.code, 1);
    assert.equal(rows(dir, 'execution.jsonl').filter((row) => row.kind === 'tool-start').length, 0);
    assert.equal(existsSync(join(dir, 'result.json')), false);
  });
}
