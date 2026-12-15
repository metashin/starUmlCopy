// Checks the license of every installed npm package against docs/06_라이선스검토.md.
//  - shipped: runtime dependencies of the workspace packages (end up in the app bundle)
//  - tools:   everything else in node_modules (build and test only, never shipped)
// Prints the shipped list so THIRD_PARTY_NOTICES.md can be kept in sync.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SHIPPED_OK = ["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD"];
// Build-time only. CC-BY-*: SPDX/browser data files.
const TOOLS_OK = [...SHIPPED_OK, "CC0-1.0", "CC-BY-3.0", "CC-BY-4.0", "BlueOak-1.0.0", "Python-2.0", "MIT-0", "Unlicense"];
// MPL-2.0 is allowed only for packages approved by name (decision D5, docs/06 section 2.4).
const MPL_APPROVED_TOOLS = ["lightningcss"];
const WORKSPACES = ["packages/core", "packages/render", "packages/app"];

const installed = new Map(); // name -> {version, license}
function scan(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith(".")) continue;
    const path = join(dir, entry);
    if (entry.startsWith("@")) { scan(path); continue; }
    const manifest = join(path, "package.json");
    if (!existsSync(manifest)) continue;
    const pkg = JSON.parse(readFileSync(manifest, "utf8"));
    if (!installed.has(pkg.name)) installed.set(pkg.name, { version: pkg.version, license: licenseOf(pkg), deps: pkg.dependencies ?? {} });
    scan(join(path, "node_modules"));
  }
}
function licenseOf(pkg) {
  if (typeof pkg.license === "string") return pkg.license;
  if (pkg.license?.type) return pkg.license.type;
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map((l) => l.type ?? l).join(" OR ");
  return "UNKNOWN";
}
function allowed(expression, list) {
  // Minimal SPDX: "A OR B" passes if any side passes, "A AND B" if all parts pass.
  return expression.replace(/[()]/g, "").split(/\s+OR\s+/i)
    .some((alt) => alt.split(/\s+AND\s+/i).every((id) => list.includes(id.trim())));
}

scan("node_modules");
const shipped = new Set();
const queue = WORKSPACES.flatMap((ws) => Object.keys(JSON.parse(readFileSync(join(ws, "package.json"), "utf8")).dependencies ?? {}));
while (queue.length) {
  const name = queue.pop();
  if (name.startsWith("@freemodeler/") || shipped.has(name) || !installed.has(name)) continue;
  shipped.add(name);
  queue.push(...Object.keys(installed.get(name).deps));
}

const problems = [];
console.log("Shipped npm packages:");
for (const name of [...shipped].sort()) {
  const { version, license } = installed.get(name);
  console.log(`  ${name}@${version}  ${license}`);
  if (!allowed(license, SHIPPED_OK)) problems.push(`shipped ${name}@${version}: ${license}`);
}
let tools = 0;
for (const [name, { version, license }] of installed) {
  if (shipped.has(name) || name.startsWith("@freemodeler/")) continue;
  tools++;
  const approvedMpl = license === "MPL-2.0" && MPL_APPROVED_TOOLS.some((n) => name === n || name.startsWith(n + "-"));
  if (!approvedMpl && !allowed(license, TOOLS_OK)) problems.push(`tool ${name}@${version}: ${license}`);
}
console.log(`Build/test tool packages checked: ${tools}`);
if (problems.length) {
  console.error("License problems:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log("Licenses OK");
