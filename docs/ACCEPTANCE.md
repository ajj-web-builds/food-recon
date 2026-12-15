# Acceptance criteria

Source of truth: issue #4 (AC-1 to AC-34). Tests include the ID in their name. Verification is by CI (`npm run check`, `npm run test:e2e`, Lighthouse, audit, gitleaks, CodeQL). All data is synthetic (stores 1001-1003).

| ID | Criterion (short) | Test or evidence |
| --- | --- | --- |
| AC-1 | Template scripts work and all CI checks are green | CI |
| AC-2 | No real data in repo; `.gitignore` guards; fixtures are synthetic | tests/unit/fixtures-synthetic.test.ts, .gitignore |
| AC-3 | Mixed files auto-detected by content; chips; warnings for bad files | tests/unit/parsers.test.ts, tests/e2e/recon.spec.ts |
| AC-4 | Worksheet parser (shifted layout, dates, amounts, merged cells, NOTES stop) | tests/unit/parsers.test.ts |
| AC-5 | My Orders, Credit list, Credit items parsers | tests/unit/parsers.test.ts |
| AC-6 | Invoice PDF parser | tests/unit/parsers.test.ts |
| AC-7 | Food invoice check, every reason code, $0.01 tolerance | tests/unit/checks.test.ts |
| AC-8 | Credit check, auto-link and manual link | tests/unit/checks.test.ts, tests/e2e/recon.spec.ts |
| AC-9 | Transfer pairing check | tests/unit/checks.test.ts |
| AC-10 | Beverage week check | tests/unit/checks.test.ts |
| AC-11 | Food Bought (Cash) review | tests/unit/checks.test.ts |
| AC-12 | Result model fields | tests/unit/checks.test.ts |
| AC-13 | Dashboard cards and summary strip | tests/e2e/recon.spec.ts, tests/unit/review.test.ts |
| AC-14 | Store detail: grouping, filters, search, expandable rows, summary | tests/e2e/recon.spec.ts, tests/unit/review.test.ts |
| AC-15 | CSV export of flags, formula-injection safe | tests/unit/review.test.ts, tests/e2e/recon.spec.ts |
| AC-16 | Print view | tests/e2e/recon.spec.ts |
| AC-17 | All persistence through `lib/storage`; delete all local data | tests/unit/storage.test.ts, tests/e2e/recon.spec.ts |
| AC-18 | JSON export/import round trip, validation, real-data warning | tests/unit/review.test.ts, tests/e2e/recon.spec.ts |
| AC-19 | ADR: browser-only, storage interface, xlsx 0.18.x rejected | docs/DECISIONS.md (ADR-0004) |
| AC-20 | No cross-origin or write requests; CSP `connect-src 'self'`; local PDF worker | tests/e2e/recon.spec.ts, next.config.ts |
| AC-21 | exceljs, not xlsx 0.18.x; npm audit passes | package.json, CI audit |
| AC-22 | Synthetic fixture generator | `npm run fixtures`, tests/unit/parsers.test.ts |
| AC-23 | Unit tests for parsers, reason codes, storage, CSV | tests/unit |
| AC-24 | E2E reference scenario for stores 1001 and 1002 | tests/e2e/recon.spec.ts |
| AC-25 | Layout at 390px and 1280px, 44px targets | tests/e2e/recon.spec.ts (no horizontal scroll), PR screenshots |
| AC-26 | Accessibility basics, axe on main screens | tests/e2e/recon.spec.ts |
| AC-27 | Lighthouse 90+; pdfjs and exceljs load only on drop | CI Lighthouse, dynamic imports in components/ReconApp.tsx |
| AC-28 | SPEC and ACCEPTANCE match issue; README explains use and privacy | docs/SPEC.md, README.md |
| AC-29 | Single PR, not merged by builder, ACs listed | PR description |
| AC-30 | SCC data via `SourceProvider`; separate panels; fake provider test | tests/unit/sources.test.ts |
| AC-31 | Future auto-fetched SCC source recorded | docs/DECISIONS.md, docs/SPEC.md |
| AC-32 | Prev/Next (sticky on mobile), store switcher, `[` and `]` | tests/e2e/recon.spec.ts |
| AC-33 | Reviewed/Resolved, notes, Done, autosave through `lib/storage` | tests/unit/review.test.ts, tests/e2e/recon.spec.ts |
| AC-34 | Persistence across switches, reload, Done status, JSON keeps progress | tests/e2e/recon.spec.ts |

