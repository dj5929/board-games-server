---
name: consolidate-command
description: Workflow for Consolidating Changes. Use this skill when requested to run the consolidate command.
---
# Rule: Consolidate Command

When the user asks to "Consolidate" or consolidate changes:

1. **Review Changes:** Inspect completed tasks, features, bug fixes, and test/coverage updates from the current session (`git status`, `git diff`).
2. **Sync Docs:** Record newly implemented architecture/features in `docs/ARCHITECTURE.md` (and bug/hardening fixes in `FIXES.md`, test/coverage updates in `docs/TESTING.md` and `COVERAGE.md`), remove any completed items from `PROJECT_TRACKER.md` (keeping only incomplete/planned/deferred work), and sync `README.md` and `AGENTS.md`.
3. **Consistency Check:** Only document work as completed once verified by passing tests, typecheck, lint, and builds. Keep the incomplete/deferred backlog in `PROJECT_TRACKER.md` accurate.
4. **Commit & Push:** Stage changes, verify `git diff --cached --stat`, write a concise conventional commit (`feat:` / `fix:` / `test:` / `docs:` / `chore:`), and `git commit` + `git push origin main` (triggers `ci.yml` and `deploy.yml`).
