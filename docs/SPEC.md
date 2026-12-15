# Spec

> Owner: Nori (PM). Full detail lives in issue #4; this file records what was built.

## Goal
A browser-only app that helps a district manager (DM) reconcile food for several Domino's stores each period. The DM drops in store Food Worksheets plus SCC Delivery Hub exports, and the app lists every line that does not match. Files are parsed in the browser and never leave the device.

## Users
One user type, a DM, on a phone (390px) or laptop (1280px). No logins. A worksheet period runs Monday to Sunday, usually two weeks.

## Pages and features
| ID | Feature | Behavior | Priority |
| --- | --- | --- | --- |
| P-1 | Upload | Separate Worksheets area (manual, always) and SCC data panel (driven by `SourceProvider`). Type detected from content; chips with warnings; remove button; manual link of a Credit items file to a credit list row when auto-link is empty or ambiguous. pdfjs and exceljs load only on drop. | Must |
| P-2 | Dashboard | One card per store/period (flags, to review, matched, progress, status as text and icon) plus a summary strip. | Must |
| P-3 | Store detail | Results grouped by check type, flags first; status and type filters, text search, expandable rows, worksheet summary. | Must |
| P-4 | Store-by-store progress | Prev/Next (sticky bottom bar on mobile), store switcher with status and flag count, `[` and `]` shortcuts. Per result Reviewed/Resolved and a note; per store Done. Autosaved through `lib/storage` on every change and restored on switch, reload and reopen. | Must |
| P-5 | Export and sessions | CSV of Flag and Needs review rows (all stores, or the open store only), print view, JSON export/import (validated, versioned), save/load/delete sessions, Delete all local data. | Must |

Checks (`lib/checks`): food invoices, credits, transfers, beverage weeks, Food Bought (Cash). $0.01 tolerance. Reason codes are listed in docs/DECISIONS.md (ADR-0005).

## Design direction
Bold, high contrast, thick black borders, 44px touch targets, status never by color alone, WCAG 2.2 AA, mobile first.

## Data
Parsed, normalized data only; original files are not stored. Stored in IndexedDB (localStorage fallback) through `lib/storage`, in this browser only. Real exports are confidential: the repo, tests and screenshots use synthetic data only (stores 1001-1003). `.gitignore` blocks `*.xlsx` and `*.pdf` outside `tests/fixtures/`, plus `/samples/` and `/private/`.

## Integrations
None. CSP sets `connect-src 'self'`; no analytics, CDN scripts or CDN fonts; the pdfjs worker is bundled. No env vars.

SCC data enters only through the `SourceProvider` interface (`lib/sources`); the first implementation is `ManualUploadSourceProvider`. Planned, not built: SCC data auto-fetched each morning behind `SourceProvider` (likely a private Google Drive folder via Google sign-in). Worksheets stay manual. A remote provider sends data out of the browser, so it needs its own privacy ADR first (see ADR-0004).

## Out of scope
Logins, server storage, auth or Google/Drive code, editing worksheets, real data in the repo.
