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

## How work flows
Nori (PM/QA) writes the spec and opens a Build order issue. Claude Code (@claude) or Codex builds it in a pull request. CI must pass, Nori reviews against docs/ACCEPTANCE.md, Anthony approves go-live. See AGENTS.md, docs/RUNBOOK.md and CHANGELOG.md.

## CI checks (required on main)
quality (lint, typecheck, unit tests, build), e2e (Playwright), lighthouse (performance, accessibility and best-practices of 90 or more), audit (npm audit, high), secrets (gitleaks). CodeQL runs on public repos.
