// Mutation check (CLAUDE.md rule 9): applies each mutant, runs its test suite,
// and restores the file — also on an error or Ctrl+C.
//
// Usage:  node tests/mutate.js tests/mutants/<change>.json
//
// Mutant list format (JSON array):
//   {
//     "name":   "short description of the break",
//     "file":   "path/from/repo/root.js",
//     "from":   "exact text to replace (must occur exactly once; \n matches CRLF too)",
//     "to":     "the broken replacement",
//     "suite":  "node"     -> cd functions && npm test
//             | "browser"  -> bash tests/run-browser-tests.sh
//     "equivalent": "optional reason — the change can't alter behaviour, so it is not expected to be caught"
//   }
//
// Exits 0 only when every mutant is caught or marked equivalent. A stale
// anchor ("from" not found exactly once) is reported, not skipped: update the list.
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const listPath = process.argv[2];
if (!listPath) {
    console.error("Usage: node tests/mutate.js tests/mutants/<change>.json");
    process.exit(2);
}
const mutants = JSON.parse(fs.readFileSync(path.resolve(listPath), "utf8"));

let pending = null; // { file, original } while a mutant is applied
function restore() {
    if (pending) {
        fs.writeFileSync(pending.file, pending.original);
        pending = null;
    }
}
process.on("SIGINT", () => {
    restore();
    process.exit(130);
});
process.on("exit", restore);

function suitePasses(suite) {
    const command = suite === "node" ? "npm test" : "bash tests/run-browser-tests.sh";
    const cwd = suite === "node" ? path.join(ROOT, "functions") : ROOT;
    try {
        execSync(command, { cwd, stdio: "pipe" });
        return true;
    } catch (e) {
        return false;
    }
}

let ok = 0;
let stale = 0;
for (const m of mutants) {
    const file = path.join(ROOT, m.file);
    const original = fs.readFileSync(file, "utf8");
    const eol = original.includes("\r\n") ? "\r\n" : "\n";
    const from = m.from.replace(/\r?\n/g, eol);
    const to = m.to.replace(/\r?\n/g, eol);
    const count = original.split(from).length - 1;
    if (count !== 1) {
        console.log(`STALE     ${m.name} (anchor found ${count} times)`);
        stale++;
        continue;
    }
    pending = { file, original };
    fs.writeFileSync(file, original.replace(from, to));
    let passed;
    try {
        passed = suitePasses(m.suite);
    } finally {
        restore();
    }
    if (!passed) {
        ok++;
        console.log(`caught    ${m.name}`);
    } else if (m.equivalent) {
        ok++;
        console.log(`equiv.    ${m.name} — ${m.equivalent}`);
    } else {
        console.log(`SURVIVED  ${m.name}`);
    }
}

console.log(`\nMutation check ${ok}/${mutants.length}${stale ? ` (${stale} stale)` : ""}`);
process.exit(ok === mutants.length ? 0 : 1);
