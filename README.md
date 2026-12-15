# web-template

Starter template for Anthony Jimenez's web builds. Next.js (App Router) + TypeScript + Tailwind, deployed on Vercel.

## Start a new project from this template
1. Create the repo from the template (GitHub: "Use this template", or `gh repo create ajj-web-builds/<name> --template ajj-web-builds/web-template --private`).
2. Fill in docs/SPEC.md and docs/ACCEPTANCE.md, then open Build order issues.
3. Add the secret `CLAUDE_CODE_OAUTH_TOKEN` (org-level is easiest) and connect the repo to Vercel.

## Commands
| Command | What it does |
| --- | --- |
| `npm run dev` | local dev server |
| `npm run check` | lint, typecheck, unit tests, build |
| `npm run test:e2e` | Playwright smoke tests against the production build (run `npm run build` first) |
| `npm run lighthouse` | Lighthouse CI budgets against the production build |

First time on a machine: `npx playwright install chromium`.


## Food reconciliation app
A browser-only tool for a district manager to reconcile store Food Worksheets against SCC Delivery Hub exports.

**How to use**
1. Drop the store worksheets (.xlsx) in the **Worksheets** area, and the SCC files (My Orders, invoice PDFs, Credit list, Credit items) in the **SCC data** panel. Each file's type is detected from its contents.
2. If a Credit items file shows a "Link to credit request" dropdown, choose the credit list row it belongs to.
3. Open a store card. Flags come first. Mark results Reviewed or Resolved, add a note, and tick Done when the store is finished. Use Prev/Next, the store switcher, or `[` and `]` to move between stores.
4. Export flags as CSV, open the print view, or export the session as JSON.

**Privacy rules**
- Worksheets and manually uploaded files are parsed in your browser and are never uploaded. The Content-Security-Policy allows only this origin plus Google (`accounts.google.com`, `www.googleapis.com`) for the optional Drive source; there are no analytics, CDN scripts or CDN fonts.
- Work autosaves in this browser (IndexedDB) through `lib/storage`. Sessions hold parsed data, not the original files. "Delete all local data" clears it.
- An exported JSON session contains your real store data; keep it private.
- This repo is public. Use only synthetic data (stores 1001-1003, invoices like MN0000101) in code, tests, docs and screenshots. `.gitignore` blocks `*.xlsx` and `*.pdf` outside `tests/fixtures/`, `/samples/` and `/private/`.
- Regenerate synthetic fixtures with `npm run fixtures`.

**Google Drive SCC source (optional)**

Set these in `.env.local` (or the host's environment); placeholders are in `.env.example`. Both are public by design: there is no client secret.
- `NEXT_PUBLIC_GOOGLE_CLIENT_ID`: Google OAuth client ID (Web application). When empty, the sign-in is hidden, no Google script loads and no Google request is made; manual upload still works fully.
- `NEXT_PUBLIC_SCC_FOLDER_ID`: default Drive folder holding `scc-YYYY-MM-DD.json`. Users can override it under Settings in the Google Drive panel.

The app reads only the newest `scc-*.json` (scope `drive.readonly`, token in memory only, sign out revokes). See `docs/SCC-BUNDLE.md` and ADR-0006. The e2e suite mocks Google completely and builds a second copy of the app into `.next-google` with dummy values for these two variables.

**SCC bundle CLI**

Builds one bundle JSON from a folder of raw SCC exports (the contract with the Drive source):

```
npm run scc:bundle -- <rawDir> <out.json>
```

```
<rawDir>/manifest.json        { "pulledAt": ISO, "periodStart": "YYYY-MM-DD", "periodEnd": "YYYY-MM-DD", "stores": ["1001"] }  (stores optional)
<rawDir>/<anything>.xlsx      My Orders export and Credit Request list (type detected from content)
<rawDir>/invoices/*.pdf       invoice PDFs
<rawDir>/credit-items/*.xlsx  one Credit Request Items export per credit request
```

It reuses the app's parsers, validates the bundle, writes compact JSON, and prints counts and file names only. Exit code is non-zero with a plain-English message on any problem. Raw folders and `scc-*.json` files are real data and are git-ignored. Full schema: [docs/SCC-BUNDLE.md](docs/SCC-BUNDLE.md).

## How work flows
Nori (PM/QA) writes the spec and opens a Build order issue. Claude Code (@claude) or Codex builds it in a pull request. CI must pass, Nori reviews against docs/ACCEPTANCE.md, Anthony approves go-live. See AGENTS.md, docs/RUNBOOK.md and CHANGELOG.md.

## CI checks (required on main)
quality (lint, typecheck, unit tests, build), e2e (Playwright), lighthouse (performance, accessibility and best-practices of 90 or more), audit (npm audit, high), secrets (gitleaks). CodeQL runs on public repos.
