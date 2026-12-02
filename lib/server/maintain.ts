// Computer maintenance: what takes space on this computer and is no longer needed.
// The look reads names, sizes and dates only. No file is opened, nothing is sent anywhere, and nothing is ever removed by the look itself.
// Removing happens only when the owner presses the button, only for the rows they left ticked, and in two ways:
//   - what a program makes again by itself (temporary files, download caches, crash reports) is deleted;
//   - what a person made or chose (old projects, files in Downloads) goes to the Recycle Bin or Trash, so it can be put back.
// The rules for what is never touched follow the Computer Maintenance skill: sign-in keys, cloud-synced folders, backups,
// app settings, system folders, links to other places, and anything whose age alone is the only reason.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DAY = 86400000;
export type Kind = "temp" | "cache" | "crash" | "rebuild" | "project" | "download" | "bin" | "replaced";
export type Found = {
  id: string; kind: Kind; group: "safe" | "yours"; name: string; path: string; bytes: number; files: number; at: number;
  why: string; how: "delete" | "bin" | "empty"; parts?: string[];
};
export type Report = { when: number; took: number; free: number; total: number; partial: boolean; items: Found[]; skipped: number };
export type Where = { home: string; tmp: string; platform: NodeJS.Platform; env: Record<string, string | undefined>; own: string[]; projects?: string[] };

export const here = (): Where => ({ home: os.homedir(), tmp: os.tmpdir(), platform: process.platform, env: process.env, own: [process.cwd(), process.env.KEYSTONE_HOME || path.join(process.cwd(), ".keystone")] });
const safe = <T,>(fn: () => T, or: T): T => { try { return fn(); } catch { return or; } };
const ls = (dir: string) => safe(() => fs.readdirSync(dir, { withFileTypes: true }), [] as fs.Dirent[]);
const lst = (p: string) => safe(() => fs.lstatSync(p), null as fs.Stats | null);
const idOf = (kind: string, p: string) => "k" + crypto.createHash("sha1").update(kind + "|" + p).digest("hex").slice(0, 14);
const within = (parent: string, child: string) => { const r = path.relative(parent, child); return r === "" || (!r.startsWith("..") && !path.isAbsolute(r)); };

/* ---------- What is never offered ---------- */

const KEEP_NAME = /^(\.ssh|\.aws|\.azure|\.gnupg|\.kube|\.docker|\.password-store|secrets?|credentials?|keychains|passwords?|finance|financial|personnel|medical|archives?|backups?|time machine|mobile documents|cloudstorage|icloud drive|google drive|googledrive|my drive|box|pcloud.*|mega.*|sync|\.env|id_rsa|id_ed25519)$/i;
const KEEP_START = /^(onedrive|dropbox|icloud|\.env\.)/i;
const KEEP_END = /\.(key|pem|p12|pfx|kdbx|keychain-db|backupdb|photoslibrary|sparsebundle|wallet|vmdk|vdi|qcow2)$/i;
/** True when a name marks something that is never offered: keys, cloud-synced folders, backups, private records. */
export const guardedName = (name: string) => KEEP_NAME.test(name) || KEEP_START.test(name) || KEEP_END.test(name);
/** True when any folder on the way to this path is one that is never offered, or the path is a link to somewhere else. */
export function guarded(p: string, w: Where): boolean {
  const full = path.resolve(p), rel = within(w.home, full) ? path.relative(w.home, full) : full;
  if (rel.split(/[\\/]/).filter(Boolean).some(guardedName)) return true;
  if (w.own.some((o) => within(o, full) || within(full, o))) return true; // the dashboard itself and what it remembers
  for (const name of ["OneDrive", "OneDriveCommercial", "OneDriveConsumer"]) { const c = w.env[name]; if (c && within(path.resolve(c), full)) return true; }
  const st = lst(full);
  return !!st && st.isSymbolicLink();
}

/* ---------- Measuring a folder by names and sizes only ---------- */

