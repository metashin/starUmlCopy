// Enforces the module dependency rules of docs/03_아키텍처설계서.md, section 2.1:
//   core   → nothing platform-specific (no Node built-ins, React, Tauri, render, app)
//   render → core only (no Node built-ins, React, Tauri, app)
// Tests may use Node (they run under Vitest); only src/ is checked.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const RULES = {
  "packages/core/src": [/^node:/, /^react(-dom)?(\/|$)/, /^@tauri-apps\//, /^@freemodeler\/(render|app)$/],
  "packages/render/src": [/^node:/, /^react(-dom)?(\/|$)/, /^@tauri-apps\//, /^@freemodeler\/app$/],
};
const IMPORT = /(?:import|export)\s[^"']*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx|mts)$/.test(name) ? [path] : [];
  });
}

const problems = [];
for (const [dir, banned] of Object.entries(RULES)) {
  for (const file of files(dir)) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(IMPORT)) {
      const spec = match[1] ?? match[2];
      if (banned.some((re) => re.test(spec))) problems.push(`${relative(".", file)}: imports "${spec}"`);
      if (spec.startsWith(".") && relative(dir, join(file, "..", spec)).startsWith("..")) {
        problems.push(`${relative(".", file)}: relative import "${spec}" leaves its package`);
      }
    }
  }
}
if (problems.length) {
  console.error("Dependency rule violations:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log("Dependency rules OK");
