# Changelog

All notable changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Add an entry in every PR.

## [Unreleased]

### Added
- SCC bundle (issue #6, phase A): `lib/scc/bundle.ts` with `SccBundle`, `SCC_BUNDLE_VERSION`, a strict `validateSccBundle` and a deterministic `buildSccBundle`; the `npm run scc:bundle -- <rawDir> <out.json>` CLI that reuses the existing parsers; `docs/SCC-BUNDLE.md`; `.gitignore` guards for `/scc-*.json` and `/raw/`. Not yet used by the UI.
- Drive SCC source (issue #6, phase B, logic only, no UI yet): `lib/sources/gis.ts` (Google Identity Services token client, script loaded on demand, scope `drive.readonly`), `lib/sources/drive.ts` (`DriveSourceProvider`: newest `scc-*.json`, strict validation, 25 MB limit, plain-English errors, in-memory token with expiry, sign-out revokes), `lib/scc/to-session.ts` (bundle to `SessionData`), a Drive folder override in `lib/storage`, and `createDriveProvider()` in `lib/sources/config.ts`. New env vars `NEXT_PUBLIC_GOOGLE_CLIENT_ID` and `NEXT_PUBLIC_SCC_FOLDER_ID` (in `.env.example`).
- Google sign-in and Drive SCC source UI (issue #6, phase C): a "Google Drive SCC source" panel with Sign in with Google / Sign out, Refresh, Pulled at (CT), Period, counts, stores, a clear active-source indicator with a switch (no mixing), a 36-hour staleness warning, a Drive folder Settings field with Reset, and a hidden sign-in with an explanation when no client ID is set. CSP widened minimally for Google (ADR-0006). e2e with Google fully mocked (`tests/e2e/google.spec.ts`, `drive-fallback.spec.ts`) and a second Playwright project that builds with dummy env vars into `.next-google`. Docs: SPEC, ACCEPTANCE (Phase 2 table), ADR-0006, README.

- `scc:bundle` accepts the real raw layout (issue #6 addendum): tolerant manifest (extra keys ignored, stores as objects or strings, `pulledAt` offset normalized to Z), `my_orders/`, `my_orders_totals.json` merged into the additive `orders[].totalDollars`, `credit_requests/`, orders without an invoice kept, and warnings (not failures) for unmatched PDFs and a Total $ vs PDF mismatch. The flat layout still works.
- Issue #6 QA batch 2: invoice amounts found by position (TOTAL AMOUNT DUE above its label), invoices with no Food section are valid (food 0, "No food on this invoice"), a missing Non-Food section no longer warns, the CLI skips unusable files with a bundle warning instead of aborting, bundle warnings are de-duplicated and capped at 100, the Drive panel shows "Notes from the pull (N)", e2e host checks compare the parsed hostname, and `/.next-*` build folders are git- and eslint-ignored.

### Fixed
- Issue #6 QA: the storage guard test scans app code and unit tests only; e2e Drive URLs are parsed with `URLSearchParams`; a refresh in flight when you sign out no longer repopulates the bundle; the Drive list follows `nextPageToken` (10 page cap), uses a loose `name contains 'scc'` query with the strict filter in code, and sets `supportsAllDrives`; loading or importing a session switches the SCC source to manual files; invoice TOTAL AMOUNT DUE, TOTAL TAXES and Non-Food SUBTOTAL are read when the amount is on the line below its label.
- Claude workflow: gave the job token write access to contents, pull requests and issues so @claude can push its branch and open a PR; merging stays human-only.

- Build: exceljs is loaded from its browser bundle (`exceljs/dist/exceljs.bare.min.js`, with a type shim) so Turbopack no longer tries to bundle the Node build.
- Uploads: a pending-batch counter keeps "Reading files…" up until every batch finishes, and a thrown parse error now produces an error chip.
- Session import validates every nested field (types, known line kinds, ISO dates) before accepting; manual credit links are saved with sessions, autosave and JSON export (keyed by credit invoice numbers).
- Unknown worksheet lines now produce a Needs review result (`UNKNOWN_LINE_TYPE`, check type "Worksheet lines"). CSV export includes Flag and Needs review rows, for all stores or the open store. Worksheet summary starts collapsed, filters are compact, the store switcher label is shorter, a polite live region announces results, and DATE_DIFFERS shows the PDF Food SUBTOTAL.

### Added
- Phase 4 of the food reconciliation app (#4): fixed the `storeDone` import typing, manual Credit items to credit request link dropdown, Playwright e2e (reference scenario, persistence, exports, no cross-origin requests, axe), Content-Security-Policy with `connect-src 'self'`, a real-data warning on JSON export, and SPEC, ACCEPTANCE, ADR and README updates. Template smoke tests renamed SMOKE-1 to SMOKE-3.
- Phase 3 of the food reconciliation app (#4): UI. Worksheets and SCC data upload panels (content detection, file chips, warnings, lazy-loaded pdfjs/exceljs), dashboard with store cards and summary strip, store detail (grouped results, filters, search, expandable rows, worksheet summary), store switcher with Prev/Next and `[` `]` shortcuts, Reviewed/Resolved/notes and per-store Done with autosave and restore, CSV export of flags, print view, JSON session export/import, saved sessions and Delete all local data.
- Phase 2 of the food reconciliation app (#4): pure checks engine in `lib/checks` (food invoices, credit memos, transfers, beverage weeks, Food Bought (Cash)) with the shared result model, $0.01 tolerance and unit tests over the synthetic fixtures. No UI yet.
- Phase 1 of the food reconciliation app (#4): shared types, parsers (worksheet, My Orders, invoice PDF, credit list, credit items) with content detection, `SourceProvider` seam with manual-upload provider, `lib/storage` (IndexedDB + localStorage fallback), synthetic fixture generator (`npm run fixtures`), unit tests, ADR-0004, `.gitignore` privacy rules. No UI yet.
- Starter app: home page and /api/health route.
- CI (lint, typecheck, unit, build, Playwright, Lighthouse, audit, secret scan), CodeQL, Dependabot.
- Claude Code workflow, issue and PR templates, builder rules (AGENTS.md, CLAUDE.md).