type Budget = { left: number; until: number; cut: boolean };
/** Size, number of files and the newest change inside a folder. Links are not followed. Stops when the look has gone on long enough. */
export function measure(p: string, b: Budget, skip?: RegExp): { bytes: number; files: number; at: number } {
  let bytes = 0, files = 0, at = 0;
  const stack = [p];
  while (stack.length) {
    if (b.left <= 0 || Date.now() > b.until) { b.cut = true; break; }
    const cur = stack.pop()!, st = lst(cur);
    if (!st || st.isSymbolicLink()) continue;
    b.left--;
    if (st.isDirectory()) { for (const d of ls(cur)) if (!skip || !skip.test(d.name)) stack.push(path.join(cur, d.name)); continue; }
    if (st.isFile()) { bytes += st.size; files++; if (st.mtimeMs > at) at = st.mtimeMs; }
  }
  return { bytes, files, at: Math.round(at) };
}

/** The same, in short turns, so the dashboard keeps answering while a large folder is counted. */
export async function measureSlow(p: string, b: Budget, skip?: RegExp): Promise<{ bytes: number; files: number; at: number }> {
  let bytes = 0, files = 0, at = 0, n = 0;
  const stack = [p];
  while (stack.length) {
    if (b.left <= 0 || Date.now() > b.until) { b.cut = true; break; }
    if (++n % 1500 === 0) await new Promise((r) => setImmediate(r));
    const cur = stack.pop()!, st = lst(cur);
    if (!st || st.isSymbolicLink()) continue;
    b.left--;
    if (st.isDirectory()) { for (const d of ls(cur)) if (!skip || !skip.test(d.name)) stack.push(path.join(cur, d.name)); continue; }
    if (st.isFile()) { bytes += st.size; files++; if (st.mtimeMs > at) at = st.mtimeMs; }
  }
  return { bytes, files, at: Math.round(at) };
}

/* ---------- The places looked at ---------- */

/** Download caches that the tool which made them fills again by itself. Each is a fixed, known folder: nothing is guessed. */
export function cachePlaces(w: Where): { name: string; dir: string; why: string }[] {
  const h = w.home, local = w.env.LOCALAPPDATA || path.join(h, "AppData", "Local"), xdg = w.env.XDG_CACHE_HOME || path.join(h, ".cache"), lib = path.join(h, "Library", "Caches");
  const again = (what: string) => `${what} that were already downloaded. They download again when they are needed.`;
  const all = [
    { name: "npm download cache", dir: w.platform === "win32" ? path.join(local, "npm-cache", "_cacache") : path.join(h, ".npm", "_cacache"), why: again("Code packages") },
    { name: "pip download cache", dir: w.platform === "win32" ? path.join(local, "pip", "Cache") : w.platform === "darwin" ? path.join(lib, "pip") : path.join(xdg, "pip"), why: again("Python packages") },
    { name: "Yarn download cache", dir: w.platform === "win32" ? path.join(local, "Yarn", "Cache") : w.platform === "darwin" ? path.join(lib, "Yarn") : path.join(xdg, "yarn"), why: again("Code packages") },
    { name: "Go build cache", dir: w.platform === "win32" ? path.join(local, "go-build") : w.platform === "darwin" ? path.join(lib, "go-build") : path.join(xdg, "go-build"), why: "Leftovers from building Go programs. They are made again on the next build." },
    ...(w.platform === "darwin" ? [
      { name: "Homebrew download cache", dir: path.join(lib, "Homebrew"), why: again("App installers") },
      { name: "Xcode build leftovers", dir: path.join(h, "Library", "Developer", "Xcode", "DerivedData"), why: "Leftovers from building apps in Xcode. They are made again on the next build." },
    ] : []),
    ...(w.platform === "linux" ? [{ name: "Picture preview cache", dir: path.join(xdg, "thumbnails"), why: "Small previews of pictures. They are drawn again when a folder is opened." }] : []),
  ];
  return all;
}
const crashPlaces = (w: Where) => w.platform === "win32" ? [path.join(w.env.LOCALAPPDATA || path.join(w.home, "AppData", "Local"), "CrashDumps")] : w.platform === "darwin" ? [path.join(w.home, "Library", "Logs", "DiagnosticReports")] : [path.join(w.home, ".local", "share", "apport"), "/var/crash"];
export const trashPlace = (w: Where) => w.platform === "darwin" ? path.join(w.home, ".Trash") : w.platform === "linux" ? path.join(w.env.XDG_DATA_HOME || path.join(w.home, ".local", "share"), "Trash") : "";

