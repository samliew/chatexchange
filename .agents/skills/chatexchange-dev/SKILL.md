---
name: chatexchange-dev
description: Develop, test, document, and ship changes to Sam's chatexchange repository. Use when adding features, fixing bugs, hardening HTTP/WebSocket/scraping logic, restructuring tests, or preparing commits and pushes to samliew/chatexchange.
---

# ChatExchange Dev

## Steps

1. **Locate symbols first on large files.** Run `node scripts/find-symbol.mjs src/Browser.ts <query>` (or `src/Client.ts`) instead of reading whole files. Check `src/types.ts` and `src/index.ts` contracts before editing.
2. **Follow `spec/rules.md` invariants.** Any new public symbol referenced by exported APIs must be re-exported from `src/index.ts` (TypeDoc runs with `treatWarningsAsErrors: true`).
3. **Write offline, deterministic tests.** Use `createMockFetch()`, `FakeWebSocket` / `createWsMockModule()`, and `createDeferred()` or Jest fake timers.
4. **Run the one-shot pre-ship check:**
   ```bash
   node .agents/skills/chatexchange-dev/scripts/ship-check.mjs --full-ci
   ```
   (Runs `check:invariants`, `lint`, `typecheck`, `build`, `docs`, `pack:dry-run`, and `test:ci`.)
5. **Update `spec/context.md`** (and `spec/architecture.md` only for structural changes).
6. **Commit, push, and verify CI** (`Build` Node 22/24 and `Push to main` Pages).

## Gotchas

- **`jest.mock("ws")` hoisting:** Put `jest.mock("ws", () => jest.requireActual(".../helpers/mockWebSocket").createWsMockModule())` at top of file and read `(WebSocket as unknown as MockedWsModule).__controller`.
- **Flush `process.nextTick` after `ws` timeout/teardown tests:** `FakeWebSocket` emits `nextTick` `"error"` on `CONNECTING` close/terminate just like real `ws`.
- **`docs/` is gitignored:** Never force-add `./docs` (deployed by `.github/workflows/master-push.yml`).
