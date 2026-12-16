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
Tests use the `I7-AC-n` prefix.

| ID | Behavior | Verified by |
|----|----------|-------------|
| I7-AC-2, 4, 5, 6 (data) | Pairing model: counterpart, statuses, "missing from" label, signed difference, no false not-found | tests/unit/pairing.test.ts |
| I7-AC-2 (transfers) | A transfer pair appears on both stores' views with the same result key | tests/unit/pairing.test.ts |
| I7-AC-7 (counts) | Summary flags equal the engine's flag count for the store | tests/unit/pairing.test.ts |
| I7-AC-1 | "Side by side" is the default tab, "By check" still works, tabs use tablist/tab/tabpanel with arrow keys, the tab survives Prev/Next | e2e "I7-AC-1: Side by side is the default tab and By check still works" |
| I7-AC-3 | Hover, focus or select highlights the partner; Enter selects, Esc clears | e2e "I7-AC-3: a matched pair highlights its partner..." |
| I7-AC-5 | Summary bar counts (Matched, Amount differs, Not found, Not on worksheet, Needs review) and All / Issues only | e2e "I7-AC-5: the summary bar has counts..." |
| I7-AC-7 (UI) | Reviewed/Resolved/note on left lines only, same state as By check | e2e "I7-AC-7: review controls sit on left lines only..." |
| I7-AC-8 | "Not found in ..." tags, "Not on this store's worksheet" tag, other stores' transfer lines on the right, transfers on both stores | e2e "I7-AC-8: not-found tags..." (credit-request not-found is covered by tests/unit/pairing.test.ts; the fixtures have no such case) |
| I7-AC-9 | Amount mismatch shows both amounts and the signed difference | e2e "I7-AC-9: an amount mismatch shows both amounts..." |
| I7-AC-10 | 390px stacked cards, 1280px two columns on one shared scroll (updated by issue #8), no horizontal scroll | e2e "I7-AC-10: rows stack at 390px and sit side by side at 1280px..." |
| I7-AC-11 | No axe violations on the Side by side tab at both sizes | e2e "I7-AC-11: no axe violations on the Side by side tab" |
| I7-AC-12 | Docs: SPEC P-3, this table, ADR-0007, CHANGELOG | docs/, CHANGELOG.md |
| I7-AC-13 | Lint, types, unit tests, build and e2e pass | CI |

Template smoke tests (health endpoint and home page) are named SMOKE-1 to SMOKE-3 in tests/e2e/smoke.spec.ts and tests/unit/health.test.ts.

## Phase 4: Row-aligned view and corrections (issue #8)
Unit tests use `I8`/`AC-n` names in tests/unit/rows.test.ts, pairing.test.ts and corrections.test.ts; e2e tests use `R-AC-n` in tests/e2e/recon.spec.ts.

| ID | Behavior | Verified by |
|----|----------|-------------|
| AC-1 | One row per pair, left and right cell with the same top and height, one shared scroll, column headings above the rows | unit "AC-1" (rows.test.ts); e2e "R-AC-1: both cells of a row have the same top and height at 1280px" |
| AC-2 | Same ID with differences stays one row with a flag per difference | unit "AC-2" (rows.test.ts); e2e "R-AC-2: the same ID with differences stays one row..." |
| AC-3 | Dashed "No matching record" placeholder plus reason, both directions; beverage and cash show a neutral "Checked inside the worksheet" box | unit "AC-3" (rows.test.ts); e2e "R-AC-3: a missing counterpart is a dashed placeholder..." |
| AC-4 | Row groups, summary counts, All / Issues only | unit "AC-4" (rows.test.ts); e2e "R-AC-4: Issues only keeps every row..." and "I7-AC-5" |
| AC-5 | Summary bar "Needs review" equals the store header's "to review" (no-data and cash lines included) | unit "AC-5" (pairing.test.ts) |
| AC-6 | 390px stacked pair cards, 44px targets, no horizontal scroll | e2e "R-AC-5: at 390px each row is a stacked card..." |
| AC-7 | Status by icon and text, keyboard selection and Esc, axe clean at 390 and 1280 | e2e "R-AC-6: no axe violations on the row view..." and "I7-AC-3", "I7-AC-11" |
| AC-8 | By check tab, progress, sessions, import/export unchanged | e2e "I7-AC-1", "AC-34", "save, load and delete a session..." |
| AC-9 | I7 e2e updated, R-AC-n added, docs updated | tests/e2e/recon.spec.ts, docs/, CHANGELOG.md |
| AC-10 | Synthetic data only, no new dependencies, workflows untouched | CI, review |
| AC-11 | Correct amount, date, ID/invoice, counterpart store or mark a known adjustment with a reason; original struck through with a "Corrected" badge; saved in the session and export/import; old sessions load | unit "AC-11" (corrections.test.ts); e2e "R-AC-7", "R-AC-8", "R-AC-9" |
| AC-12 | Corrections re-run pairing everywhere (other side, other store, counts, flags); resolved or reviewed rows leave Issues only | unit "AC-12" (corrections.test.ts); e2e "R-AC-11: fixing a transfer on store 1001 changes store 1002's row and counts" |
| AC-13 | Corrections log per store and whole session with Undo that re-matches | unit "AC-13" (corrections.test.ts); e2e "R-AC-10: undo removes the correction..." |
| AC-14 | Row band/tint plus icon and text, thick borders, corrected rows with their own border and badge; progress meter (text and `role="progressbar"`) per store and overall | e2e "R-AC-7", "R-AC-12: the progress meter shows issues left..." |
| AC-15 | Tests for correction, reload, export/import, undo, cross-store re-match, Issues only shrinking | unit corrections.test.ts; e2e R-AC-7 to R-AC-11 |

## Always-on quality gates (enforced by CI)
- Lint, typecheck, unit tests and build pass.
- Lighthouse performance, accessibility and best-practices are 90 or more.
- No high or critical npm audit findings. No secrets in the repo.

## Issue #10: invoice number matching

| ID | Criterion | Tests |
|---|---|---|
| AC-I1 | Pairing key is the digits without a 2-letter prefix or leading zeros, in checks, pairing and corrections | unit invoice-key.test.ts "AC-I1"; e2e I-AC-1 |
| AC-I2 | A different prefix still pairs and is flagged "Prefix differs: MX vs MN" (issue, can be Reviewed/Resolved/corrected) | unit "AC-I2"; e2e I-AC-2 |
| AC-I3 | An entry without letters shows a neutral "PULSE 4.0" chip, not an issue | unit "AC-I3"; e2e I-AC-1 |
| AC-I4 | Two SCC records with the same key are not auto-paired: "Ambiguous invoice number" lists both | unit "AC-I4" |
| AC-I5 | Worksheet cell shows what was entered, right cell the full SCC id | unit "AC-I1" (rows); e2e I-AC-1 |
| AC-I6 | Unit and e2e tests and docs | this table |