const MARKS = [".git", "package.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "pom.xml", "build.gradle", "Gemfile", "composer.json", "CLAUDE.md", "AGENTS.md"];
const NOT_HERE = /^(\..*|node_modules|AppData|Application Data|Library|Applications|Program Files.*|ProgramData|Windows|System.*|Music|Movies|Pictures|Photos|Videos|Public|snap|go|miniconda3|anaconda3|venv|env|\$.*)$/i;
/** Project folders on this computer: a folder with a project file of its own, in the home folder and up to three folders down. */
export function findProjects(w: Where, b: Budget): string[] {
  const out: string[] = [];
  const look = (dir: string, depth: number) => {
    if (out.length >= 400 || b.left <= 0 || Date.now() > b.until) return;
    for (const d of ls(dir)) {
      if (!d.isDirectory() || NOT_HERE.test(d.name) || guardedName(d.name)) continue;
      const p = path.join(dir, d.name);
      b.left--;
      if (MARKS.some((m) => fs.existsSync(path.join(p, m)))) { out.push(p); continue; } // a project: not looked into for more projects
      if (depth < 3) look(p, depth + 1);
    }
  };
  look(w.home, 0);
  return out;
}

const REBUILT: [string, string[], string][] = [
  ["node_modules", ["package.json"], "Code packages this project downloaded. One install command brings them back."],
  [".next", ["package.json"], "A built copy of this project. It is built again the next time the project runs."],
  ["target", ["Cargo.toml"], "A built copy of this project. It is built again the next time the project runs."],
  [".venv", ["pyproject.toml", "requirements.txt"], "This project's own copy of Python packages. One install command brings them back."],
  ["venv", ["pyproject.toml", "requirements.txt"], "This project's own copy of Python packages. One install command brings them back."],
];
const INSTALLER = /\.(exe|msi|msix|dmg|pkg|iso|deb|rpm|appimage)$/i;
const gb = (n: number) => n >= 1073741824 ? (n / 1073741824).toFixed(1) + " GB" : Math.max(1, Math.round(n / 1048576)) + " MB";
const ago = (at: number, now: number) => { const d = Math.floor((now - at) / DAY); return d >= 365 ? "over a year" : d >= 60 ? Math.floor(d / 30) + " months" : d + " days"; };

/* A temporary folder is scratch only when nothing in it reads as someone's work. */
const WORK_FILE = /\.(sqlite3?|db|mdb|accdb|duckdb|jpe?g|png|gif|webp|heic|tiff?|psd|ai|svg|mp4|mov|mkv|avi|webm|m4v|mp3|wav|m4a|flac|aac|pdf|docx?|xlsx?|pptx?|csv|md|rtf|pages|numbers|key|odt|ods|blend|fig|sketch|zip|7z|rar)$/i;
const WORK_NAME = /^(PG_VERSION|\.git|package\.json|pyproject\.toml|requirements\.txt|Cargo\.toml|go\.mod|CLAUDE\.md|AGENTS\.md)$/;
const AI_NAME = /^\.?(claude|codex|gemini|cursor|chatgpt|openai|anthropic|grok|copilot|windsurf|aider)([-_. ]|$)/i;
/** True when a piece of the temporary folder holds a database, a project, a document, a picture, a film or an AI's work,
 *  or is too large to know. Such a piece is never offered. Names only: nothing is opened. */
export function holdsWork(p: string, isDir: boolean): boolean {
  const top = path.basename(p);
  if (AI_NAME.test(top) || guardedName(top)) return true;
  if (!isDir) return WORK_FILE.test(top);
  const stack: [string, number][] = [[p, 0]]; let seen = 0;
  while (stack.length) {
    const [cur, depth] = stack.pop()!;
    for (const d of ls(cur)) {
      if (++seen > 60000) return true;
      if (WORK_NAME.test(d.name) || guardedName(d.name) || (!d.isDirectory() && WORK_FILE.test(d.name))) return true;
      if (d.isDirectory() && !d.isSymbolicLink()) { if (depth >= 12) return true; stack.push([path.join(cur, d.name), depth + 1]); }
    }
  }
  return false;
}

/** The whole look. `recent` are folders an AI or the owner worked in lately: they are never called unused. */
export async function scanComputer(now: number, w: Where = here(), recent: string[] = [], maxMs = 40000): Promise<Report> {
  const began = Date.now(), b: Budget = { left: 900000, until: began + maxMs, cut: false }, items: Found[] = [];
  let skipped = 0;
  const add = (f: Omit<Found, "id">) => { if (f.bytes >= 1048576) items.push({ id: idOf(f.kind, f.path), ...f }); };

  // 1. Temporary files nothing has touched for three days.
  if (w.tmp && lst(w.tmp)?.isDirectory() && !lst(w.tmp)!.isSymbolicLink()) {
    let bytes = 0, files = 0; const parts: string[] = [];
    for (const d of ls(w.tmp)) {
      const p = path.join(w.tmp, d.name), st = lst(p);
      if (!st || st.isSymbolicLink() || w.own.some((o) => within(p, o) || within(o, p))) continue;
      if (recent.some((r) => within(p, path.resolve(r)) || within(path.resolve(r), p))) continue; // an AI or the owner worked here lately
      if (holdsWork(p, st.isDirectory())) continue; // someone's work, not scratch
      const m = st.isDirectory() ? await measureSlow(p, b) : { bytes: st.size, files: 1, at: st.mtimeMs };
      if (Math.max(m.at, st.mtimeMs) > now - 3 * DAY) continue; // still in use, or may be
      bytes += m.bytes; files += m.files; if (parts.length < 4000) parts.push(p);
    }
    if (parts.length) add({ kind: "temp", group: "safe", name: "Temporary files", path: w.tmp, bytes, files, at: 0, how: "delete", parts, why: "Scratch files programs left behind. Only the ones nothing has touched for three days. A folder holding a database, a project, documents, pictures, films or an AI's work is left alone." });
  }
  // 2. Download caches, each a known folder.
  for (const c of cachePlaces(w)) {
    const st = lst(c.dir);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) continue;
    const m = await measureSlow(c.dir, b);
    add({ kind: "cache", group: "safe", name: c.name, path: c.dir, bytes: m.bytes, files: m.files, at: m.at, how: "delete", why: c.why });
  }
  // 3. Crash reports older than a week.
  for (const dir of crashPlaces(w)) {
    let bytes = 0, files = 0; const parts: string[] = [];
    for (const d of ls(dir)) { const p = path.join(dir, d.name), st = lst(p); if (st && st.isFile() && st.mtimeMs < now - 7 * DAY) { bytes += st.size; files++; if (parts.length < 4000) parts.push(p); } }
    if (parts.length) add({ kind: "crash", group: "safe", name: "Old crash reports", path: dir, bytes, files, at: 0, how: "delete", parts, why: "Notes a program wrote when it crashed, more than a week ago." });
  }
  // 4 and 5. Projects: what can be rebuilt in one that has been quiet for a month, and the whole project after three months.
  const lately = recent.map((r) => path.resolve(r));
  for (const dir of w.projects || findProjects(w, b)) {
    if (guarded(dir, w)) { skipped++; continue; }
    if (lately.some((r) => within(dir, r) || within(r, dir))) continue;
    const m = await measureSlow(dir, b, /^(node_modules|\.next|target|\.venv|venv|\.git)$/), top = lst(dir);
    const last = Math.max(m.at, top?.mtimeMs || 0);
    if (!last || last > now - 30 * DAY) continue;
    let extra = 0;
    for (const [name, needs, why] of REBUILT) {
      const p = path.join(dir, name), st = lst(p);
      if (!st || !st.isDirectory() || st.isSymbolicLink() || !needs.some((n) => fs.existsSync(path.join(dir, n)))) continue;
      const r = await measureSlow(p, b); extra += r.bytes;
      add({ kind: "rebuild", group: "yours", name: `${name} in ${path.basename(dir)}`, path: p, bytes: r.bytes, files: r.files, at: last, how: "delete", why: `${why} The project has not changed for ${ago(last, now)}.` });
    }
    if (last < now - 90 * DAY) {
      const git = await measureSlow(path.join(dir, ".git"), b);
      add({ kind: "project", group: "yours", name: path.basename(dir), path: dir, bytes: m.bytes + extra + git.bytes, files: m.files + git.files, at: last, how: "bin", why: `A project nothing has changed in for ${ago(last, now)}. The whole folder goes to the bin and can be put back.` });
    }
  }
  // 6. Downloads: installers a month old, and large files two months old.
  const dl = path.join(w.home, "Downloads"), olds: Found[] = [];
  if (!guarded(dl, w)) for (const d of ls(dl)) {
    const p = path.join(dl, d.name), st = lst(p);
    if (!st || !st.isFile() || guardedName(d.name)) continue;
    const used = Math.max(st.mtimeMs, st.atimeMs || 0), setup = INSTALLER.test(d.name);
    if (!(setup ? used < now - 30 * DAY : used < now - 60 * DAY && st.size >= 50 * 1048576)) continue;
    olds.push({ id: idOf("download", p), kind: "download", group: "yours", name: d.name, path: p, bytes: st.size, files: 1, at: Math.round(used), how: "bin", why: setup ? `An installer in Downloads, not opened for ${ago(used, now)}. Once a program is installed its installer is not needed.` : `A large file in Downloads, not opened for ${ago(used, now)}.` });
  }
  for (const f of olds.sort((x, y) => y.bytes - x.bytes).slice(0, 60)) add(f);
  // 7. What is already in the bin.
  const trash = trashPlace(w);
  if (trash) { const m = await measureSlow(w.platform === "linux" ? path.join(trash, "files") : trash, b); add({ kind: "bin", group: "yours", name: w.platform === "darwin" ? "Trash" : "Rubbish bin", path: trash, bytes: m.bytes, files: m.files, at: m.at, how: "empty", why: "Things you already threw away. Emptying it removes them for good." }); }

  const disk = safe(() => fs.statfsSync(w.home), null as any);
  return { when: now, took: Date.now() - began, free: disk ? Number(disk.bavail) * Number(disk.bsize) : 0, total: disk ? Number(disk.blocks) * Number(disk.bsize) : 0, partial: b.cut, skipped,
    items: items.sort((x, y) => (x.group === y.group ? y.bytes - x.bytes : x.group === "safe" ? -1 : 1)).slice(0, 400) };
}

