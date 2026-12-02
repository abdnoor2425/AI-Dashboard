#!/usr/bin/env node
// Brings this copy of AI-Dashboard up to date, in one step:
//   npm run update            the newest version of the edition this copy already is
//   npm run update -- sam     move this copy to another edition (a branch name), then update it
// It downloads, builds and restarts the app. Everything the person saved stays, because .keystone is never touched.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const say = (s) => console.log("  " + s);
const stop = (s) => { console.error("\n  " + s + "\n"); process.exit(1); };
const win = process.platform === "win32";

/** The branch to update: the one asked for, or the one this copy is on. Only plain branch names are accepted. */
export function pick(asked, current) {
  const b = String(asked || current || "").trim();
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,80}$/.test(b) && !b.includes("..") ? b : "";
}

function git(...args) {
  const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  return { ok: r.status === 0, out: ((r.stdout || "") + (r.stderr || "")).trim() };
}
function run(label, cmd, args) {
  say(label);
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", shell: win });
  if (r.status !== 0) stop(`That step did not finish: ${cmd} ${args.join(" ")}. Nothing of yours was changed. Fix what it reports and run "npm run update" again.`);
}

function main() {
  if (!fs.existsSync(path.join(ROOT, ".git"))) stop("This folder was not downloaded with git, so it cannot update itself. Follow INSTALL.md to install it again; copy the .keystone folder across to keep your data.");
  const current = git("rev-parse", "--abbrev-ref", "HEAD").out;
  const branch = pick(process.argv[2], current);
  if (!branch || branch === "HEAD") stop("Could not tell which edition this copy is. Run: npm run update -- main");
  const changed = git("status", "--porcelain", "--untracked-files=no").out;
  if (changed) stop("Some of the dashboard's own files were changed on this computer, so the update stopped to avoid losing that work:\n\n" + changed + "\n\n  Ask the person before discarding those changes.");

  say(`Getting the newest "${branch}" edition…`);
  const f = git("fetch", "origin", branch);
  if (!f.ok) stop(`Could not download "${branch}": ${f.out}`);
  const before = git("rev-parse", "HEAD").out;
  if (branch !== current) {
    const c = git("checkout", "-B", branch, "FETCH_HEAD");
    if (!c.ok) stop(`Could not switch to "${branch}": ${c.out}`);
    git("branch", "--set-upstream-to", "origin/" + branch, branch);
  } else {
    const m = git("merge", "--ff-only", "FETCH_HEAD");
    if (!m.ok) stop(`Could not move to the newest version: ${m.out}`);
  }
  const after = git("rev-parse", "HEAD").out;
  const built = fs.existsSync(path.join(ROOT, ".next", "BUILD_ID"));
  if (before === after && built) { say("Already the newest version. Nothing to do."); return; }

  run("Installing what it needs…", "npm", ["install"]);
  run("Building…", "npm", ["run", "build"]);
  run("Restarting the app…", process.execPath, [path.join(ROOT, "scripts", "install.mjs"), "--restart"]);
  say(`Done. AI-Dashboard is on the newest "${branch}" edition (${after.slice(0, 7)}).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
