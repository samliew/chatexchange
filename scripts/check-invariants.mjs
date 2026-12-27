/**
 * Deterministic repository invariant checker.
 * Enforces security guardrails, doc token budgets, export parity, version parity,
 * and test hygiene in CI so agents don't spend prompt tokens re-reading prose reminders.
 *
 * Usage:
 *   node scripts/check-invariants.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

function fail(rule, detail, fix) {
    failures.push(`[${rule}] ${detail}\n  Fix: ${fix}`);
}

function read(relPath) {
    return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function walkFiles(dirRel, ext) {
    const out = [];
    const rootDir = path.join(ROOT, dirRel);
    if (!fs.existsSync(rootDir)) {
        return out;
    }
    const stack = [rootDir];
    while (stack.length > 0) {
        const cur = stack.pop();
        for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
            const full = path.join(cur, entry.name);
            if (entry.isDirectory()) {
                stack.push(full);
            } else if (!ext || entry.name.endsWith(ext)) {
                out.push(path.relative(ROOT, full).replace(/\\/g, "/"));
            }
        }
    }
    return out.sort();
}

// 1. Doc token-budget caps
const DOC_CAPS = [
    { file: "AGENTS.md", maxBytes: 6 * 1024 },
    { file: "spec/context.md", maxBytes: 12 * 1024 },
    { file: "spec/architecture.md", maxBytes: 16 * 1024 },
    { file: "spec/requirements.md", maxBytes: 16 * 1024 },
    { file: "spec/rules.md", maxBytes: 12 * 1024 },
    { file: "spec/task.md", maxBytes: 12 * 1024 },
];

for (const { file, maxBytes } of DOC_CAPS) {
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full)) {
        fail("doc-missing", `${file} is missing.`, `Create ${file}.`);
        continue;
    }
    const size = fs.statSync(full).size;
    if (size > maxBytes) {
        fail(
            "doc-size-cap",
            `${file} is ${size} bytes (cap: ${maxBytes} bytes).`,
            `Trim prose, deduplicate rules enforced by CI, or archive older history to spec/archive/.`
        );
    }
}

for (const skillFile of walkFiles(".agents/skills", "SKILL.md")) {
    const size = fs.statSync(path.join(ROOT, skillFile)).size;
    if (size > 6 * 1024) {
        fail(
            "skill-size-cap",
            `${skillFile} is ${size} bytes (cap: 6144 bytes).`,
            "Move repeated procedures into scripts/ or reference spec/ instead of duplicating prose."
        );
    }
}

// 2. Zero secret leakage in LoginError
const loginErrorSrc = read("src/Exceptions/LoginError.ts");
if (/\b(password|cookie)\b\s*[?:]/.test(loginErrorSrc)) {
    fail(
        "no-loginerror-secrets",
        "src/Exceptions/LoginError.ts declares a password or cookie property.",
        "Remove secret fields from LoginErrorInfo and LoginError; keep only non-sensitive metadata (e.g. email?)."
    );
}

const srcFiles = walkFiles("src", ".ts");
for (const file of srcFiles) {
    const content = read(file);

    // 3. No redirect: "follow" in src/
    if (/redirect\s*:\s*["']follow["']/.test(content)) {
        fail(
            "no-auto-redirect",
            `${file} uses redirect: "follow".`,
            'Use redirect: "manual" with allowlisted redirect handling in Browser.#request so cookies never leak to untrusted hosts.'
        );
    }

    // 4. No catch-all index signatures in src/
    if (/\[\s*\w+\s*:\s*string\s*\]\s*:\s*(unknown|any)/.test(content)) {
        fail(
            "no-catchall-index-signature",
            `${file} declares a catch-all string index signature.`,
            "Use explicit typed properties instead of [x: string]: unknown/any."
        );
    }

    // 5. No banned legacy HTTP imports
    if (/\bfrom\s+["'](got|request-promise-native)["']/.test(content)) {
        fail(
            "no-legacy-http-dep",
            `${file} imports a removed legacy HTTP library.`,
            "Use Node's native fetch + tough-cookie transport in src/Browser.ts."
        );
    }

    // 6. No new LoginError(..., { password | cookie })
    if (/new\s+LoginError\s*\([^)]*\{[^}]*\b(password|cookie)\b/s.test(content)) {
        fail(
            "no-loginerror-secrets",
            `${file} passes password or cookie to new LoginError().`,
            "Pass only non-sensitive metadata (e.g. { email }) to LoginError."
        );
    }
}

// 7. No real wall-clock setTimeout calls in unit or integration tests
for (const dir of ["tests/unit", "tests/integration"]) {
    for (const file of walkFiles(dir, ".ts")) {
        const content = read(file);
        if (/\bsetTimeout\s*\(/.test(content)) {
            fail(
                "no-wallclock-settimeout-in-tests",
                `${file} calls setTimeout(...) directly.`,
                "Use createDeferred() from tests/helpers/deferred.ts or Jest fake timers instead of real wall-clock delays."
            );
        }
    }
}

// 8. Public export parity in src/index.ts
const indexSrc = read("src/index.ts");
const requiredExports = [
    "Browser",
    "Client",
    "Room",
    "Message",
    "User",
    "WebsocketEvent",
    "ChatEventType",
    "DeleteMessageStatus",
    "ChatExchangeError",
    "InternalError",
    "InvalidArgumentError",
    "LoginError",
    "ScrapingError",
    "ClientOptions",
    "ResolvedClientOptions",
];
for (const sym of requiredExports) {
    if (!new RegExp(`\\b${sym}\\b`).test(indexSrc)) {
        fail(
            "public-export-parity",
            `src/index.ts does not export "${sym}".`,
            `Re-export ${sym} from src/index.ts so consumers and TypeDoc stay in sync.`
        );
    }
}

// 9. Package & lockfile version parity
const pkg = JSON.parse(read("package.json"));
const lock = JSON.parse(read("package-lock.json"));
const lockRoot = lock.packages?.[""]?.version;
if (pkg.version !== lock.version || pkg.version !== lockRoot) {
    fail(
        "version-parity",
        `Version mismatch: package.json=${pkg.version}, package-lock.json=${lock.version}, packages[""]=${lockRoot}.`,
        "Run `npm install --package-lock-only` to sync package-lock.json with package.json."
    );
}

if (failures.length > 0) {
    console.error(
        `Invariant check failed (${failures.length} issue${failures.length === 1 ? "" : "s"}):\n\n${failures.join("\n\n")}`
    );
    process.exit(1);
}

console.log(
    `OK invariants (${srcFiles.length} src files, ${DOC_CAPS.length} docs, version ${pkg.version})`
);
