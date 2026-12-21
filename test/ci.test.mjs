import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const text = readFileSync('.github/workflows/build.yml', 'utf8');
const workflow = parse(text);
const { test: tests, sonarqube: analysis } = workflow.jobs;
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const properties = Object.fromEntries(readFileSync('sonar-project.properties', 'utf8')
  .split(/\r?\n/).filter(line => line && !line.startsWith('#')).map(line => line.split('=')));
const action = (job, name) => job.steps.find(step => step.uses?.startsWith(`${name}@`));

// Immutable pins resolved against the official repositories, not guessed tags.
const pins = {
  'actions/checkout': 'de0fac2e4500dabe0009e67214ff5f5447ce83dd',
  'actions/setup-node': '395ad3262231945c25e8478fd5baf05154b1d79f',
  'actions/upload-artifact': 'ea165f8d65b6e75b540449e92b4886f43607fa02',
  'actions/download-artifact': 'd3f86a106a0bac45b974a628896c90dbdf5c8093',
  'SonarSource/sonarqube-auth-action': 'b372e2c2930aadfcc4f4399446da1e12772709ad',
  'SonarSource/sonarqube-scan-action': 'd209202bc7d53ff1cc128f7f907dac145c9d6ae9',
};

test('CI uses main push/PR triggers, Windows and minimal permissions', () => {
  assert.deepEqual(Object.keys(workflow.on).sort(), ['pull_request', 'push']);
  assert.deepEqual(workflow.on.push.branches, ['main']);
  assert.deepEqual(workflow.on.pull_request.branches, ['main']);
  assert.deepEqual(workflow.on.pull_request.types, ['opened', 'synchronize', 'reopened', 'ready_for_review']);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.equal(tests.permissions, undefined);
  assert.equal(tests.if, undefined);
  assert.deepEqual(analysis.permissions, { contents: 'read', 'id-token': 'write' });
  assert.equal(tests['runs-on'], 'windows-latest');
  assert.equal(analysis['runs-on'], 'windows-latest');
  assert.equal(analysis.needs, 'test');
});

test('OIDC analysis requires canonical repository and trusted non-Dependabot event', () => {
  const expected = "github.repository == 'hitheshmathamsetti-droid/NightShift' && " +
    "github.actor != 'dependabot[bot]' && " +
    "((github.event_name == 'push' && github.ref == 'refs/heads/main') || " +
    "(github.event_name == 'pull_request' && " +
    "github.event.pull_request.head.repo.full_name == github.repository && " +
    "github.event.pull_request.user.login != 'dependabot[bot]'))";
  assert.equal(analysis.if.replace(/\s+/g, ' ').trim(), expected);
  assert.ok(!workflow.on.pull_request_target && !workflow.on.workflow_run);
  assert.equal(analysis.steps.some(step => step.run), false, 'Analysis must not run project scripts with OIDC permission');
});

test('all external actions are official pinned revisions and checkout retains no credentials', () => {
  for (const job of Object.values(workflow.jobs)) {
    assert.equal(job['continue-on-error'], undefined);
    for (const step of job.steps) {
      assert.equal(step['continue-on-error'], undefined);
      if (step.uses) {
        const [name, pin] = step.uses.split('@');
        assert.match(pin, /^[a-f0-9]{40}$/);
        assert.equal(pin, pins[name]);
      }
    }
    assert.deepEqual(action(job, 'actions/checkout').with, { 'fetch-depth': 0, 'persist-credentials': false });
  }
  assert.equal(action(tests, 'actions/setup-node').with['node-version'], '26.3.1');
  assert.equal(action(tests, 'actions/setup-node').with['package-manager-cache'], false);
});

test('OIDC outputs supply identity and a scan-only ephemeral token', () => {
  const auth = action(analysis, 'SonarSource/sonarqube-auth-action');
  const scan = action(analysis, 'SonarSource/sonarqube-scan-action');
  assert.equal(auth.id, 'auth');
  assert.equal(auth.with['export-env'], false);
  assert.equal(scan.env.SONAR_TOKEN, '${{ steps.auth.outputs.sonar-token }}');
  assert.equal(scan.env.SONAR_REGION, '${{ steps.auth.outputs.sonar-region }}');
  assert.equal(scan.with.skipSignatureVerification, false);
  assert.match(scan.with.args, /-Dsonar\.organization=\$\{\{ steps\.auth\.outputs\.organization \}\}/);
  assert.match(scan.with.args, /-Dsonar\.projectKey=\$\{\{ steps\.auth\.outputs\.project-key \}\}/);
  assert.equal(analysis.steps.indexOf(scan), analysis.steps.indexOf(auth) + 1);
  assert.doesNotMatch(text, /secrets\./);
  assert.equal(workflow.env, undefined);
  assert.equal(analysis.env, undefined);
});

test('coverage is generated and validated before transfer of only same-run LCOV', () => {
  assert.deepEqual(tests.steps.filter(step => step.run).map(step => step.run), [
    'npm ci', 'npm run check', 'npm run test:coverage', 'npm run coverage:verify',
  ]);
  const upload = action(tests, 'actions/upload-artifact');
  const download = action(analysis, 'actions/download-artifact');
  assert.equal(upload.with.path, 'coverage/lcov.info');
  assert.equal(upload.with['if-no-files-found'], 'error');
  assert.equal(upload.with['include-hidden-files'], undefined);
  assert.equal(download.with.name, upload.with.name);
  assert.equal(download.with.path, 'coverage');
  assert.equal(download.with['run-id'], undefined);
  assert.equal(download.with.repository, undefined);
  assert.equal(download.with['github-token'], undefined);
  assert.ok(tests.steps.indexOf(upload) > tests.steps.findIndex(step => step.run === 'npm run coverage:verify'));
});

test('all production code stays in coverage and the real server gate is required', () => {
  assert.deepEqual(properties, {
    'sonar.sources': 'src', 'sonar.tests': 'test',
    'sonar.javascript.lcov.reportPaths': 'coverage/lcov.info',
    'sonar.qualitygate.wait': 'true', 'sonar.qualitygate.timeout': '600',
  });
  assert.equal(pkg.c8.all, true);
  assert.deepEqual(pkg.c8.include, ['src/**/*.mjs']);
  assert.equal(pkg.c8.exclude, undefined);
  assert.equal(pkg.c8['reports-dir'], 'coverage');
  assert.equal(pkg.c8['temp-directory'], 'coverage/tmp');
  assert.ok(pkg.c8.reporter.includes('lcovonly'));
  assert.equal(pkg.scripts['test:coverage'], `c8 ${pkg.scripts.test}`);
});
