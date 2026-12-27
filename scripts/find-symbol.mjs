/**
 * Fast, zero-dependency symbol/method line-range locator for TypeScript/JS files.
 * Use before reading large files (>400 lines like src/Browser.ts or src/Client.ts)
 * so agents only load the exact line slice they need.
 *
 * Usage:
 *   node scripts/find-symbol.mjs <file> [query]
 */
import fs from "node:fs";
import path from "node:path";

const [, , fileArg, queryArg] = process.argv;

if (!fileArg) {
    console.error("Usage: node scripts/find-symbol.mjs <file> [query]");
    process.exit(2);
}

const fullPath = path.resolve(process.cwd(), fileArg);
if (!fs.existsSync(fullPath)) {
    console.error(`File not found: ${fileArg}`);
    process.exit(1);
}

const lines = fs.readFileSync(fullPath, "utf8").split(/\r?\n/);
const query = queryArg ? queryArg.toLowerCase() : null;

const SYMBOL_PATTERNS = [
    /^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z0-9_$]+)/,
    /^\s*(?:export\s+)?interface\s+([A-Za-z0-9_$]+)/,
    /^\s*(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z0-9_$]+)/,
    /^\s*(?:export\s+)?type\s+([A-Za-z0-9_$]+)\s*=/,
    /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*[<(]/,
    /^\s*(?:export\s+)?const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>/,
    /^\s*(?:(?:public|private|protected|static|readonly|async)\s+)*(?:(?:get|set)\s+)?(#?[A-Za-z0-9_$]+)\s*(?:<[^>]*>)?\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/,
];

const CONTROL_KEYWORDS = new Set([
    "if",
    "for",
    "while",
    "switch",
    "catch",
    "else",
    "try",
    "do",
    "return",
    "throw",
]);

const matches = [];

for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const re of SYMBOL_PATTERNS) {
        const m = re.exec(line);
        if (!m) {
            continue;
        }
        const name = m[1];
        if (CONTROL_KEYWORDS.has(name)) {
            break;
        }
        if (!query || name.toLowerCase().includes(query)) {
            matches.push({ line: i + 1, name, sig: line.trim() });
        }
        break;
    }
}

if (matches.length === 0) {
    console.log(`No symbols matching "${queryArg ?? "*"}" in ${fileArg}`);
    process.exit(0);
}

for (const m of matches) {
    console.log(`L${String(m.line).padStart(4, " ")} | ${m.name} — ${m.sig}`);
}
