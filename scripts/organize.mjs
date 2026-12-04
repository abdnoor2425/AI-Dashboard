#!/usr/bin/env node
// WorkOS organizer. Stage 1 has one command, and it only reads:
//
//   npm run organize -- scan            look at this computer and write the list of what would go where
//   npm run organize -- scan --json     the same, printed as data for an AI to read
//
// The list is saved in the dashboard's own data folder (.keystone/organizer). Nothing else on the computer is touched.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) { console.error("WorkOS needs Node 22.18 or newer. This computer has " + process.versions.node + "."); process.exit(1); }

const args = process.argv.slice(2), cmd = args.find((a) => !a.startsWith("--")) || "scan", json = args.includes("--json");
if (cmd !== "scan") { console.error(`Unknown command "${cmd}". Stage 1 has one command: scan.`); process.exit(1); }

// Node says a word about loading this kind of file. It is not about the scan, so it is kept off the screen.
process.removeAllListeners("warning");
process.on("warning", (w) => { if (w.code !== "MODULE_TYPELESS_PACKAGE_JSON" && w.name !== "ExperimentalWarning") console.warn(w.message); });
const { scan, reportOf, summaryOf } = await import("../lib/server/organize.ts");
const started = Date.now();
if (!json) console.log("Looking at this computer. Nothing will be moved. This can take a few minutes.");
const found = scan();
const out = path.join(process.env.KEYSTONE_HOME || path.join(root, ".keystone"), "organizer");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "scan.json"), JSON.stringify(found, null, 1));
fs.writeFileSync(path.join(out, "scan.md"), reportOf(found));
if (json) console.log(JSON.stringify(found));
else {
  console.log("");
  console.log(summaryOf(found));
  for (const a of found.ais) console.log(`  ${a.name}: ${a.projects} projects, ${a.files} loose files`);
  for (const n of found.notes) console.log("  Note: " + n);
  console.log("");
  console.log(`The full list is in ${path.join(out, "scan.md")}  (${Math.round((Date.now() - started) / 1000)} s)`);
}