/* ---------- Removing, only on the owner's click ---------- */

const run = (cmd: string, args: string[], env?: Record<string, string>) => new Promise<{ ok: boolean; out: string }>((resolve) => {
  execFile(cmd, args, { windowsHide: true, timeout: 120000, env: { ...process.env, ...env } }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || "") + String(stderr || "") }));
});
const PS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command"];
/** Sends one file or folder to the Recycle Bin or Trash, where it can be put back. Never deletes: if the bin cannot take it, it stays. */
export async function toBin(p: string, w: Where = here()): Promise<boolean> {
  const st = lst(p);
  if (!st || st.isSymbolicLink()) return false;
  if (w.platform === "win32") {
    const call = st.isDirectory() ? "DeleteDirectory" : "DeleteFile";
    const r = await run("powershell.exe", [...PS, `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::${call}($env:AID_TARGET,'OnlyErrorDialogs','SendToRecycleBin')`], { AID_TARGET: p });
    return r.ok && !fs.existsSync(p);
  }
  const trash = trashPlace(w), files = w.platform === "linux" ? path.join(trash, "files") : trash;
  return safe(() => {
    fs.mkdirSync(files, { recursive: true });
    let name = path.basename(p); for (let i = 2; fs.existsSync(path.join(files, name)); i++) name = `${path.basename(p)} ${i}`;
    if (w.platform === "linux") {
      // The desktop's own note of where it came from, so "Restore" works in the file manager.
      fs.mkdirSync(path.join(trash, "info"), { recursive: true });
      fs.writeFileSync(path.join(trash, "info", name + ".trashinfo"), `[Trash Info]\nPath=${p.split("/").map(encodeURIComponent).join("/")}\nDeletionDate=${new Date().toISOString().slice(0, 19)}\n`);
    }
    fs.renameSync(p, path.join(files, name)); // a move on the same drive. Across drives it fails, and the thing stays where it was.
    return true;
  }, false);
}
/** How much is in the Windows Recycle Bin. Asked of Windows itself. */
export async function winBin(): Promise<{ bytes: number; files: number }> {
  const r = await run("powershell.exe", [...PS, "$i=(New-Object -ComObject Shell.Application).NameSpace(10).Items(); $s=0; foreach($x in $i){$s+=$x.Size}; Write-Output ($s.ToString()+' '+$i.Count)"]);
  const m = /(\d+)\s+(\d+)/.exec(r.out);
  return m ? { bytes: Number(m[1]), files: Number(m[2]) } : { bytes: 0, files: 0 };
}

