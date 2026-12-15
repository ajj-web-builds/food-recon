# Decision log

ADR style. Add newest at the top. Every new dependency needs an entry.

## ADR-0004: Browser-only now, storage interface for future online upgrade
- **Date:** 2026-12-15
- **Status:** Accepted
- **Context:** Worksheets and SCC exports are confidential business data, and the repo is public. The DM needs results without any server holding the files.
- **Decision:** All parsing (exceljs, pdfjs-dist) and checks run in the browser; files never leave the device and nothing is sent over the network. Parsers and checks are pure modules (`lib/parse`, `lib/checks`) that take parsed data only. All saving and loading goes through one async, Promise-based module, `lib/storage` (`saveSession`, `loadSession`, `listSessions`, `deleteSession`), with IndexedDB by default and a localStorage fallback; a unit test fails if any other file touches IndexedDB or localStorage. Sessions hold parsed data, not raw files. SCC files enter only through the `SourceProvider` interface (`lib/sources`), chosen in `lib/sources/config.ts`; the first implementation is `ManualUploadSourceProvider`.
- **Update (ADR-0006):** the Google Drive source is now built. SCC data may come from the user's own Drive folder (read-only); worksheets never leave the browser. Earlier text below is kept for history.
- **Future (history):** SCC data will later come from an auto-fetched source behind `SourceProvider` (planned: private Google Drive folder via Google sign-in, with auth); not built now; worksheets remain manual. A remote provider means data leaves the browser, so it needs its own explicit privacy decision/ADR first. The online version with logins swaps the `lib/storage` backend and adds a remote `SourceProvider`; parsers and checks are unchanged.
- **Dependencies added (AGENTS.md rule 12):** `exceljs` (maintained, passes `npm audit`; reads .xlsx in the browser), `pdfjs-dist` (PDF text extraction, worker bundled and served from our origin), dev only: `pdf-lib` (build synthetic PDF fixtures), `tsx` (run the fixture script), `fake-indexeddb` (test IndexedDB storage in Node).
- **Overrides:** `package.json` overrides `unzipper` (^0.12.5, Zip Slip, high) and `uuid` (^14.0.3) because exceljs 4.4.0 pulls vulnerable versions; exceljs only uses jszip for reading in the browser. Remaining moderate `glob`/`archiver` advisories (exceljs write-path dependencies) are below the CI gate (`--audit-level=high`); revisit when exceljs releases a fix.
- **Rejected:** npm `xlsx` 0.18.x. It has known vulnerabilities (prototype pollution and ReDoS) and no fixed release on npm, so it would fail `npm audit` in CI.
- **Consequences:** No server-side processing; heavy libraries are dynamically imported only when files are dropped.
- **Phase 4 additions:** CSP and security headers live in `next.config.ts` (`connect-src 'self'`, `worker-src 'self' blob:`). Dev dependency `axe-core` (declared explicitly, it was already in the lockfile through Lighthouse) runs accessibility checks in Playwright; it is used directly instead of `@axe-core/playwright` to avoid a second package I cannot lock without running npm.

## ADR-0003: Give the Claude workflow write permissions
- **Date:** 2026-12-14
- **Status:** Accepted
- **Context:** In the first todo-pilot run, @claude built the change but its push failed with 403 because the workflow token was read-only.
- **Decision:** The Claude job gets contents, pull-requests and issues write so the builder can push branches and open PRs. It still runs only for OWNER, MEMBER or COLLABORATOR mentions, and merging stays human-only (Nori reviews, Anthony approves go-live).
- **Consequences:** Builders can push branches but are still barred from pushing to or merging main by AGENTS.md and process.

## ADR-0002: Run the gitleaks binary instead of the gitleaks action
- **Date:** 2026-12-14
- **Status:** Accepted
- **Context:** gitleaks/gitleaks-action requires a paid license on organization repos.
- **Decision:** CI downloads the pinned open-source gitleaks binary and scans full history.
- **Consequences:** Update the pinned version in .github/workflows/ci.yml when Dependabot-style bumps are needed.

## ADR-0001: Starter stack
- **Date:** 2026-12-14
- **Status:** Accepted
- **Context:** Needs one stack that Claude Code, Codex and Vercel all handle well.
- **Decision:** Next.js App Router, TypeScript strict, Tailwind, npm, Vitest, Playwright, Lighthouse CI.
- **Consequences:** Add new dependencies only with a recorded reason.

## ADR-0005: Checks engine result keys and transfer ownership
- **Date:** 2026-12-15
- **Status:** Accepted
- **Context:** Checks must be pure and deterministic so the UI can attach review progress to results, and a transfer involves two stores but must be reported once.
- **Decision:** `runChecks(data, options)` returns one flat list with stable keys (store, period, check type, code, invoice, date). A transfer pair is reported under the lower-numbered store. Bad store values (for example 1002.1) and self-transfers get their own flags; pairing still uses the integer part. Items-file to credit-list links can be overridden through `options.creditLinks`.
- **Consequences:** No new dependencies. Phase 3 UI reads results only.

### Template for new entries
## ADR-NNNN: Title
- **Date:**
- **Status:** Proposed | Accepted | Superseded by ADR-NNNN
- **Context:**
- **Decision:**
- **Consequences:**

