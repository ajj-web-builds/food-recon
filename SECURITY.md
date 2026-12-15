# Security policy

## Reporting a vulnerability

Do not open a public issue. Use GitHub's private vulnerability reporting (Security tab, "Report a vulnerability") or email the repository owner, Anthony Jimenez, directly.

Include what you found, steps to reproduce, and the affected URL or file. Expect an acknowledgement within 3 business days.

## Standards for this codebase

- No secrets, tokens or keys in code, commits, issues or PRs. Use environment variables and list names (never values) in .env.example.
- CI runs a secret scan, a dependency audit (high severity or above fails the build) and, where available, CodeQL.
- Dependabot opens weekly update PRs for npm and GitHub Actions.
- Every change reaches main through a reviewed pull request.
- Validate all user input on the server. Do not trust client data.
