# Builder rules (Claude Code, Codex, and any other agent)

This file is the single source of rules. CLAUDE.md points here. Anthony Jimenez owns the product; Nori writes specs as GitHub issues and reviews your pull requests.

## Scope
1. Build only what the linked issue and docs/SPEC.md and docs/ACCEPTANCE.md say. If something is unclear or missing, comment on the issue and ask. Do not guess or add extras.
2. Keep pull requests small (aim for under 300 changed lines) and tie each to exactly one issue ("Closes #N").
3. Never push to main. Work on a branch and open a pull request. Never merge your own PR.
4. Never edit .github/workflows or branch protection or repo settings unless the issue explicitly asks.

## Quality
5. Add a test for every acceptance item, and name it with the item ID (for example "AC-4: ..."). Unit tests use Vitest (tests/unit), end-to-end tests use Playwright (tests/e2e).
6. Before opening or updating a PR, run `npm run check` (lint, typecheck, unit tests, build) and `npm run test:e2e`. All must pass.
7. Accessibility: meet WCAG 2.2 AA. Use semantic HTML, one h1 per page, labels on inputs, visible focus, sufficient contrast, alt text, keyboard access.
8. Mobile-first: design for a 360px wide screen first, then scale up. No horizontal scroll.
9. Performance and accessibility budgets: Lighthouse performance, accessibility and best-practices must stay at 90 or above (see lighthouserc.json).

## Security
10. No secrets in code, tests, issues or PRs. Read config from environment variables and add every new variable name (placeholder only) to .env.example. Never commit .env files.
11. Validate and sanitize all input on the server. Never trust client data. Do not log personal data.
12. No new dependencies without a reason written in docs/DECISIONS.md. Prefer the platform and existing packages.

## Docs
13. In the same PR, update docs/SPEC.md or docs/ACCEPTANCE.md if behavior changed, docs/DECISIONS.md for any notable decision, docs/RUNBOOK.md for new env vars or operations, and add an entry to CHANGELOG.md.
14. Fill in the pull request template honestly, and attach preview screenshots (mobile and desktop).

## Stack
Next.js (App Router) + TypeScript (strict) + Tailwind CSS, npm, deployed on Vercel. Node 22 in CI. Routes live in app/. Health check: /api/health.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