/** Checks one row again at the moment of removing: it must still be what the look found, in a place that kind of row may be. */
export function stillFits(f: Found, w: Where, now: number): string {
  if (f.kind === "bin" && w.platform === "win32") return "";
  const st = lst(f.path);
  if (!st) return "It is already gone.";
  if (st.isSymbolicLink()) return "It is a link to somewhere else.";
  if (f.kind === "replaced") return st.isDirectory() && w.own.some((o) => { const keep = path.join(o, "reviews", "old"); return within(keep, f.path) && path.resolve(keep) !== path.resolve(f.path); }) ? "" : "It is not a replaced version the dashboard kept.";
  if (f.kind !== "temp" && f.kind !== "cache" && f.kind !== "crash" && f.kind !== "bin" && guarded(f.path, w)) return "It is in a place the dashboard never touches.";
  if (f.kind === "temp" && path.resolve(f.path) !== path.resolve(w.tmp)) return "It is not the temporary folder.";
  if (f.kind === "cache" && !cachePlaces(w).some((c) => path.resolve(c.dir) === path.resolve(f.path))) return "It is not a known cache folder.";
  if (f.kind === "bin" && path.resolve(f.path) !== path.resolve(trashPlace(w) || f.path)) return "It is not the bin.";
  if (f.kind === "rebuild" && (!REBUILT.some(([n, needs]) => n === path.basename(f.path) && needs.some((x) => fs.existsSync(path.join(path.dirname(f.path), x)))) || !within(w.home, f.path))) return "It is not a folder that can be rebuilt.";
  if (f.kind === "download" && (path.resolve(path.dirname(f.path)) !== path.resolve(w.home, "Downloads") || !st.isFile())) return "It is not a file in Downloads.";
  if (f.kind === "project") {
    if (!st.isDirectory() || !within(w.home, f.path) || path.resolve(f.path) === path.resolve(w.home) || !MARKS.some((m) => fs.existsSync(path.join(f.path, m)))) return "It is not a project folder.";
    const b: Budget = { left: 200000, until: Date.now() + 8000, cut: false }, m = measure(f.path, b, /^(node_modules|\.next|target|\.venv|venv|\.git)$/);
    if (Math.max(m.at, st.mtimeMs) > f.at + 60000) return "It changed since the check, so it is in use.";
  }
  if (f.kind === "download" && Math.max(st.mtimeMs, st.atimeMs || 0) > f.at + 60000) return "It was opened since the check.";
  return "";
}
const clear = (p: string) => safe(() => { fs.rmSync(p, { recursive: true, force: true, maxRetries: 1 }); return !fs.existsSync(p); }, false);