## ADR-0006: Google sign-in and Drive SCC source
- **Status:** Accepted (issue #6, PR #5).
- **Decision:** SCC data can come from one JSON bundle (`scc-YYYY-MM-DD.json`) in a private Google Drive folder, behind the `SourceProvider` interface. The user signs in with the Google Identity Services **token client** (`google.accounts.oauth2.initTokenClient`) in the browser. No backend, no client secret, no refresh token, no API key. Manual upload stays as the fallback and is never mixed with the bundle: one SCC source is active at a time and the panel says which.
- **Scope:** exactly `https://www.googleapis.com/auth/drive.readonly`. The app only issues GET requests, only reads the newest `scc-*.json` in the folder, and sends the token only in the `Authorization` header to `https://www.googleapis.com/`.
- **Tokens:** held in memory only (never in localStorage, sessionStorage, IndexedDB, cookies, URLs, logs or exports). Expiry is tracked ("Sign in again"). Sign out revokes the token and clears the loaded bundle.
- **Bundle format and versioning:** `SccBundle` in `lib/scc/bundle.ts`, documented in `docs/SCC-BUNDLE.md`. `version: 1` is a literal. Additive optional changes keep version 1; breaking changes bump it and the app rejects unknown versions with a clear message. A bundle that fails strict validation is never partly loaded and the previous data stays. Limit 25 MB.
- **CSP additions (each is the minimum):**
  - `script-src https://accounts.google.com/gsi/client`: the GIS script, loaded only when the user clicks Sign in.
  - `connect-src https://accounts.google.com https://www.googleapis.com`: GIS token requests and the Drive list and download calls.
  - `frame-src https://accounts.google.com/gsi/`: the GIS sign-in frame.
  - `style-src` is unchanged: the token client popup needs no Google stylesheet in our page.
  - `default-src 'self'`, `frame-ancestors 'none'` and the rest are unchanged, with no wildcards.
- **Deploy-time origins and settings:** the OAuth client (type Web application) must list the production and preview origins as authorized JavaScript origins. `NEXT_PUBLIC_GOOGLE_CLIENT_ID` and `NEXT_PUBLIC_SCC_FOLDER_ID` are set in the host's environment. Without a client ID the sign-in is hidden and no Google script or request is made.
- **Privacy:** supersedes the "needs its own ADR first" note in ADR-0004. SCC data comes from the user's own Drive folder and is only read. Worksheets never leave the browser. Nothing is written to Drive and no loaded data is sent anywhere.
- **Why this way:** it needs no server, so there is nothing to host, secure or pay for, and no long-lived credential exists to leak.

## ADR-0007: Pairing model for the two-pane store view
- **Date:** 2026-12-15
- **Status:** Accepted (issue #7, PR #5).
- **Context:** Beta feedback asks for the store's worksheet on the left and everything related on the right (SCC invoices, credits, other stores' worksheets), with a clear "not found in ..." tag when a counterpart is missing.
- **Decision:** `lib/pairing.ts` (`buildPairing(data, results, store, period?)`) is a pure layer on top of the checks engine. The engine (ADR-0005) stays the source of truth: every item's status is derived from the engine's results for that line, so matched vs not matched can never disagree. The layer adds the counterpart (source, id, date, amount), a "missing from" label, the signed difference for amount mismatches, and the existing result keys, so review notes, Reviewed/Resolved and old saved sessions keep working. No matching rules are changed; the engine only exports its existing `sccInvoices` helper.
- **Statuses:** `matched`, `mismatch` (date, amount, duplicate, sign or credit amount differs), `not-found` (left line, counterpart missing), `not-on-worksheet` (right item the worksheet does not list), `checked-inside-worksheet` (beverage, cash), `no-data` (the source is not loaded, so never a false "not found"), plus `needs-review` for the engine's Needs review results, which are neither matched nor missing.
- **Transfers on both stores:** the engine reports a pair once, under the lower store. The pairing layer attaches each worksheet transfer line to its result (by the Sell/Buy, store, date and amount text the engine writes in `details`; unpaired lines by store, date and amount) and shows the pair on both stores. Both views carry the same result key. An unpaired transfer shows "Not on Store N's worksheet" on the store that has the line and "Not on this store's worksheet (other store lists it)" on the other store.
- **Counts:** `summary` counts matched, mismatch and not-found on left items (a pair counts once) and not-on-worksheet on right items. `summary.flags` counts only engine Flag results that belong to the store, so it equals the engine's flag count for that store; a pair filed under the lower store is shown on both stores but counted once.
- **Folded lines:** a duplicated invoice is one left item with its line count, because the engine judges the combined total.
- **Phase 2 and 3 notes:** the chosen tab (Side by side or By check) is kept in `ReconApp` state, not in module state or browser storage, so it survives Prev/Next but resets on reload. Beverage lines are labelled with their week range (read from the engine's reason text) and show an amount only when the engine has one. The summary bar also shows the `needsReview` count, and "Issues only" lists every line that is not matched or checked inside the worksheet. The model itself did not change.
- **Consequences:** No new dependencies. The "By check" view stays as a tab.
