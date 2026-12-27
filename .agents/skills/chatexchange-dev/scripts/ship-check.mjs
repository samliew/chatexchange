/**
 * Compact one-shot verification runner for agents.
 * Collapses lint, typecheck, build, docs, npm pack dry-run, and optional tests
 * into a concise summary to avoid dumping verbose logs into agent context.
 *
 * Usage:
 *   node .agents/skills/chatexchange-dev/scripts/ship-check.mjs [--test <path>] [--full-ci]
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../.."
);
const args = process.argv.slice(2);
const fullCi = args.includes("--full-ci");
const testIdx = args.indexOf("--test");
const singleTest = testIdx >= 0 ? args[testIdx + 1] : null;
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";

function runStep(label, cmd, cmdArgs) {
    const start = Date.now();
    const res = spawnSync(cmd, cmdArgs, {
        cwd: ROOT,
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
        shell: false,
    });
    const ms = Date.now() - start;
    if (res.status !== 0) {
        console.error(`FAIL ${label} (${ms}ms)`);
        const combined = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.trim();
        const tail = combined.split(/\r?\n/).slice(-40).join("\n");
        console.error(tail);
        process.exit(res.status ?? 1);
    }
    console.log(`PASS ${label} (${ms}ms)`);
    return `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
}

runStep("check:invariants", npmCmd, ["run", "check:invariants"]);
runStep("lint", npmCmd, ["run", "lint"]);
runStep("typecheck", npmCmd, ["run", "typecheck"]);
runStep("build", npmCmd, ["run", "build"]);
runStep("docs", npmCmd, ["run", "docs"]);
runStep("pack:dry-run", npmCmd, ["pack", "--dry-run"]);

if (singleTest) {
    runStep(`test:${singleTest}`, npxCmd, [
        "jest",
        "--config=jest.config.json",
        "--coverage=false",
        singleTest,
    ]);
} else if (fullCi) {
    const out = runStep("test:ci", npmCmd, ["run", "test:ci"]);
    const summary = out
        .split(/\r?\n/)
        .filter((l) =>
            /^(All files|Test Suites:|Tests:|Time:)/.test(l.trim())
        );
    if (summary.length > 0) {
        console.log(summary.join("\n"));
    }
}

console.log("ALL CHECKS PASSED");
