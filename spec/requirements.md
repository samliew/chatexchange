# Product Requirements

## 1. Scope
`chatexchange` is a Node.js (>=22) TypeScript library providing an idiomatic, event-driven API for Stack Exchange Chat servers:
- `stackexchange.com` (chat host `chat.stackexchange.com`, login host `meta.stackexchange.com`)
- `meta.stackexchange.com` (chat host `chat.meta.stackexchange.com`)
- `stackoverflow.com` (chat host `chat.stackoverflow.com`)

## 2. Core Functional Requirements
- **Authentication**:
  - Email + password login (`Client.login`) returning a reusable serialized `CookieJar` string.
  - Cookie jar login (`Client.loginCookie`) accepting serialized string or object, verifying both `acct` cookie presence and an authenticated chat session (`chats/join/favorite`) atomically.
  - Session logout (`Client.logout`) clearing session cookies, cached credentials, room sockets, and caches on success.
- **Rooms & Membership**:
  - Create (`Client.createRoom`) and update (`Client.updateRoom`, `Room.update`) rooms with explicit metadata validation.
  - Join (`joinRoom`/`Room.join`), leave (`leaveRoom`/`Room.leave`), and leave all (`leaveAll`).
  - List current room users (`listUsers`/`Room.listUsers`) supporting negative system user IDs (`-1`, `-2`) and accurate moderator detection.
- **Messaging & Transcripts**:
  - Send messages (`Client.send`, `Room.sendMessage`) enforcing Stack Exchange rules: non-empty/non-whitespace string, `<=500` chars on single-line messages, multi-line messages allowed to exceed 500 chars.
  - Broadcast (`Client.broadcast`) to explicitly joined rooms with burst/throttle spacing and per-room status reporting.
  - Reply (`Message.reply`), delete (`Client.delete`, `Room.delete`), and inspect parent messages (`Message.parent()`, returning `undefined` on non-replies).
  - Expose raw server HTML on `Message.content` (consistent across WebSocket events and transcript scrapes) and decoded plain text on `Message.plainContent`.
- **Real-Time Events (`Room` / `WebsocketEvent`)**:
  - Idempotent `Room.watch()` emitting `WebsocketEvent` instances on `"message"`, `"error"` (when listeners exist), and `"close"` on intentional leave.
  - Support per-room user blocking (`block`/`unblock`/`isBlocked`/`clearBlocks` with timed expiry safe beyond 32-bit `setTimeout` limits) and event filtering (`ignore`/`unignore`/`isIgnored`/`only`).
  - Automatic WebSocket ping/pong heartbeat and exponential backoff reconnection with jitter until `leave()`.
- **Profiles & Caching**:
  - Lazy, concurrency-deduplicated profile (`User`) and transcript (`Message`) scraping.
  - Bounded LRU user cache (`maxCachedUsers`, default `1000`, configurable up to `Infinity`).

## 3. Non-Functional Requirements
- Dual CJS + ESM distribution with full TypeScript declarations (`exports` map).
- Configurable timeouts, heartbeat, backoff, throttle retries, User-Agent, and custom `fetch` via `ClientOptions` (validated on construction).
- Offline, deterministic Jest test suite with zero open handles and coverage thresholds (`>=85%` branches, `>=90%` statements/lines/functions), plus an isolated opt-in live E2E suite (`npm run test:e2e`).
