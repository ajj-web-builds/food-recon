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

Template smoke tests (health endpoint and home page) are named SMOKE-1 to SMOKE-3 in tests/e2e/smoke.spec.ts and tests/unit/health.test.ts.

## Always-on quality gates (enforced by CI)
- Lint, typecheck, unit tests and build pass.
- Lighthouse performance, accessibility and best-practices are 90 or more.
- No high or critical npm audit findings. No secrets in the repo.