## Phase 2: Google sign-in and Drive SCC source (issue #6)
Test names use the `I6-AC-n` prefix to stay apart from issue #4's numbering.

| ID | Acceptance item | Verified by |
|----|-----------------|-------------|
| I6-AC-1 to 3 | `SccBundle`, strict validator, deterministic builder | tests/unit/scc-bundle.test.ts |
| I6-AC-4 to 7 | `npm run scc:bundle` CLI, Node PDF parsing, usage docs | tests/unit/scc-cli.test.ts, README, docs/SCC-BUNDLE.md |
| I6-AC-8, 17, 18, 22 | GIS wrapper, Drive provider, memory-only token, read-only GETs | tests/unit/gis.test.ts, tests/unit/drive.test.ts |
| I6-AC-9 | Folder ID default, validated override, reset | tests/unit/drive.test.ts, tests/e2e/google.spec.ts |
| I6-AC-10 | Newest bundle, strict validation, distinct errors | tests/unit/drive.test.ts, tests/e2e/google.spec.ts |
| I6-AC-11 | Bundle gives the same results as manual upload | tests/unit/drive.test.ts |
| I6-AC-12, 14, 16 | Source panel (Pulled at CT, Period, counts, stores), Refresh, source switch, sign in/out | tests/e2e/google.spec.ts, tests/unit/stale.test.ts |
| I6-AC-13 | Staleness warning over 36 h (35h59m / 36h01m) | tests/unit/stale.test.ts, tests/e2e/google.spec.ts |
| I6-AC-15 | No client ID: manual only, no Google script or call | tests/e2e/drive-fallback.spec.ts |
| I6-AC-19, 20 | CSP additions, ADR-0006, privacy text | next.config.ts, docs/DECISIONS.md, docs/SPEC.md |
| I6-AC-21, 23 | Google fully mocked in e2e; axe on signed-out, signed-in, stale, error and settings states | tests/e2e/google.spec.ts |
| I6-AC-24 to 26 | No regressions, docs, `.env.example` | CI, docs/, CHANGELOG.md |

## Phase 3: Two-pane store view (issue #7)
Phase 1 (data side) is done; UI rows are filled in by phases 2 and 3. Tests use the `I7-AC-n` prefix.

| ID | Behavior | Verified by |
|----|----------|-------------|
| I7-AC-2, 4, 5, 6 (data) | Pairing model: counterpart, statuses, "missing from" label, signed difference, no false not-found | tests/unit/pairing.test.ts |
| I7-AC-2 (transfers) | A transfer pair appears on both stores' views with the same result key | tests/unit/pairing.test.ts |
| I7-AC-7 (counts) | Summary flags equal the engine's flag count for the store | tests/unit/pairing.test.ts |
| I7-AC-1, 3, 7 (UI), 8, 9, 10 | Two panes, linking, summary bar, responsive, accessible status, nothing lost | Phase 2 (UI), phase 3 (e2e): pending |
| I7-AC-11 to 13 | e2e, docs (ADR-0007), privacy and CI | Phase 3: pending |

Template smoke tests (health endpoint and home page) are named SMOKE-1 to SMOKE-3 in tests/e2e/smoke.spec.ts and tests/unit/health.test.ts.

## Always-on quality gates (enforced by CI)
- Lint, typecheck, unit tests and build pass.
- Lighthouse performance, accessibility and best-practices are 90 or more.
- No high or critical npm audit findings. No secrets in the repo.
