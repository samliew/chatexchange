---
name: release-and-npm
description: Bump versions, verify package tarball and exports, and prepare or publish releases of chatexchange to npm and GitHub Releases. Use when bumping chatexchange version, writing release notes, or tagging vX.Y.Z.
---

# Release and npm Publish

## Steps

1. **Two-step gate:** Never bump/tag in the same commit as code changes. Confirm `Build` and `Push to main` are green on `main` first.
2. **Verify remote state:** `gh release list -R samliew/chatexchange --limit 5` and `npm view chatexchange version`.
3. **Bump versions in lockstep:** Update `package.json`, then run `npm install --package-lock-only` (verified by `check:invariants`).
4. **Update `spec/context.md`** (and `readme.md` for breaking changes).
5. **Run pre-release gate:** `node .agents/skills/chatexchange-dev/scripts/ship-check.mjs --full-ci` (confirm tarball contains only `dist/*`, `LICENSE`, `package.json`, `readme.md`). Run `npm run test:e2e` if `.env` credentials are present.
6. **Commit, push, tag, release:** Push bump commit to `main` -> wait for green CI -> push tag `vX.Y.Z` (triggers `.github/workflows/publish.yml`) -> `gh release create vX.Y.Z --title "vX.Y.Z" --notes "..."`.

## Rollback (Premature Tag)

If `Publish` fails before `npm publish`: delete remote tag (`git push --delete origin vX.Y.Z`) and GitHub Release, fix `main`, wait for green CI, and re-tag.
