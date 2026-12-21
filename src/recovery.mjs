import { openSync, closeSync, fsyncSync, writeFileSync, renameSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AgentWorkflowRunner, OmegaRuntime, ToolRegistry, defineWorkflow, inputStep, toolStep, outputStep, tool } from '@future-agi/omega-core';

// Synthetic, credential-free evidence. This is a recovery test, not a real incident.
export const fixture = Object.freeze({ investigationId: 'dayzero-local-001', sample: 'synthetic', statusCode: 503, revision: 'fixture-r1' });
export const steps = ['collect', 'classify', 'investigate', 'report'];

export function appendEvent(dir, file, fields) {
  const fd = openSync(join(dir, file), 'a', 0o600);
  try {
    writeFileSync(fd, `${JSON.stringify({ ...fields, timestamp: new Date().toISOString(), pid: process.pid })}\n`);
    fsyncSync(fd);
  } finally { closeSync(fd); }
}

export function saveJson(path, value) {
  const temporary = `${path}.tmp`;
  const fd = openSync(temporary, 'w', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(value, null, 2));
    fsyncSync(fd);
  } finally { closeSync(fd); }
  // Same-directory replacement: readers see the old or new complete JSON document.
  renameSync(temporary, path);
}

export function readJson(path) { return JSON.parse(readFileSync(path, 'utf8')); }

export function investigationWorkflow() {
  return defineWorkflow({
    id: 'dayzero-recovery-v1',
    name: 'DayZero local recovery investigation',
    steps: [
      inputStep(),
      toolStep('collect', 'collect', { arguments: { evidence: '{{input}}' } }),
      toolStep('classify', 'classify', { arguments: { evidence: '{{nodes.collect.content}}' } }),
      toolStep('investigate', 'investigate', { arguments: { finding: '{{nodes.classify.content}}' } }),
      toolStep('report', 'report', { arguments: { finding: '{{nodes.investigate.content}}' } }),
      outputStep('final', { inputFrom: 'nodes.report.content' }),
    ],
  }).workflow;
}

export function createRunner(dir, mode) {
  const registry = new ToolRegistry();
  const implementations = {
    collect: ({ evidence }) => ({ ...evidence, source: 'local-synthetic-fixture' }),
    classify: ({ evidence }) => ({ ...evidence, category: evidence.statusCode >= 500 ? 'server-error' : 'other' }),
    investigate: async ({ finding }) => {
      if (mode === 'crash') {
        appendEvent(dir, 'execution.jsonl', { kind: 'unfinished-step-ready', step: 'investigate' });
        // Keep the process alive until the supervisor forcibly terminates it.
        await new Promise(() => setInterval(() => {}, 1000));
      }
      return { ...finding, assessment: 'synthetic server failure; root cause unverified' };
    },
    report: ({ finding }) => ({ ...finding, disposition: 'human-review', repaired: false }),
  };
  for (const name of steps) {
    registry.register(tool({
      name,
      description: `Local deterministic ${name} step; no external access`,
      inputSchema: { [name === 'collect' || name === 'classify' ? 'evidence' : 'finding']: 'object' },
      execute: async (args) => {
        appendEvent(dir, 'execution.jsonl', { kind: 'tool-start', step: name, mode });
        const output = await implementations[name](args);
        appendEvent(dir, 'execution.jsonl', { kind: 'tool-complete', step: name, mode });
        return output;
      },
    }));
  }
  return new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ tools: registry }),
    onEvent(event) {
      if (event.kind === 'workflow.checkpointed') {
        if (mode === 'saver-failure' && event.checkpoint.completedNodeIds.includes('collect')) {
          throw new Error('Deliberately injected checkpoint storage failure');
        }
        saveJson(join(dir, 'checkpoint.json'), { workflowId: 'dayzero-recovery-v1', workflowRunId: event.workflowRunId, checkpoint: event.checkpoint });
        appendEvent(dir, 'checkpoints.jsonl', {
          kind: 'checkpoint-saved', workflowRunId: event.workflowRunId,
          checkpointId: event.checkpoint.id, phase: event.checkpoint.phase,
          superstep: event.checkpoint.superstep, completed: event.checkpoint.completedNodeIds,
          next: event.checkpoint.nextNodeIds,
        });
      }
      if (event.kind === 'workflow.step.started') {
        appendEvent(dir, 'execution.jsonl', { kind: 'omega-step-start', step: event.nodeId, workflowRunId: event.workflowRunId });
      }
    },
  });
}

export async function runWorker(mode, dir) {
  if (!['crash', 'resume', 'normal', 'saver-failure'].includes(mode)) throw new Error('Unsupported mode');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (mode !== 'resume' && existsSync(join(dir, 'checkpoint.json'))) throw new Error('Refusing to overwrite an existing run');
  appendEvent(dir, 'execution.jsonl', { kind: 'worker-start', mode });
  const runner = createRunner(dir, mode);
  let result;
  if (mode === 'resume') {
    const saved = readJson(join(dir, 'checkpoint.json'));
    if (saved.workflowId !== 'dayzero-recovery-v1') throw new Error('Checkpoint workflow mismatch');
    appendEvent(dir, 'execution.jsonl', { kind: 'resume-request', checkpointId: saved.checkpoint.id, previousRunId: saved.workflowRunId });
    result = await runner.resume(investigationWorkflow(), { input: saved.checkpoint.state.input }, { checkpoint: saved.checkpoint });
  } else {
    result = await runner.run(investigationWorkflow(), { input: fixture });
  }
  saveJson(join(dir, 'result.json'), result);
  appendEvent(dir, 'execution.jsonl', { kind: 'worker-result', status: result.status, workflowRunId: result.id });
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , mode, dir] = process.argv;
  try {
    if (!dir) throw new Error('Run directory required');
    const result = await runWorker(mode, resolve(dir));
    process.exitCode = result.status === 'succeeded' ? 0 : 1;
  } catch (error) {
    // Do not echo arbitrary exception messages, checkpoint payloads or environment values.
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), kind: 'worker-error', name: error.name }));
    process.exitCode = 1;
  }
}
