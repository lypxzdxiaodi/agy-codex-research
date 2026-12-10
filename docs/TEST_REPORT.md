# Initial verification

Environment: Linux sandbox, Node 22.16.0, Git 2.47.3.
Command: `npm test`.
Result: 9 tests passed, 0 failed.
Coverage is functional, not a measured line coverage figure. Tests use temporary directories and synthetic upstream fixtures, and make no network/model requests. Real upstream checkout could not be cloned due to DNS/network restrictions in the build environment; no upstream test suite, Codex subscription, Antigravity UI, Windows/macOS runner, or SSH host was exercised. CI workflow is included but has not run on GitHub. The code does not implement a hard authorization boundary or automatic session discovery. See ACCEPTANCE.md.

## 2026-12-10: first hosted CI

Run [48514331797](https://github.com/lypxzdxiaodi/agy-codex-research/actions/runs/48514331797): Linux bridge passed 24 tests; macOS bridge passed 23/24, failed initialization recovery at 150 ms. Windows Node 20 failed test discovery because the shell did not expand the wildcard. Windows Node 22, Linux Node 20/22 and macOS Node 20 governance passed; macOS Node 22 was queued at inspection. Corrective changes use Node test discovery and adapt only the assembled test fixture to 2000 ms (still checks timeout and respawn). Production transport and exact vendor remain unchanged. npm ci reported one critical advisory; add audit JSON output to identify it, remediation and clean audit required before preview. New CI results pending. No real desktop or paid model test.
