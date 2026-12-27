# Architecture & Technical Specification

## 1. Technology Stack
- **Runtime**: Node.js >=22 (dual CJS + ESM output built with `tsup`).
- **Language**: TypeScript 5 (`strict: true`, `target: "ES2022"`).
- **Native Node.js APIs**: `fetch`, `Headers`, `Response`, `URL`, `URLSearchParams`, `AbortSignal.timeout`, `events` (`EventEmitter`).
- **Runtime Dependencies**:
  - `cheerio` (`^1.0.0`): HTML parsing for login/favorite/profile/transcript/room-info scraping and `decodeHtmlToText`.
  - `tough-cookie` (`^5.0.0`): RFC 6265 cookie jar management and serialization (`login` / `loginCookie`).
  - `ws` (`^8.18.0`): Stack Exchange Chat WebSocket transport.
  - `email-validator` (`^2.0.4`): Email format validation on `Client.login`.
- **Dev Tooling**: `tsup`, `typescript`, `jest` + `ts-jest`, `eslint` v9 + `typescript-eslint`, `typedoc`, `dotenv`.

## 2. Module Boundaries

| Module | Path | Responsibility |
| --- | --- | --- |
| Public Entrypoint | `src/index.ts` | Re-exports default `Client` plus all public classes, enums, helpers, exceptions, and TypeScript types |
| Client Orchestrator | `src/Client.ts` | Host validation, room registry, joined-room tracking, LRU user cache (`maxCachedUsers`), `broadcast()` throttling, WebSocket `watch()` lifecycle (heartbeat, backoff, filtering, error forwarding) |
| HTTP / Scraping / WS Transport | `src/Browser.ts` | Native `fetch` + `tough-cookie` request engine, allowlisted redirect following, HTTP 409 throttle retries, auth (`login`/`loginCookie`/`logout`), room CRUD, HTML scraping, WebSocket handshake (`ws-auth` + open/timeout guard) |
| Domain Models | `src/Room.ts`, `src/Message.ts`, `src/User.ts`, `src/WebsocketEvent.ts` | `Room` (`EventEmitter`, message validation, block timers, event ignore/only filters, idempotent `watch()`), `Message` (lazy transcript scraping, raw HTML `content` + decoded `plainContent`, `reply()`, `parent()`), `User` (lazy profile scraping, partial data merge), `WebsocketEvent` (`ChatEventType`, pre-populated `Message` subclass) |
| Options & Utilities | `src/types.ts`, `src/utils.ts` | `ClientOptions` defaults & validation (`resolveClientOptions`), `lazy()`, `delay()`, `arrayToKvp()`, `parseAgoString()`, `parseThrottleDelay()`, `decodeHtmlToText()` |
| Exceptions | `src/Exceptions/*.ts` | `ChatExchangeError` base class (proper `name` & prototype chain) and subclasses: `InvalidArgumentError`, `LoginError` (secret-free), `ScrapingError`, `InternalError` |

## 3. HTTP Request Lifecycle (`Browser.#request`)
1. Resolve target URL against `client.root` and attach query params via `URLSearchParams`.
2. Attach `User-Agent` and `Cookie` header from `CookieJar` for the current hop URL; encode POST form payloads as `application/x-www-form-urlencoded`; attach `AbortSignal.timeout(requestTimeoutMs)`.
3. Execute `fetch` with `redirect: "manual"` and read `response.text()` inside a unified `try/catch` (wrapping network/stream/timeout failures in `ChatExchangeError`).
4. Persist `Set-Cookie` headers into `CookieJar`.
5. If `followRedirects: true` and status is `301`/`302`/`303`/`307`/`308` with `Location`: enforce `MAX_REDIRECT_HOPS` (5) and `isTrustedRedirectHost()` allowlist (`*.stackexchange.com`, `*.stackoverflow.com`, `*.stackauth.com`), convert 301/302/303 to `GET`, and follow next hop.
6. On HTTP `409` with a Stack Exchange throttle message (`parseThrottleDelay`) and `autoRetryOnThrottle: true`, sleep (bounded to 60s + 100ms) and retry up to `maxThrottleRetries`.
7. Throw `ChatExchangeError` on status `>= 400` unless in `mutedStatusCodes`; parse JSON safely when `type === "json"`.

## 4. WebSocket Watch Lifecycle (`Client.#connectRoomSocket` & `Room`)
- `Browser.watchRoom()` posts to `ws-auth`, appends `?l=<roomTime>`, connects with RFC 6454 `origin` (no trailing slash), and awaits `"open"` with `"error"`, `"close"`, and `wsConnectTimeoutMs` guards.
- `Client.#connectRoomSocket()` checks `if (watched.leaving)` immediately after `watchRoom()` resolves (closing zombie sockets), then attaches:
  - Safe `JSON.parse` message handler updating `Browser.updateRoomTime()` and filtering ignored event types & blocked users.
  - Optional ping/pong heartbeat (`wsHeartbeatIntervalMs` / `wsHeartbeatTimeoutMs`) calling `ws.terminate()` on missed pongs.
  - `"error"` forwarding to `room.emit("error", err)` only when listeners exist.
  - `"close"` handler: emits `"close"` if `watched.leaving`, otherwise schedules exponential backoff (`wsReconnectBaseDelayMs`..`wsReconnectMaxDelayMs` with ±20% jitter, resetting attempt count after stable connections).
- `Room.leave()` / `Client.leaveRoom()` / `Client.leaveAll()` / `Client.logout()` set `leaving = true`, disconnect sockets (with no-op `"error"` guard), and clear block timers.

## 5. Build, CI & Docs Pipeline
- **Build**: `tsup` produces `dist/index.js` (CJS), `dist/index.mjs` (ESM), `dist/index.d.ts`, `dist/index.d.mts`, and sourcemaps.
- **CI (`.github/workflows/nodejs.yml`)**: Runs on Node `22` & `24` (`lint`, `typecheck`, `test:ci`, `build`, `docs`, `npm pack --dry-run`).
- **Docs (`.github/workflows/master-push.yml`)**: Builds TypeDoc into `docs/` on `main` pushes and deploys via GitHub Pages Actions (`actions/upload-pages-artifact@v5` + `actions/deploy-pages@v5`). `docs/` is gitignored and never committed.
- **Publish (`.github/workflows/publish.yml`)**: Runs full quality gate and publishes to npm on `v*.*.*` tag pushes.
