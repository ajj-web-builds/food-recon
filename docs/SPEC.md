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
| P-3 | Store detail | Results grouped by check type, flags first; status and type filters, text search, expandable rows, worksheet summary. Issue #7: a default "Side by side" tab with the store's worksheet on the left and everything else on the right (SCC invoices, credit requests, other stores' worksheets), each line tagged matched, amount differs, or what it is missing from; the grouped view stays as a "By check" tab. Selecting a line highlights its partner on the other pane; the summary bar counts Matched, Amount differs, Not found, Not on worksheet and Needs review, with All / Issues only filters. Below 768px the panes stack with the counterpart shown under each worksheet line. Review controls sit on worksheet lines only. Pairing model: ADR-0007 (`lib/pairing.ts`, `components/TwoPane.tsx`). | Must |
| P-3a | Rows and corrections (issue #8) | The "Side by side" tab is one list of rows (worksheet line left, counterpart or dashed "No matching record" placeholder right) on one shared scroll, with a flag per difference. Each row has a status band, tint, icon and text; corrected rows have their own blue border and a "Corrected" badge. A "Correct" control changes amount, date, ID/invoice or counterpart store, or marks a known adjustment, with a required reason; it re-matches every store at once, and a per-store and whole-session log lists each correction with Undo. A progress meter (text and `role="progressbar"`) shows issues left per store and overall. | Must |
| P-3b | Invoice number matching (issue #10) | Invoice IDs pair on their numeric key: a leading 2-letter prefix (any case) and leading zeros are ignored, so "0473528", "473528" and "mn0473528" pair with SCC "MN0473528" (food invoices, credits, rows, corrections). A different prefix still pairs and is flagged "Prefix differs: MX vs MN" (an issue). An entry without letters shows a neutral "PULSE 4.0" chip (not an issue). Two SCC records with the same key are not auto-paired: "Ambiguous invoice number" lists both. The worksheet cell shows what was entered; the right cell shows the full SCC id. | Must |
| P-4 | Store-by-store progress | Prev/Next (sticky bottom bar on mobile), store switcher with status and flag count, `[` and `]` shortcuts. Per result Reviewed/Resolved and a note; per store Done. Autosaved through `lib/storage` on every change and restored on switch, reload and reopen. | Must |
| P-5 | Export and sessions | CSV of Flag and Needs review rows (all stores, or the open store only), print view, JSON export/import (validated, versioned), save/load/delete sessions, Delete all local data. | Must |

Checks (`lib/checks`): food invoices, credits, transfers, beverage weeks, Food Bought (Cash). $0.01 tolerance. Reason codes are listed in docs/DECISIONS.md (ADR-0005).

## Design direction
Bold, high contrast, thick black borders, 44px touch targets, status never by color alone, WCAG 2.2 AA, mobile first.

## Data
Parsed, normalized data only; original files are not stored. Stored in IndexedDB (localStorage fallback) through `lib/storage`, in this browser only. Real exports are confidential: the repo, tests and screenshots use synthetic data only (stores 1001-1003). `.gitignore` blocks `*.xlsx` and `*.pdf` outside `tests/fixtures/`, plus `/samples/` and `/private/`.

## Integrations
Optional Google Drive SCC source (ADR-0006): Google Identity Services token client, scope `drive.readonly`, one bundle file read from a Drive folder, token in memory only. CSP allows only `accounts.google.com` (GIS script, frame, token calls) and `www.googleapis.com` in addition to `self`. No analytics, CDN fonts or other scripts; the pdfjs worker is bundled. Env vars: `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_SCC_FOLDER_ID` (see `.env.example`).

SCC data enters only through the `SourceProvider` interface (`lib/sources`), chosen in `lib/sources/config.ts`. Two sources: `ManualUploadSourceProvider` (always available) and `DriveSourceProvider` (the newest `scc-*.json` bundle from a private Drive folder after Google sign-in; hidden when no client ID is configured). One source is active at a time, shown in the SCC panel, never mixed; stale data (pulled over 36 hours ago) shows a `role="status"` warning but still runs. Worksheets stay manual and never leave the browser. See ADR-0006 and `docs/SCC-BUNDLE.md`.

## Out of scope
Server storage, user accounts, writing to Drive, other Drive files, editing worksheets, real data in the repo.
