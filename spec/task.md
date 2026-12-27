# Task Tracking & Active Roadmap

## Completed Milestones
- [x] **v1.0.0 Modernization & Remediation (`0f16344`)**: Upgraded to Node >=22, TypeScript 5, Jest 29, ESLint v9, `cheerio` 1.0, `tough-cookie` 5, `ws` 8.18+, `tsup` dual CJS/ESM build; replaced `got` v11 with native `fetch` + `tough-cookie`; fixed HTTP/auth/logout/updateRoom/WebSocket/scraping/domain bugs; overhauled test suite to 100% TypeScript.
- [x] **Round 2 Hardening & Test Split (`1b559ef`)**: Fixed `ws` `CONNECTING` unhandled `"error"` crash paths, zombie reconnect race, allowlisted multi-hop SE redirects, strict ID/option validation, block-timer cleanup on `leave()`, and split monolithic `browser.test.ts` into `tests/unit/browser/{auth,http,rooms,scraping}.test.ts` (167/167 tests, 98.39% stmts / 87.09% branches).
- [x] **CI & Docs Pipeline Fixes (`6dc3325`, `41de579`, `48b93a9`)**: Migrated GitHub Pages deployment to Actions (`upload-pages-artifact@v5` + `deploy-pages@v5`), bumped Node >=22 (CI matrix 22/24) and Actions to `v7`/`v5`, removed stale committed `docs/` & leftover `CNAME`, and added `npm run docs` + `npm pack --dry-run` to `Build` CI.

## Active / Queued Work
- [ ] **Live E2E Verification**: Run `npm run test:e2e` with live Stack Exchange credentials in `.env` before cutting the `v1.0.0` release tag.
- [ ] **npm Trusted Publishing (OIDC) & Release Notes**: Migrate `.github/workflows/publish.yml` to npm OIDC Trusted Publishing (`--provenance`, `id-token: write`), add `CHANGELOG.md` documenting v1.0.0 breaking changes, and cut GitHub Release `v1.0.0`.
- [ ] **Automated Dependency Updates**: Add `.github/dependabot.yml` with grouped weekly updates for `npm` and `github-actions`; track upstream `cheerio` parser dependency updates (`domutils`/`parse5`/`css-what`) and optional `eslint` v10 / `tough-cookie` v6 upgrades.
