import { takeCoverage } from 'node:v8';

// Test-only preload: snapshot real V8 counters while the workflow is still hung.
// A forced Windows process kill cannot run Node's ordinary exit coverage hook.
if (process.env.NODE_V8_COVERAGE && process.send) {
  process.on('message', (message) => {
    if (message !== 'dayzero-flush-coverage') return;
    takeCoverage();
    process.send({ kind: 'dayzero-coverage-flushed', pid: process.pid });
  });
  // The test IPC channel must not keep normally completed workers alive.
  process.channel.unref();
}
