# ChatExchange Agent Guide

**`chatexchange`** — Node.js >=22 dual CJS/ESM TypeScript wrapper for Stack Exchange Chat (`stackexchange.com`, `meta.stackexchange.com`, `stackoverflow.com`) using native `fetch`, `tough-cookie`, `cheerio`, and `ws`.

## Commands

- Pre-ship check (invariants, lint, typecheck, build, docs, pack; add `--full-ci` or `--test <path>`): `node .agents/skills/chatexchange-dev/scripts/ship-check.mjs`
- Symbol/line locator (use before reading files >400 lines like `src/Browser.ts`, `src/Client.ts`): `node scripts/find-symbol.mjs <file> [query]`
- Targeted tests: `npm run test:unit`, `npm run test:integration`, `npm run test:e2e` (live `.env` creds)

## On-Demand Context Index

Load only what matches your task — do **not** read all of `spec/` upfront:

| When touching... | Read / Use |
| --- | --- |
| Large files (`src/Browser.ts`, `src/Client.ts`) | `node scripts/find-symbol.mjs <file> [query]` first |
| Architecture, HTTP/redirect/409 flow, WebSocket lifecycle, repo map | `spec/architecture.md` |
| Coding standards, security & testing guardrails | `spec/rules.md` |
| Supported hosts & API contracts | `spec/requirements.md` |
| Active roadmap | `spec/task.md` |
| Recent session history | `spec/context.md` (keep `<12 KB`) |
| Developing, testing, or shipping changes | `.agents/skills/chatexchange-dev/SKILL.md` |
| CI debugging / polling GitHub Actions | `.agents/skills/github-ci-triage/SKILL.md` |
| Version bumps, npm publish, GitHub Releases | `.agents/skills/release-and-npm/SKILL.md` |

## Non-Negotiable Rules (Not Fully Caught by CI)

*(Doc caps, `LoginError` secret redaction, `redirect: "manual"`, `no-console`, export/version parity, and no-`setTimeout` unit tests are enforced by `npm run check:invariants` + `eslint`.)*

- **Scope & native-first**: Edit only files in this repo. Justify any new runtime dependency before installing.
- **No silent bypasses**: Never disable lint rules, TS strictness, invariants, or coverage gates. Stop after 5 consecutive failures, log diagnostics in `spec/context.md`, and yield.
- **`ws` `CONNECTING` crash safety**: Attach a no-op `"error"` listener before `ws.terminate()`/`ws.close()` during timeout or teardown (`abortHandshake()` emits `"error"` on `process.nextTick`).
- **Node 22 timer `.unref()`**: Never `.unref()` short-lived, `finally`-cleared timers backing an awaited `Promise`; reserve `.unref()` for background timers (heartbeat, backoff, block expiry).
- **Test & CI discipline**: Keep headroom above Jest coverage gates (`85%` branches / `90%` lines, functions, statements) for Node 22/24 V8 jitter. Sub-agents must never commit. Run `ship-check.mjs --full-ci` before pushing, then verify `Build` and `Push to main` pass.