/** Removes the chosen rows of the last look. A row that no longer fits is left alone and says why. */
export async function freeUp(report: Report | null, ids: string[], now: number, w: Where = here()) {
  if (!report || now - report.when > 26 * 3600000) return { error: "The list is more than a day old. Check again first, then free up space." };
  const before = safe(() => { const d = fs.statfsSync(w.home); return Number(d.bavail) * Number(d.bsize); }, 0);
  const done: { id: string; name: string; bytes: number; how: string }[] = [], left: { id: string; name: string; reason: string }[] = [];
  // Whole projects go first: removing something inside one would make it look freshly changed.
  const picked = [...new Set(ids)].slice(0, 400).map((id) => report.items.find((x) => x.id === id)).filter(Boolean) as Found[];
  const gone: string[] = [];
  for (const f of picked.sort((x, y) => Number(y.kind === "project") - Number(x.kind === "project"))) {
    const id = f.id;
    if (gone.some((g) => within(g, f.path))) { done.push({ id, name: f.name, bytes: 0, how: "bin" }); continue; } // went to the bin with its project
    const no = stillFits(f, w, now);
    if (no) { left.push({ id, name: f.name, reason: no }); continue; }
    let ok = false, bytes = f.bytes;
    if (f.kind === "temp" || f.kind === "crash") {
      // Each piece is checked once more: touched since the look means in use, and it stays.
      const limit = now - (f.kind === "temp" ? 3 : 7) * DAY; let gone = 0; bytes = 0;
      for (const p of f.parts || []) {
        const st = lst(p);
        if (!st || st.isSymbolicLink() || !within(f.path, p) || path.resolve(p) === path.resolve(f.path) || st.mtimeMs > limit) continue;
        if (f.kind === "temp" && holdsWork(p, st.isDirectory())) continue;
        const size = st.isDirectory() ? measure(p, { left: 100000, until: Date.now() + 4000, cut: false }) : { bytes: st.size, at: st.mtimeMs };
        if (size.at > limit) continue;
        if (clear(p)) { gone++; bytes += size.bytes; }
      }
      ok = gone > 0;
    } else if (f.kind === "cache") { let any = false; for (const d of ls(f.path)) if (clear(path.join(f.path, d.name))) any = true; ok = any; }
    else if (f.kind === "rebuild") ok = clear(f.path);
    else if (f.kind === "bin") {
      if (w.platform === "win32") ok = (await run("powershell.exe", [...PS, "Clear-RecycleBin -Force -ErrorAction SilentlyContinue"])).ok;
      else { let any = false; for (const sub of w.platform === "linux" ? ["files", "info"] : [""]) for (const d of ls(path.join(f.path, sub))) if (clear(path.join(f.path, sub, d.name))) any = true; ok = any; }
    } else { ok = await toBin(f.path, w); if (ok && f.kind === "project") gone.push(f.path); }
    if (ok) done.push({ id, name: f.name, bytes, how: f.how }); else left.push({ id, name: f.name, reason: f.how === "bin" ? "The bin could not take it, so it stays where it is." : "It is in use right now. It will be tried again next time." });
  }
  report.items = report.items.filter((x) => !done.some((d) => d.id === x.id));
  const after = safe(() => { const d = fs.statfsSync(w.home); return Number(d.bavail) * Number(d.bsize); }, 0);
  if (after) report.free = after;
  const binned = done.filter((d) => d.how === "bin").reduce((s, d) => s + d.bytes, 0);
  return { ok: true, done, left, cleared: done.reduce((s, d) => s + d.bytes, 0), binned, measured: Math.max(0, after - before), at: now };
}

