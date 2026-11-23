# Ciel Repository Workflow Rules

## Always Push Verified Updates to GitHub

After implementing and verifying any user-approved update to Ciel (`multi-agent-office`), automatically commit and push the update to the GitHub repository (`https://github.com/devp4nda/ciel`, branch `main`) as the final step of the task:

1. **Verify before committing:** Ensure relevant builds (`npm run build`), strict typechecks (`npm run typecheck`), and tests (`npm test`) pass before staging changes.
2. **Keep commits clean:** Audit `git status --short` before committing. Never stage or push ignored/generated artifacts (`node_modules/`, `dist/`, `release/`, `.data/`, `*.db*`, `*.exe`, `.env*`).
3. **Commit and push to `origin/main`:** Create a clear, descriptive commit and run `git push origin main` (never force-push `main`). On Windows, if GitHub CLI is needed and not on `PATH`, invoke `C:\Program Files\GitHub CLI\gh.exe`.
4. **GitHub Releases:** Only create or update a GitHub Release tag (attaching `desktop/release/*.exe` installers) when the user explicitly requests a release or version bump.
5. **Respect explicit opt-outs:** If the user explicitly asks to keep changes local for code review before pushing, defer the push until they confirm.
