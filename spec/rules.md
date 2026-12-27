# Coding Standards & Security Guardrails

Automated checks (`npm run check:invariants`, `npm run lint`, `npm run typecheck`, `npm run test:ci`, `npm run build`, `npm run docs`, `npm pack --dry-run`) deterministically enforce: doc size caps, `LoginError` secret redaction, `redirect: "manual"`, `no-console` in `src/`, no catch-all index signatures, no legacy HTTP imports, no wall-clock `setTimeout` in unit/integration tests, public export parity in `src/index.ts`, and `package.json`/`package-lock.json` version parity.

## 1. Architecture & API Hygiene
- Target **Node.js >=22** with strict TypeScript 5 (`strict: true`, `isolatedModules: true`), built as dual CJS + ESM via `tsup`.
- Prefer native Node.js APIs (`fetch`, `URL`, `URLSearchParams`, `AbortSignal.timeout`) over adding runtime dependencies.
- Document exported classes, methods, and options with JSDoc; keep `npm run docs` (`treatWarningsAsErrors: true`) warning-free.
- Never swallow errors silently; let callers handle failures explicitly.

## 2. Security & Reliability Guardrails
- **Allowlisted Redirects**: Only enable `followRedirects: true` where required (auth / `chats/join/favorite`), cap hops (`MAX_REDIRECT_HOPS`), convert 301/302/303 POST redirects to `GET` without body, and refuse hosts outside `isTrustedRedirectHost()`.
- **Integer ID Validation**: Validate room/message IDs with `assertPositiveInt()` and user IDs with `assertInt()` (allows `-1`/`-2`) before URL interpolation.
- **Explicit Form Payloads & Prototype Safety**: Pick POST form fields explicitly (never spread `{ ...config }`). Use `Map` or `Object.create(null)` for dynamic string lookups.
- **WebSocket Lifecycle**: Attach a no-op `"error"` listener before `ws.terminate()`/`ws.close()`, close zombie sockets if `watched.leaving` became `true` during `await watchRoom()`, tear down prior sockets before attaching a new one, and call `clearBlocks()` on leave/logout.
- **Atomic Auth & Option Validation**: Validate `ClientOptions` in `resolveClientOptions()`. Verify `loginCookie()` on a candidate `CookieJar` before committing state. Disconnect rooms in `Client.logout()` only after `Browser.logout()` succeeds.

## 3. Testing Conventions
- Keep unit/integration tests 100% offline using `createMockFetch()` (throws on unmocked URLs), `FakeWebSocket` / `createWsMockModule()` (mirrors `ws` `nextTick` `"error"`), and `createDeferred()` / Jest fake timers.
- Keep tests single-responsibility; add edge cases to the matching feature suite (`tests/unit/browser/{auth,http,rooms,scraping}.test.ts`, `client.test.ts`, etc.).