/** A row for what an approved review version replaced. It is the owner's call, and it goes to the bin. */
export const replacedRow = (x: { path: string; name: string; bytes: number; files: number; at: number }): Found => ({ id: idOf("replaced", x.path), kind: "replaced", group: "yours", name: x.name, path: x.path, bytes: x.bytes, files: x.files, at: x.at, how: "bin", why: "The version this cut had before the change you approved on Reviews. The new version is the one in use." });

/* ---------- What the dashboard remembers: the last look and the clean-ups, in one small file ---------- */

type Kept = { report: Report | null; log: { at: number; cleared: number; binned: number; items: number; names: string[] }[] };
const fileOf = (home: string) => path.join(home, "maintenance.json");
export function readKept(home: string): Kept { const k = safe(() => JSON.parse(fs.readFileSync(fileOf(home), "utf8")) as Kept, null as any); return { report: k?.report || null, log: Array.isArray(k?.log) ? k.log : [] }; }
export function writeKept(home: string, k: Kept) { fs.mkdirSync(home, { recursive: true }); const tmp = fileOf(home) + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(k)); fs.renameSync(tmp, fileOf(home)); }

let busy: Promise<Kept> | null = null;
export const looking = () => !!busy;
/** One look at a time. The result replaces the last one; the record of clean-ups is kept. */
export function lookNow(home: string, now: number, recent: string[] = [], w: Where = here(), more: Found[] = []): Promise<Kept> {
  if (busy) return busy;
  busy = (async () => {
    const report = await scanComputer(now, w, recent);
    if (w.platform === "win32") {
      const bin = await winBin().catch(() => ({ bytes: 0, files: 0 }));
      if (bin.bytes >= 1048576) report.items.push({ id: idOf("bin", "Recycle Bin"), kind: "bin", group: "yours", name: "Recycle Bin", path: "Recycle Bin", bytes: bin.bytes, files: bin.files, at: 0, how: "empty", why: "Things you already threw away. Emptying it removes them for good." });
    }
    for (const f of more) if (!report.items.some((x) => x.id === f.id)) report.items.push(f);
    const k = readKept(home); k.report = report; writeKept(home, k);
    return k;
  })().finally(() => { busy = null; });
  return busy;
}

