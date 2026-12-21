# DayZero

Autonomous Overnight Engineering Intelligence — currently a minimal Omega crash-recovery proof of concept.

Licensed under the [MIT License](LICENSE). Dependency licenses remain their own; npm metadata stays `private: true` to prevent accidental package publication.

This is an original, local technical experiment, **not the official six-hour hackathon run** and not the full DayZero application. It uses synthetic incident data, no production connectors, no model calls, no credentials and no repair actions.

## Tooling and provenance

**Tirion is the primary coding and testing tool. Codex is a supporting AI tool**, used for inspection, planning, documentation and implementation assistance through the configured assistant. Supporting tools also include Node.js, npm, PowerShell, Node's built-in test runner and official Omega libraries. Earlier planning documents record Codex inspection work. No supplementary Gemini call was needed for this deterministic test; the user's working Gemini authentication was not re-tested or read.

The recovery mechanism follows [official Omega cookbook recipe 39](https://docs.futureagi.com/docs/omega/cookbook/39-crash-safe-workflow/): `AgentWorkflowRunner`, an awaited `workflow.checkpointed` handler and `runner.resume(..., { checkpoint })`. The DayZero investigation workflow and test harness are local original code, not the cookbook's order/payment example or its execution evidence.

## Project setup and testing

Use a personal or otherwise permitted checkout of this project; no public repository URL has been created yet. Run commands from the project root. Install Node >=22.18.0 with a compatible npm release, and Git for the later publication workflow. The test runner starts and forcibly stops only its own worker process. No global Omega CLI installation, provider account or API key is needed to run these tests.

### Windows

Verified locally: Node **26.3.1**, npm **11.16.0**, Omega CLI **1.9.0**, and official packages **1.9.0**. Omega packages require Node >=22.18.0. Use the `.cmd` launchers on this host; the PowerShell `omega` launcher was blocked by policy, and no execution policy was changed.

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd test
```

`npm ci` is the clean-install reproduction command; this session used `npm.cmd install --save-exact` to create the lockfile. All dependencies are pinned. `omega-core` executes the workflow, `omega-memory` is its dependency, and `omega-sdk` is installed in line with the project architecture but is not needed by the recovery harness.

On Linux/macOS, use `npm ci`, `npm run check`, and `npm test`. Those hosts have not been verified by this project's recorded runs.

### Environment configuration

The current proof of concept requires **no secrets or `.env` file**. `.env.example` contains only a placeholder `SONAR_TOKEN` for later SonarQube Cloud onboarding. It is documentation, not a working token, and the application/tests do not automatically load dotenv files. Do not add model keys merely to run the recovery tests. For future analysis, inject a token from a trusted environment or CI secret store; never pass a real token in committed configuration, command examples, logs or chat.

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
| `test/recovery.test.mjs` | Six recovery/failure tests and timestamped evidence generation. |
| `package.json`, `package-lock.json` | Commands, Node requirement and pinned dependencies. |
| `.env.example`, `.gitignore` | Placeholder-only environment documentation and publication boundaries. |
| `sonar-project.properties` | Source/test scope only; Cloud onboarding remains pending. |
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

Every `npm.cmd test` run creates a unique `.runtime/<UTC timestamp>-<UUID>/` directory and retains all artifacts, including failures:

- `tests.jsonl`, `summary.json`: timestamped test outcomes and runtime identity.
- `crash-resume/supervisor.jsonl`: actual spawn, kill and exit observations.
- `execution.jsonl`: actual tool starts/completions and Omega step starts.
- `checkpoints.jsonl`: checkpoint phase, sequence, IDs and completed/next steps.
- `checkpoint-before-kill.json`: exact checkpoint retained before termination.
- `checkpoint.json`, `result.json`: latest Omega state and actual result.
- `verification.json`: asserted recovery counts and process IDs.
- Per-worker stdout/stderr logs, including Omega's unsuppressed warning.

The six automated cases cover crash/resume, uninterrupted execution, injected checkpoint-write failure, and missing, corrupt or wrong-workflow checkpoints. Invalid recovery input fails without starting tools. A persistence failure stops dependent steps. Test failures are retained, not deleted or rewritten as successes.

For a separately supervised manual run, use a new local directory:

```powershell
node src/recovery.mjs crash .runtime/manual-unique-run
# Terminate that Node process from another terminal while investigate is unfinished.
node src/recovery.mjs resume .runtime/manual-unique-run
```

The automated harness performs the forceful termination itself and is the recommended reproduction path. Do not launch multiple writers against one directory or reuse an old directory for a fresh run.

## SonarQube Cloud preparation — not connected yet

`sonar-project.properties` separates all current production code (`src`) from tests (`test`), following SonarSource's [analysis-scope guidance](https://docs.sonarsource.com/sonarqube-cloud/managing-your-projects/project-analysis/setting-analysis-scope/setting-initial-scope). There are no source, coverage or duplication exclusions and no quality-gate overrides. Scope must be reviewed again when new source directories are added; scanner automatic-configuration modes can ignore explicit scope settings, so confirm the analyzed file list during onboarding.

Later, after explicit authorization to publish and connect services:

1. Create/import the permitted public GitHub project and the corresponding Cloud project. Obtain the actual organization and project identifiers; none are invented or active in this checkout.
2. Follow SonarSource's [GitHub Actions integration guidance](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/ci-based-analysis/github-actions-for-sonarcloud). Configure authentication with least privilege in the service's secret store, not this repository. Do not expose tokens to untrusted fork code.
3. Select the appropriate analysis mode and pin/review CI action versions. Run installation, syntax checks and all tests before analysis of the same revision. No CI workflow or scanner package is provisioned in this preparation step.
4. Add a real coverage-report pipeline if required by the event gate. The current Node tests do not produce an LCOV report; six passing tests are **not** a coverage result. Do not create a dummy report or exclude code to make coverage pass.
5. Preserve the **original event quality gate**, its thresholds, rules and new-code definition. Require the actual Cloud quality-gate result on the exact candidate/main SHA; scanner upload success or local tests alone are not a gate pass. Missing, failed or stale analysis stays pending/failed, never silently green.

Account access, identifiers, scanner/CI setup, coverage and an actual Cloud analysis remain pending. No SonarQube gate has been changed or claimed as passing.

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

Before the future first commit/push, enumerate the exact files Git will include and scan their contents for secrets. Keep legitimate source and tests included; do not use blanket `*.json` or `test/` exclusions. Inspect the staged file list and diff again, enable appropriate hosting secret protection, and never force-add ignored private directories. `.gitignore` does not remove files already tracked or erase history. If a credential is found in tracked history, stop publication and route rotation/revocation and history remediation to human review without copying the credential into reports.

The intended public set is the source/tests, project documents, manifests/lockfile, license, ignore rules, environment example and source/test scanner scope. Local agent sessions and generated runtime evidence are not publication artifacts. Keep original run evidence privately; publish only separately reviewed sanitized evidence when required for the event.

## Security and boundaries

- `.gitignore` excludes local agent/session directories (`.omega/`, `.tirion/`, `.agents/`, `.codex/`, `.claude/`, `.gemini/`), `.runtime/`, dependencies, environment files except `.env.example`, scanner/coverage output, local editor/MCP configuration and common credential/key files. The project root remains uninitialized; publication checks use isolated temporary Git metadata under ignored `.runtime/`. No remote repository was created.
- No existing credentials or Omega chat-memory files were opened or changed. Child workers receive only a small OS environment allowlist, not provider keys or `NODE_OPTIONS`.
- Checkpoints are plaintext, like recipe 39. Only synthetic, secret-free data belongs in this proof of concept. Ignore rules are not encryption or an exhaustive secret scanner. File modes request owner-only access where supported; Windows ACL hardening was not tested or changed.
- Omega emits `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`, intentionally retained. The unfinished `investigate` step starts twice. Previously checkpointed `collect` and `classify` start once each. This proves checkpoint-boundary recovery, **not exactly-once external actions**. Real integrations require durable action receipts, idempotency and reconciliation.
- Single-writer, same workflow/version, same-machine process-crash recovery only. Host reboot, power loss/directory durability, concurrent writers, checkpoint migration/tampering, real providers and supervisor recovery are not tested.
- Omega CLI chat-memory write warnings remain separate and unresolved by this SDK experiment. No warning was silenced and no security setting was weakened.
- No full five-agent application, production repair, SonarQube analysis, deployment, remote GitHub repository or official hackathon run was performed. See `PROGRESS.md` for the verified execution record.
