# Mandatory rules for Codex tasks

1. Work only on the assigned step and its acceptance criteria.
2. Inspect relevant code, documentation, and repository instructions before editing.
3. Prefer reuse of existing components and open-source technology to rewriting; inspect licenses and preserve required notices.
4. Do not implement future roadmap items unless explicitly assigned.
5. Do not introduce paid API dependencies. Core editing must work locally without AI.
6. Avoid unnecessary abstractions, frameworks, services, and dependencies.
7. Run focused tests for affected code. For documentation-only work, validate files, links, contracts, and consistency; do not bootstrap an app or test framework.
8. Fix only failures caused by the current step. Report unrelated failures without expanding scope.
9. Commit and push changes on the assigned branch. If access prevents this, preserve the work and report the exact blocker; never claim a push succeeded without verification. Open a PR when requested; do not merge without authorization.
10. Return a short structured report covering branch/commit/PR, changes, verification, and blockers; honor the task's requested format.

## ELMA constraints

- Follow accepted decisions in `docs/DECISIONS.md`; update the affected decision before changing direction.
- Preserve original media and other local projects. Do not copy whole upstream editors into this repository.
- Keep timeline mutations behind validated, revision-checked, undoable EditingCommands. AI proposes commands through the same interface as the UI.
- Keep credentials, personal absolute media paths, source footage, model weights, caches, and generated renders out of Git.
- Distinguish source-inspected functionality, upstream claims, plans, and locally tested results. Never invent test, environment, or licensing evidence.
- Keep authentication, cloud deployment, billing, teams, and distributed infrastructure out of the initial application.