/** What the page shows. Sizes are written out, and nothing but names, places and sizes leaves the look. */
export function maintainView(k: Kept, now: number, running = false) {
  const r = k.report, row = (f: Found) => ({ id: f.id, kind: f.kind, group: f.group, name: f.name, path: f.path, size: gb(f.bytes), bytes: f.bytes, files: f.files, how: f.how, why: f.why, last: f.at ? new Date(f.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "" });
  const sum = (g: string) => (r?.items || []).filter((x) => x.group === g).reduce((s, x) => s + x.bytes, 0);
  const day = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + ", " + new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return {
    state: running && !r ? "looking" : !r ? "off" : r.items.length ? "ok" : "clean", running, when: r ? day(r.when) : "", next: r ? day(r.when + DAY) : "", old: !r || now - r.when >= DAY,
    free: r ? gb(r.free) : "", total: r ? gb(r.total) : "", used: r && r.total ? Math.round((1 - r.free / r.total) * 100) : 0, partial: !!r?.partial,
    safe: gb(sum("safe")), safeBytes: sum("safe"), yours: gb(sum("yours")), yoursBytes: sum("yours"), items: (r?.items || []).map(row),
    log: k.log.slice(0, 8).map((l) => ({ when: day(l.at), cleared: gb(l.cleared), binned: l.binned ? gb(l.binned) : "", items: l.items, names: l.names })),
  };
}
