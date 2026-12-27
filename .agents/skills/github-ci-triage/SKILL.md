---
name: github-ci-triage
description: Poll GitHub Actions workflow runs for samliew/chatexchange, download failed job logs, diagnose lint, typecheck, Jest, TypeDoc, or Pages deployment failures, and verify green matrix builds. Use whenever checking Actions status after a push or debugging CI failures.
---

# GitHub CI Triage

## Preferred Flow (`gh` CLI)

1. List recent runs:
   ```bash
   gh run list -R samliew/chatexchange --limit 10 \
     --json databaseId,workflowName,headBranch,headSha,status,conclusion,createdAt
   ```
2. Watch active runs: `gh run watch <run-id> -R samliew/chatexchange --exit-status`
3. Inspect failures only: `gh run view <run-id> -R samliew/chatexchange --log-failed | tail -n 120`
4. Fix locally, run `node .agents/skills/chatexchange-dev/scripts/ship-check.mjs --full-ci`, push, and re-verify `Build` (Node 22/24) and `Push to main` (Pages).

## Python Fallback (when `gh` is unavailable)

```bash
GITHUB_TOKEN=... python3 .agents/skills/github-ci-triage/scripts/ci-status.py samliew/chatexchange <commit_sha> [--wait]
```

## Gotchas

- `main` is branch-protected (`GH006`): never `git push` from a workflow; Pages deploys via `upload-pages-artifact`/`deploy-pages`.
- Never print `GH_TOKEN` or `GITHUB_TOKEN`.
