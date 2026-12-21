# Proposed overnight workflow

Use TypeScript and Node with the published @future-agi/omega-core, @future-agi/omega-sdk and @future-agi/omega-memory libraries. Omega specifies Node 22.18+ and partial Windows support. Prefer a persistent Linux runner and test the exact environment before the six-hour shift. [Omega quickstart](https://github.com/future-agi/omega)

| Omega agent | Work | Evidence handed off |
|---|---|---|
| Sentinel | Poll allowlisted application logs, GitHub builds, commits and deployment records using read-only connectors. Track cursors and source freshness. | Source event IDs, revision, timestamps and actual symptom |
| Investigator | Correlate component, failure signature, revision and time window. Inspect changes and reproduce a functional failure on the base revision. | Stable investigation ID, alternatives, reproduction steps and baseline failure |
| Repair Engineer | Invoke bounded headless Tirion in a dedicated branch/worktree after reproduction. Generate a regression test and candidate fix. | Tirion session, test, diff and candidate SHA |
| Guardian | Run the identical regression test on base and candidate in matching environments, then run the wider suite. Retrieve Cloud analysis for the exact candidate. | Before/after outcomes, suite receipt and gate decision |
| Reporter | Read saved findings and actual agent events. Produce the three role views and identify stale or missing inputs. | Packet following REPORT_SCHEMA.md |

Carry run ID, investigation ID, input revision and artifact IDs through Omega handoffs. The evidence graph links observations to deployments, commits, tests, candidates and analyses. Group duplicate alerts under one investigation while preserving every original event ID. Record uncertainty when timing is the only link.

Save Omega checkpoints durably before dependent steps. A killed in-flight action may replay. Journal intent under a stable investigation/step/input key before each external action, persist its receipt, and reconcile branch, commit or analysis before retry. Block ambiguous outcomes. [Recipe 39](https://github.com/future-agi/omega/tree/main/examples/cookbook/39-crash-safe-workflow)

Use a host timer to invoke Omega due-run against a persistent SQLite run store. Deduplicate scheduled epochs. An Omega worker claims the shift and polls sources throughout it. A supervisor restarts the worker against the same store. [Recipe 41](https://github.com/future-agi/omega/tree/main/examples/cookbook/41-nightly-scheduled-agent)

Adapt supervised CLI sessions, cancellation and orphan recovery to Tirion. The recipe uses a stand-in reviewer. Validate real headless input, exit status, restricted credentials and single-writer worktree ownership. [Recipe 52](https://github.com/future-agi/omega/tree/main/examples/cookbook/52-supervise-cli-subagents)

Reject failed tests or gate results. Leave verification pending if matching analysis is unavailable. Preserve verified candidates for human review. Operational recovery requires fresh application evidence.
