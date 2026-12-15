# Changelog

All notable changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Add an entry in every PR.

## [Unreleased]

### Fixed
- Claude workflow: gave the job token write access to contents, pull requests and issues so @claude can push its branch and open a PR; merging stays human-only.

### Added
- Phase 4 of the food reconciliation app (#4): fixed the `storeDone` import typing, manual Credit items to credit request link dropdown, Playwright e2e (reference scenario, persistence, exports, no cross-origin requests, axe), Content-Security-Policy with `connect-src 'self'`, a real-data warning on JSON export, and SPEC, ACCEPTANCE, ADR and README updates. Template smoke tests renamed SMOKE-1 to SMOKE-3.
- Phase 3 of the food reconciliation app (#4): UI. Worksheets and SCC data upload panels (content detection, file chips, warnings, lazy-loaded pdfjs/exceljs), dashboard with store cards and summary strip, store detail (grouped results, filters, search, expandable rows, worksheet summary), store switcher with Prev/Next and `[` `]` shortcuts, Reviewed/Resolved/notes and per-store Done with autosave and restore, CSV export of flags, print view, JSON session export/import, saved sessions and Delete all local data.
- Phase 2 of the food reconciliation app (#4): pure checks engine in `lib/checks` (food invoices, credit memos, transfers, beverage weeks, Food Bought (Cash)) with the shared result model, $0.01 tolerance and unit tests over the synthetic fixtures. No UI yet.
- Phase 1 of the food reconciliation app (#4): shared types, parsers (worksheet, My Orders, invoice PDF, credit list, credit items) with content detection, `SourceProvider` seam with manual-upload provider, `lib/storage` (IndexedDB + localStorage fallback), synthetic fixture generator (`npm run fixtures`), unit tests, ADR-0004, `.gitignore` privacy rules. No UI yet.
- Starter app: home page and /api/health route.
- CI (lint, typecheck, unit, build, Playwright, Lighthouse, audit, secret scan), CodeQL, Dependabot.
- Claude Code workflow, issue and PR templates, builder rules (AGENTS.md, CLAUDE.md).
