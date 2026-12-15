# Acceptance criteria

Every item is testable, has an ID, and links to the test that proves it. A PR is not done until its items have passing tests. Tests include the ID in their name.

| ID | Criterion (given / when / then) | Spec ref | Test |
| --- | --- | --- | --- |
| AC-1 | The home page loads and shows an h1 heading. | P-1 | tests/e2e/smoke.spec.ts |
| AC-2 | GET /api/health returns 200 with status "ok". | n/a | tests/unit/health.test.ts, tests/e2e/smoke.spec.ts |
| AC-3 | The home page has no horizontal scroll on mobile and desktop. | P-1 | tests/e2e/smoke.spec.ts |
| AC-4 | (add new items here) | | |

## Always-on quality gates (enforced by CI)
- Lint, typecheck, unit tests and build pass.
- Lighthouse performance, accessibility and best-practices are 90 or more.
- No high or critical npm audit findings. No secrets in the repo.
