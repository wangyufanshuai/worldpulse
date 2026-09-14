# Editorial Observatory UI

2026-09-12: presentation-layer redesign of the existing Vue Studio.

## Visual system

- Paper reading surfaces, charcoal atlas and a restrained burnt-orange active state.
- One project headline, a compact lifecycle rail, a dominant map and a narrow run-control column.
- Governance summaries remain available below the main work area; original routes, role checks and lifecycle actions are preserved.
- Shared tokens and compatibility styling live in `frontend/src/editorial.css`, imported after the legacy stylesheet. No legacy component was deleted.
- Natural Earth geometry replaces the decorative background image in the overview map; the old image remains available to legacy surfaces. Country anchors and arcs are schematic, not actual shipping routes or event coordinates.
- No run means no overview risk/route/event markers. Existing numeric projections remain authoritative after a run. Unmappable causal relations remain available through the map's causal index and graph view.
- Keyboard-accessible map controls and a narrow-screen country list preserve access without tiny map labels. Reduced-motion settings are respected.

## References

- [kepler.gl time playback](https://docs.kepler.gl/docs/user-guides/h-playback): a map-associated temporal control, rather than a separate decorative timeline. Reviewed via Exa; no framework code copied.
- [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/): public-domain map data. Exact asset origin and transformations are recorded in `frontend/src/assets/war-room/SOURCES.md`.

## Verification boundary

The preview uses the isolated `data/worldpulse-ui-review-20260912.db`, with mock Agent and disabled AI provider. The UI validation project is test data, not a geopolitical assessment.

Frontend production build, type checking and unit/structural tests are checked separately from in-app browser interactions. Browser checks cover project creation, one deterministic run, map day selection, country detail and representative data/evidence navigation. They do not establish predictive validity, historical benchmark completion or human design approval. Full backend and external PostgreSQL/benchmark gates are unaffected by this visual change.

## Completion pass — 2026-09-13

- Command search, entity details, run details, notifications and explanation drawers now use native modal dialogs with accessible names, initial focus, Tab wrapping, Escape handling (including search inputs), focus restoration and inert background behavior. Ctrl/Meta+K opens workspace search only when that surface is present.
- The atlas has bounded 100–250% zoom and reset. Project history supports local text filtering, request errors/retry and whitespace-only creation is rejected before dispatch. Events can be filtered by their stored type.
- Removed hard-coded fallback country risks, military units and fabricated event narratives from empty map projections. Empty runs have no invented timestamps, durations or checkpoint IDs. Historical summary rows use the recorded run timestamp and do not impersonate worker logs.
- The global-risk KPI now reads the stored terminal `timeline.global_risk`, not the maximum country risk. The max-chain KPI is explicitly labeled as a maximum, and a recorded zero is not displayed as missing. Historical runs without an audit artifact no longer receive a completed audit stage.
- Continued paper-theme coverage for research briefs, uncertainty panels, commands and module controls. The existing human-review, AI-development-review and release gates remain unchanged.

Accessibility mechanisms were checked against [Headless UI's Vue Dialog documentation](https://headlessui.com/v1/vue/dialog) and [its open-source Dialog implementation](https://github.com/tailwindlabs/headlessui/blob/main/packages/@headlessui-vue/src/components/dialog/dialog.ts) through Exa and the GitHub connector. This project uses the browser's native dialog and small local behavior, not copied framework code or an additional dependency.

The first E2E attempt exposed a missing Playwright browser binary (10 browser cases never launched; four API cases passed). Installed only the matching Chrome Headless Shell test runtime, then re-ran the actual suites. Added user-flow regressions for dialog focus/Escape, narrow viewports, map zoom, project filtering and honest empty states; keep the JSON test report under ignored `frontend/output/`, not as release or human-evaluation evidence.

Final engineering verification on 2026-09-13: 161 frontend unit/structural tests and all 16 Playwright E2E tests passed, including the new 320/375/414/768px dialog/empty-state flow; type check and production build passed. E2E uses separate databases and ports 8011/5174. In-app browser checks covered the existing isolated preview project, command search, focus/closure and screenshots. The in-app viewport override did not apply reliably to a non-selected tab, so it is not counted as narrow-screen evidence; those checks are provided by the actual E2E browser viewport tests.

During development, the new keyboard test caught Tab escaping the expected control cycle and Escape clearing a native search input instead of closing its dialog. Both were fixed and the full 16-test suite re-run successfully. Existing governance input file hashes remained unchanged; no commit, push, deployment or historical data review was performed.

## Reliability and recovery pass — 2026-09-13

This continuation keeps the same visual system and existing API contracts. It addresses interrupted research workflows, not a new application architecture or a change to review authority.

- Initial project failures now leave a named recovery screen instead of a permanent loading message. Missing projects, inaccessible projects, server errors and network errors have distinct safe messages. Retry repeats the requested run; a failed historical selection does not relabel the previously loaded run.
- Workspace loading uses request generations and a project-keyed component boundary. Older project/run responses cannot replace the current primary snapshot. Independent supporting panels load concurrently; organization-scoped intelligence and evaluation still wait for ingestion context. No measured latency reduction is claimed.
- Run and chat submission have in-flight guards and visible failure messages. Blank questions do not dispatch requests, failed questions retain their drafts, and queued/running lifecycle jobs cannot be accidentally submitted again through the sandbox button. A seed of zero is preserved.
- Lifecycle reads share an in-flight request. Stopped subscriptions and disposed scopes ignore late responses; events from different runs do not share sequence cursors. Terminal controls release subscriptions. An accepted run creation followed by a failed history read is explicitly shown as an accepted task with synchronization pending, not as a failed creation inviting a duplicate POST.
- Run comparisons and replay exports are invalidated by changes to their project, selected run, or comparison pair. Failed requests expose retryable errors, pending comparisons cannot silently produce single-run exports, and a failed export no longer produces a success toast. Notification/evaluation subscriptions cannot be reopened by a late callback after leaving the project.
- Replay preview uses the shared native dialog. Explicit return-focus targets cover asynchronous export buttons, which temporarily lose focus while disabled. Report findings and quick-question buttons now use dark foregrounds on paper surfaces. New timelines reset replay state even when they have the same number of ticks; empty timelines cannot start playback.

Verification is deliberately separated:

- Engineering: 182 frontend unit/structural tests; type checking and production build. The focused Python lifecycle, reliability, execution-contract and replay-proof suites passed 48 tests. `verify_v2_boundaries.py` reported no forbidden or legacy imports. These are not the full backend or external PostgreSQL suite.
- Browser: all 18 Playwright E2E tests passed with zero skips, unexpected outcomes or flaky cases (final report: `frontend/output/workspace-reliability-final-e2e.json`). The new recovery cases exercise a controlled HTTP 503, explicit retry, missing-project exit, replay export retry, focus restoration, report contrast and a 375px preview. Existing governance/compiler/lifecycle flows remain in the full suite. The first export-modal test found focus restoration failure; the application was fixed before rerunning.
- In-app visual inspection: opened the existing isolated preview project, checked the stored-run replay preview, verified Escape restores the export button, confirmed the updated report foreground, and checked a missing-project recovery screen. No console errors were recorded during the successful replay flow; the deliberately missing project naturally returns HTTP 404. Initial connection-refused/stale error-tab attempts are not counted as successful checks.
- Not performed: human historical-material review, production deployment, predictive validation, whole-backend regression, measured performance benchmarking, or Phase 4D work. Earlier Exa/GitHub design references remain references; no new external research or dependency was needed for these local reliability fixes.

Screenshots are local, ignored outputs under `frontend/output/workspace-reliability/`: `replay-desktop.png`, `recovery-desktop.png`, `replay-mobile.png`, and `recovery-mobile.png`. Mobile screenshots come from the Playwright suite, not an assumed in-app viewport override. The preview uses only `data/worldpulse-ui-review-20260912.db` with mock Agent and AI provider disabled; E2E uses its own per-process databases.

Protected input SHA-256 values remain identical to the start of this pass:

| File | SHA-256 |
| --- | --- |
| `README.md` | `65219417D236F5BA7C2957486A7CF9DD76FF89B45BB024BA2C1D1C388815634A` |
| `work/pilot-curation-dossier.json` | `EF4E775CEB38EFA88B4D81DE8758FA5BFB68DCF139C898ED5B4ABF3806350CF4` |
| `work/pilot-review.pilot.json` | `754E4D792884FE7AA630F8F9E100A5488AA7DEA4CE49C56BB1B959A68994C21E` |

The existing dirty backend/AI-development-review changes were preserved. No files were staged and no commit, push or release was made.
