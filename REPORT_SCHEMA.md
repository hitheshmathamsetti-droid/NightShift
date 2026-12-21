# Next-day opening packet

Header: run ID, UTC observation window, generation time, revisions and last successful observation per source. Reuse investigation IDs across role views.

| Section | Contents |
|---|---|
| 1. Executive findings | Impact, outstanding decisions and investigation IDs |
| 2. Overnight changes | Commits, deployments and build transitions |
| 3. Newly discovered issues | First detections in the window |
| 4. Developer findings | Failing behavior, revision, reproduction and diff |
| 5. Platform engineering findings | Build, deployment and infrastructure evidence |
| 6. SRE findings | Impact, duration, recurrence and recovery signals |
| 7. Cross-agent correlations | Related IDs, grouping evidence and alternatives |
| 8. Root cause hypotheses | Evidence for and against each hypothesis |
| 9. Verified repairs | Base failure, candidate pass, suite result and matching gate |
| 10. Unsuccessful attempts | Rejections, incomplete attempts and blockers |
| 11. Issue lifecycle | Active, recovered and recurring issues with latest observation |
| 12. Agent statistics | Starts, completions, failures, retries, resumes and durations from actual events |
| 13. Evidence index | Source links, artifact IDs, collection times, coverage and freshness |

## Required record for every finding

- Stable investigation ID, severity and rationale, detection time in UTC, affected component and actual error or measured anomaly.
- Supporting evidence IDs, source locators, event and collection times, sanitized excerpts and freshness.
- Ordered investigation steps with agent, input revision, observed result and evidence IDs.
- Root cause status (unknown, suspected or confirmed), confidence rationale, supporting and conflicting evidence.
- Repair attempt ID, Tirion session, isolated branch, base and candidate SHAs, test and diff references where applicable.
- Verification results for base, candidate, suite and exact-revision Cloud analysis. Record pending checks and failures separately.
- Current issue status, latest observation, residual impact and next human decision.

Use zero only for observed empty intervals. Mark unavailable evidence with the reason. A passing candidate alone does not establish recovery.
