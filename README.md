# DayZero

Autonomous Overnight Engineering Intelligence — currently a minimal Omega crash-recovery proof of concept.

Licensed under the [MIT License](LICENSE). Dependency licenses remain their own; npm metadata stays `private: true` to prevent accidental package publication.

This is an original, local technical experiment, **not the official six-hour hackathon run** and not the full DayZero application. It uses synthetic incident data, no production connectors, no model calls, no credentials and no repair actions.

## Tooling and provenance

**Tirion is the primary coding and testing tool. Codex is a supporting AI tool**, used for inspection, planning, documentation and implementation assistance through the configured assistant. Supporting tools also include Node.js, npm, PowerShell, Node's built-in test runner, c8/V8 coverage, YAML validation and official Omega/SonarSource libraries and actions. Earlier planning documents record Codex inspection work. No supplementary Gemini call was needed for this deterministic test; the user's working Gemini authentication was not re-tested or read.

The recovery mechanism follows [official Omega cookbook recipe 39](https://docs.futureagi.com/docs/omega/cookbook/39-crash-safe-workflow/): `AgentWorkflowRunner`, an awaited `workflow.checkpointed` handler and `runner.resume(..., { checkpoint })`. The DayZero investigation workflow and test harness are local original code, not the cookbook's order/payment example or its execution evidence.

## Project setup and testing

Use a personal or otherwise permitted checkout of `hitheshmathamsetti-droid/NightShift` (main branch: `main`). Run commands from the project root. Install Node >=22.18.0 with a compatible npm release, and Git for the later publication workflow. The test runner starts and forcibly stops only its own worker process. No global Omega CLI installation, provider account or API key is needed to run these tests.

### Windows

Verified locally: Node **26.3.1**, npm **11.16.0**, Omega CLI **1.9.0**, and official packages **1.9.0**. Omega packages require Node >=22.18.0. Use the `.cmd` launchers on this host; the PowerShell `omega` launcher was blocked by policy, and no execution policy was changed.

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd test
npm.cmd run test:coverage
npm.cmd run coverage:verify
```

`npm ci` performs a clean installation from the committed lockfile. Direct dependencies are pinned; the lockfile records their transitive versions. CI uses Node **26.3.1**, matching the locally tested runtime and satisfying Omega's minimum. `omega-core` executes the workflow, `omega-memory` is its dependency, and `omega-sdk` is installed in line with the project architecture but is not needed by the recovery harness.

On Linux/macOS, use `npm ci`, `npm run check`, and `npm test`. Those hosts have not been verified by this project's recorded runs.

### Environment configuration

The current proof of concept requires **no secrets or `.env` file**. `.env.example` documents this without storing values. CI uses GitHub OIDC: **do not create a manually stored `SONAR_TOKEN`**. The auth action obtains a short-lived project-scoped token and supplies it only to the scan step. The optional GitHub repository variable `SONAR_REGION` selects `eu` (default), `us` or `au`; this is not a dotenv setting. The application/tests do not load dotenv files. Never place credentials in configuration, examples, logs or chat.

## Architecture and project map

Implemented today: one local sequential Omega workflow, an fsync-and-rename checkpoint saver, and a separate-process crash/restart test supervisor. No autonomous model-backed agent, production connector or repair integration is implemented yet.

The planned full architecture in [ARCHITECTURE.md](ARCHITECTURE.md) has five Omega roles:

| Planned role | Responsibility |
|---|---|
| Sentinel | Observe allowlisted read-only telemetry and correlate event IDs. |
| Investigator | Investigate evidence and reproduce functional failures. |
| Repair Engineer | Use Tirion in an isolated branch/worktree for bounded repair candidates. |
| Guardian | Verify base/candidate tests and exact-candidate SonarQube results. |
| Reporter | Produce the developer, platform and SRE morning packet. |

These are future roles, not claims that five agents ran in the proof of concept. Merges, deployments and suspected security incidents stay with human reviewers.

| Path | Purpose |
|---|---|
| `src/recovery.mjs` | Actual Omega workflow, disk checkpoint saver and worker entry point. |
| `test/recovery.test.mjs` | Six recovery/failure tests and timestamped worker/coverage evidence. |
| `test/ci.test.mjs` | Six workflow contract tests: trust boundary, permissions, pins, OIDC, artifacts and gate/coverage configuration. |
| `test/helpers/coverage-preload.mjs`, `test/coverage-report.mjs` | Real pre-kill V8 flush and generated-LCOV validation. |
| `.github/workflows/build.yml` | Windows test job and separately privileged trusted analysis job. |
| `package.json`, `package-lock.json` | Commands, Node requirement and pinned dependencies. |
| `.env.example`, `.gitignore` | Placeholder-only environment documentation and publication boundaries. |
| `sonar-project.properties` | Complete source/test scope, actual LCOV path and server quality-gate wait. |
| `.runtime/` | Private generated evidence, never a publication source directory. |
| `PROJECT_CONTEXT.md`, `ARCHITECTURE.md`, `IMPLEMENTATION_PLAN.md` | Product context, full design and original roadmap. |
| `REPORT_SCHEMA.md`, `HACKATHON_RULES.md`, `PROGRESS.md` | Reporting contract, recorded event obligations and actual results. |

## Workflow and persistence

`src/recovery.mjs` defines sequential Omega steps:

1. `input`: supply a fixed, explicitly synthetic 503 observation.
2. `collect`: attach its local fixture provenance.
3. `classify`: classify the observation as a server error.
4. `investigate`: assess it without claiming a real root cause or repair.
5. `report`: mark it for human review.
6. `final`: return the report.

Each step occupies its own superstep. The checkpoint callback writes the **actual full Omega checkpoint**, flushes the temporary file with `fsync`, then renames it over `checkpoint.json` before the runner can schedule the next step. Checkpoint history and tool execution logs are separately flushed JSONL records with actual UTC timestamps and process IDs.

The test supervisor starts a real child process, waits until `investigate` has started but not completed, confirms the previous checkpoint on disk, and forcibly kills the child. A **different child process** then reads that checkpoint and calls Omega's `resume`, rather than starting a new workflow from scratch. Tests assert restored output, a different workflow run ID, completed-step call counts and the exact resumed Omega step sequence. On Windows, Node's `SIGKILL` request is forceful process termination, not a POSIX signal delivery test.

## Evidence and tests

Every `npm.cmd test` run creates a unique `.runtime/<UTC timestamp>-<UUID>/` summary directory and retains all artifacts, including failures. Each scenario's `test-start` record in `tests.jsonl` points to its files in `.runtime/runs/<run ID>/`:

- `tests.jsonl`, `summary.json`: timestamped test outcomes and runtime identity.
- `supervisor.jsonl`: actual spawn, kill and exit observations for each scenario.
- `execution.jsonl`: actual tool starts/completions and Omega step starts.
- `checkpoints.jsonl`: checkpoint phase, sequence, IDs and completed/next steps.
- `checkpoint-before-kill.json`: exact checkpoint retained before termination.
- `checkpoint.json`, `result.json`: latest Omega state and actual result.
- `verification.json`: asserted recovery counts and process IDs.
- Per-worker stdout/stderr logs, including Omega's unsuppressed warning.

The six recovery cases cover crash/resume, uninterrupted execution, injected checkpoint-write failure, and missing, corrupt or wrong-workflow checkpoints. Six additional tests validate the CI configuration. `npm test` and `npm run test:coverage` both run the full test suite. Invalid recovery input fails without starting tools; a persistence failure stops dependent steps. Failed runtime evidence is retained.

Coverage is real V8 execution data, converted by c8 into `coverage/lcov.info`. All `src/**/*.mjs` files are included, even if unexecuted; there are no source-line ignore directives or coverage exclusions. Workers receive only the existing OS allowlist plus the coverage output path, never inherited provider credentials or `NODE_OPTIONS`. A test-only preload receives an IPC request and calls `v8.takeCoverage()` while the crash worker remains unfinished; after acknowledging the flush, the supervisor still forcibly kills it. Normally exiting workers flush through Node's standard coverage mechanism. Tests require raw coverage from **every worker PID**, including the killed process, with actual `runWorker` execution. The LCOV validator checks complete source inclusion, real line counts and child-only `runWorker` hits; it never rewrites counts.

Only `coverage/lcov.info` is transferred between CI jobs. Raw V8 data, `.runtime/` checkpoints/logs, session state and secrets are not uploaded or committed. Coverage metrics describe this test run, not a Cloud quality-gate verdict.

For a separately supervised manual run, allocate a run first and reuse its ID when resuming:

```powershell
$runId = node src/recovery.mjs init
node src/recovery.mjs crash $runId
# Terminate that Node process from another terminal while investigate is unfinished.
node src/recovery.mjs resume $runId
```

`init` generates the ID and creates a directory under the installed project's private `.runtime/runs/`. Worker commands accept only an existing run ID, not a filesystem path, even if the path is inside `.runtime`. Programmatic callers of `runWorker` can still pass confined paths, including for existing checkpoints written before this CLI change. The automated harness performs the forceful termination itself and is the recommended reproduction path. Keep the runtime tree private (use Windows ACLs on Windows) and never launch multiple writers for one run.

## SonarQube Cloud CI integration

The user reports that the public repository is connected to SonarQube Cloud, secretless authentication is enabled, JS/TS & Web and Windows were selected, the initial analysis found **five security issues**, and the quality gate has not been computed. **Those five issues remain unresolved and uninvestigated by this CI task.** Local tests do not clear them.

`.github/workflows/build.yml` runs on pushes to `main` and pull requests targeting `main` (`opened`, `synchronize`, `reopened`, `ready_for_review`). Both jobs use `windows-latest`:

1. **Windows tests and coverage:** read-only repository permission, no OIDC. Checkout with full history and no persisted credentials, install Node 26.3.1, run `npm ci`, syntax checks, the entire test suite under c8, and LCOV validation. Upload only the actual LCOV file, failing if absent.
2. **SonarQube analysis and quality gate:** depends on successful tests, checks out the same event revision and downloads the SHA/run-attempt-named LCOV artifact from this workflow run only. It has only `contents: read` and `id-token: write`. No project install/test scripts execute in this privileged job. The official auth action runs immediately before the official scan action with `export-env: false`; its organization and project-key outputs supply scanner identity and its ephemeral token is scoped to the scan step. Scanner signature verification remains enabled.

**Untrusted PRs:** forks and Dependabot PRs still get read-only tests/coverage, but the OIDC job is skipped. There is no `pull_request_target`, privileged `workflow_run`, cross-run artifact download or stored token fallback. Same-repository PRs from trusted writers are supported for analysis; a skipped fork analysis is **not a quality-gate pass**. Human review must arrange a trusted analysis before treating a fork contribution as verified. Repository branch protection is not changed by this implementation.

Official action tags were resolved to immutable commit pins and their action definitions inspected:

| Action | Verified release |
|---|---|
| `SonarSource/sonarqube-auth-action` | `v1.2.0` |
| `SonarSource/sonarqube-scan-action` | `v8.3.0` |
| `actions/checkout` | `v6.0.2` |
| `actions/setup-node` | `v6.1.0` |
| `actions/upload-artifact` | `v4.6.2` |
| `actions/download-artifact` | `v4.3.0` |

`sonar-project.properties` keeps all production code (`src`) and tests (`test`) in scope and imports `coverage/lcov.info` via `sonar.javascript.lcov.reportPaths`. `sonar.qualitygate.wait=true` waits for the actual server verdict, with a 600-second timeout; failure or timeout fails CI. No continue-on-error, gate threshold/rule changes, coverage exclusions, issue suppressions or fabricated coverage have been added.

Before the first hosted run, confirm that **CI-based analysis is enabled and automatic analysis is disabled**, as required by SonarSource for LCOV import. Confirm the Cloud region and single-project repository binding. Actual OIDC exchange, Windows-hosted scanning, coverage ingestion, issue status and quality-gate calculation cannot be verified locally; they remain pending until an authorized push/run. No commit or push is part of this implementation.

References: [official OIDC action contract](https://github.com/SonarSource/sonarqube-auth-action/blob/v1.2.0/action.yml), [official scan action contract](https://github.com/SonarSource/sonarqube-scan-action/blob/v8.3.0/action.yml), [GitHub Actions and quality-gate wait](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/ci-based-analysis/github-actions-for-sonarcloud), and [JS/TS LCOV integration](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/test-coverage/javascript-typescript-test-coverage).

The newly installed c8 development dependency tree currently reports **four moderate npm advisories** (`c8`, `test-exclude`, `glob`, `minimatch`). These are separate from the five Cloud issues. They are recorded, not suppressed or fixed with force upgrades; see `PROGRESS.md` for the audit and validation evidence.

## Hackathon obligations

This technical preparation and the short crash tests are **not the official six-consecutive-hour unattended run**. The original dated roadmap remains historical planning; this publication-preparation step does not claim completion of its full five-agent implementation phase.

[HACKATHON_RULES.md](HACKATHON_RULES.md) records the event obligations and official source links. Before the official run/submission, reconfirm organizer requirements and:

- Use registered participants, a permitted personal/licensed sample and no employer assets; observe the recorded December 17–23, 2026 IST build window and submission deadline.
- Build primarily with Tirion, run agents through Omega and disclose supporting tools.
- Publish the licensed project with agent descriptions and reproduction instructions **only after approval**.
- Keep main passing the unchanged SonarQube Cloud event gate, with genuine exact-revision evidence.
- Record six consecutive unattended hours and a real termination/restart demonstration; preserve unsuccessful attempts. Do not substitute these short test logs or cookbook examples for the official run.
- Submit the required public project/Cloud links, genuine run log, demo video (recorded three-minute limit) and tool feedback. None of these submissions is complete here.

DayZero additionally requires the five roles, isolated Tirion repair work, candidate-level verification and the [morning report contract](REPORT_SCHEMA.md).

## Safe publication review

Before each future commit/push, enumerate the exact files Git will include and scan their contents for secrets. Keep legitimate source and tests included; do not use blanket `*.json` or `test/` exclusions. Inspect the staged file list and diff again, enable appropriate hosting secret protection, and never force-add ignored private directories. `.gitignore` does not remove files already tracked or erase history. If a credential is found in tracked history, stop publication and route rotation/revocation and history remediation to human review without copying the credential into reports.

The intended public set is the source/tests, project documents, manifests/lockfile, license, ignore rules, environment example and source/test scanner scope. Local agent sessions and generated runtime evidence are not publication artifacts. Keep original run evidence privately; publish only separately reviewed sanitized evidence when required for the event.

## Security and boundaries

- `.gitignore` excludes local agent/session directories (`.omega/`, `.tirion/`, `.agents/`, `.codex/`, `.claude/`, `.gemini/`), `.runtime/`, dependencies, environment files except `.env.example`, scanner/coverage output, local editor/MCP configuration and common credential/key files. The project is now a Git checkout on `main`; earlier publication-audit metadata remains under ignored `.runtime/`. This CI task does not commit, push or change remotes.
- No existing credentials or Omega chat-memory files were opened or changed. Child workers receive only a small OS environment allowlist and, during coverage tests, the V8 coverage destination—not provider keys or `NODE_OPTIONS`.
- Checkpoints are plaintext, like recipe 39. Only synthetic, secret-free data belongs in this proof of concept. Ignore rules are not encryption or an exhaustive secret scanner. File modes request owner-only access where supported; Windows ACL hardening was not tested or changed.
- Omega emits `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`, intentionally retained. The unfinished `investigate` step starts twice. Previously checkpointed `collect` and `classify` start once each. This proves checkpoint-boundary recovery, **not exactly-once external actions**. Real integrations require durable action receipts, idempotency and reconciliation.
- Single-writer, same workflow/version, same-machine process-crash recovery only. Host reboot, power loss/directory durability, concurrent writers, checkpoint migration/tampering, real providers and supervisor recovery are not tested.
- Omega CLI chat-memory write warnings remain separate and unresolved by this SDK experiment. No warning was silenced and no security setting was weakened.
- No full five-agent application, production repair, deployment or official hackathon run was performed. The user reports the existing public repository and initial Cloud analysis; this task implements CI locally without performing another Cloud analysis. See `PROGRESS.md` for the verified execution record.
