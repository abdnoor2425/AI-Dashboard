// WorkOS organizer, stage 1: the scan. It looks at this computer and works out what the AIs on it made and where each thing
// would go inside one WORKOS folder: WORKOS / <AI> / <project> / ...
// This file only reads. It moves nothing, renames nothing and deletes nothing. The move itself is a later stage that follows this list.
//
// Three kinds of thing are told apart:
//   a project folder an AI worked in  -> would move whole, as one piece
//   a loose file an AI made           -> would move into its project's Images, Videos or Documents folder
//   an AI app's own folders           -> stay where they are; only finished work inside them is listed
// A file with no sign of an AI is never listed.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deliveredBy, findRoots, findSessions, listFiles, namedPaths, otherRoots, sharedPlace, topicOf, typeOf, type Root, type Session } from "./made.ts";

const win = process.platform === "win32", mac = process.platform === "darwin";
const safe = <T,>(fn: () => T, or: T): T => { try { return fn(); } catch { return or; } };
const ls = (dir: string) => safe(() => fs.readdirSync(dir, { withFileTypes: true }), [] as fs.Dirent[]);
const stat = (p: string) => safe(() => fs.statSync(p), null as fs.Stats | null);
const isDir = (p: string) => !!stat(p)?.isDirectory();
const inside = (parent: string, child: string) => { const r = path.relative(parent, child); return !r.startsWith("..") && !path.isAbsolute(r); };
const key = (p: string) => (win || mac ? path.resolve(p).toLowerCase() : path.resolve(p));

export type Sure = "sure" | "likely" | "sort";
export type AiWork = { ai: string; app: string; sessions: number; requests: number; first: number; last: number };
export type Project = {
  id: string; name: string; was: string; renamed: boolean; from: string; to: string; ai: string; ais: AiWork[];
  files: number; size: number; more: boolean; last: number; why: string;
  /** Why the folder itself stays where it is. Empty when it would move. */
  stays: string;
  /** Something the owner should look at before this folder moves. Empty when there is nothing. */
  check: string;
};
export type Loose = { from: string; to: string; ai: string; project: string; type: string; size: number; at: number; sure: Sure; why: string; inApp: boolean };
export type Scan = {
  v: 1; at: number; home: string; dest: string; cloud: string;
  ais: { name: string; apps: string[]; projects: number; files: number }[];
  projects: Project[]; files: Loose[];
  looked: number; noSign: number; notes: string[];
};

/* ---------- Names ---------- */

/** The folder an AI app's work goes under. Two apps from one maker share a folder: Claude Code and the Claude desktop app are both "Claude". */
export function aiFolder(app: string) {
  const a = app.trim();
  if (/^claude\b/i.test(a)) return "Claude";
  if (/^codex\b/i.test(a)) return "Codex";
  if (/^gemini\b/i.test(a)) return "Gemini";
  if (/^muse\b/i.test(a)) return "Muse";
  return cleanName(a) || "Other AI";
}
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
/** A folder name that is allowed on Windows, Mac and Linux alike, so a WORKOS folder can be carried between them. */
export function cleanName(name: string) {
  let n = String(name || "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").replace(/^\.+/, "");
  if (n.length > 60) n = n.slice(0, 60).replace(/\s+\S*$/, "").replace(/[. ]+$/, "");
  return RESERVED.test(n) ? n + " project" : n;
}
/** True when a folder's name tells a person nothing: a code, a date stamp, "tmp". */
export function saysNothing(name: string) {
  const n = name.toLowerCase();
  if (/^(scratch|tmp|temp|untitled|new folder|workspace|session|local|project|test|draft)([-_ .]?[\da-f\-_]*)?$/.test(n)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(n) || /^[0-9a-f]{12,}$/.test(n)) return true;
  const letters = n.replace(/[^a-z]/g, "");
  return letters.length < 1 || /^(scratch|session|local|task|run)[-_]\d{4}[-_]\d{2}/.test(n);
}
const TYPE_FOLDER: Record<string, string> = { image: "Images", video: "Videos", audio: "Audio", doc: "Documents", site: "Web pages", code: "Code" };
export const typeFolder = (type: string) => TYPE_FOLDER[type] || "Other";
/** What kind of thing a file is. Beyond pictures, films and documents, an AI also hands over archives, 3D scenes and design files. */
export const kindOf = (name: string) => typeOf(name) || (/\.(zip|7z|rar|tar|gz|blend|fbx|obj|glb|gltf|stl|ai|eps|indd|aep|prproj|sketch|fig|ttf|otf)$/i.test(name) ? "other" : "");

/* ---------- Where a downloaded file came from ---------- */

const HOSTS: [RegExp, string][] = [
  [/(^|\.)(chatgpt\.com|openai\.com|oaiusercontent\.com|sora\.com)$/, "ChatGPT"],
  [/(^|\.)(gemini\.google\.com|aistudio\.google\.com|notebooklm\.google\.com)$/, "Gemini"],
  [/(^|\.)(claude\.ai|claudeusercontent\.com)$/, "Claude"],
  [/(^|\.)(grok\.com|x\.ai)$/, "Grok"],
  [/(^|\.)perplexity\.ai$/, "Perplexity"], [/(^|\.)copilot\.microsoft\.com$/, "Copilot"], [/(^|\.)meta\.ai$/, "Meta AI"], [/(^|\.)deepseek\.com$/, "DeepSeek"],
  [/(^|\.)midjourney\.com$/, "Midjourney"], [/(^|\.)runwayml\.com$/, "Runway"], [/(^|\.)elevenlabs\.io$/, "ElevenLabs"], [/(^|\.)suno\.com$/, "Suno"],
  [/(^|\.)klingai\.com$/, "Kling"], [/(^|\.)heygen\.com$/, "HeyGen"], [/(^|\.)manus\.im$/, "Manus"], [/(^|\.)ideogram\.ai$/, "Ideogram"],
];
/** The AI a web address belongs to, or "". Both the address a file came from and the page it was saved from are looked at. */
export function aiOfUrls(urls: string[]) {
  for (const u of urls) {
    const host = safe(() => new URL(u).hostname.toLowerCase(), "");
    if (!host) continue;
    const hit = HOSTS.find(([re]) => re.test(host));
    if (hit) return hit[1];
  }
  return "";
}
/** The web addresses a browser stamped on a file when it was downloaded. Windows keeps them in a side note on the file,
 *  the Mac under "Where from", Linux in the file's extra attributes. A file that was not downloaded has none. */
export function stampOf(file: string): string[] {
  if (win) {
    const text = safe(() => fs.readFileSync(file + ":Zone.Identifier", "utf8"), "");
    return [...text.matchAll(/^(?:HostUrl|ReferrerUrl)=(.+)$/gim)].map((m) => m[1].trim());
  }
  if (mac) {
    const text = safe(() => execFileSync("mdls", ["-raw", "-name", "kMDItemWhereFroms", file], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }), "");
    return [...text.matchAll(/"(https?:[^"]+)"/g)].map((m) => m[1]);
  }
  return ["user.xdg.origin.url", "user.xdg.referrer.url"].map((n) => safe(() => execFileSync("getfattr", ["--only-values", "-n", n, file], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }), "").trim()).filter(Boolean);
}
/** The AI a file's own name gives away. */
export function aiOfName(name: string) {
  if (/^gemini[_ -]generated[_ -]/i.test(name)) return "Gemini";
  if (/^(chatgpt[ _-]image|dall[·\- ]?e[ _-]\d|sora[ _-])/i.test(name)) return "ChatGPT";
  if (/^grok[ _-](image|video)/i.test(name)) return "Grok";
  return "";
}

/* ---------- Words a file name shares with a project ---------- */

const STOP = /^(image|picture|photo|screenshot|output|untitled|file|video|clip|export|download|generated|final|copy|document|index|page|temp|result|gemini|chatgpt|claude|codex|project|version|draft|with|from|this|that|your|preview|edit|edited)$/;
export const wordsOf = (t: string) => [...new Set(t.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4 && !STOP.test(w)))];
/** How strongly a file name points at a project: shared words, longer words counting for more. */
export function wordMatch(file: string, project: string) {
  const a = wordsOf(path.basename(file).replace(/\.[a-z0-9]+$/i, "")), b = new Set(wordsOf(project));
  const shared = a.filter((w) => b.has(w));
  return shared.length >= 2 || shared.some((w) => w.length >= 5) ? shared.reduce((n, w) => n + w.length, 0) : 0;
}

/* ---------- Folders that are never moved ---------- */

/** The folders in the home folder that belong to apps: settings, sign-ins, chat records. Nothing in them is moved as a folder. */
function appFolders(h: string) {
  const hidden = ls(h).filter((d) => d.isDirectory() && d.name.startsWith(".")).map((d) => path.join(h, d.name));
  return [...hidden, path.join(h, "AppData"), path.join(h, "Library"), path.join(h, "Application Data")];
}
const MARKS = [".git", "package.json", "pyproject.toml", "Cargo.toml", "go.mod", "requirements.txt", "pom.xml", "Gemfile", "composer.json"];
const hasMark = (dir: string) => MARKS.some((m) => fs.existsSync(path.join(dir, m))) || ls(dir).some((d) => /\.(sln|xcodeproj|blend)$/i.test(d.name));
/** A folder that is an installed, running app: moving it would break its icon and its start-up entry. */
const installedApp = (dir: string) => fs.existsSync(path.join(dir, ".keystone")) || key(dir) === key(process.cwd());
const CLOUD = /[\\/](OneDrive[^\\/]*|Dropbox|Google Drive|GoogleDrive|iCloudDrive|iCloud Drive|Mobile Documents|CloudStorage|pCloud|Box|MEGA)([\\/]|$)/i;
export const cloudOf = (p: string) => (CLOUD.exec(p)?.[1] || "").replace(/^Mobile Documents$|^iCloudDrive$/i, "iCloud Drive");

/** Where the WORKOS folder goes: on the Desktop. Windows sometimes keeps the Desktop inside OneDrive. */
export function destOf(h: string) {
  const picks = [path.join(h, "Desktop"), path.join(h, "OneDrive", "Desktop")];
  return path.join(picks.find(isDir) || picks[0], "WORKOS");
}

/** How many files a folder holds and how much room they take. A very large folder is counted up to a limit and marked "more". */
function weigh(dir: string, cap = 60000) {
  let files = 0, size = 0, last = 0, more = false;
  const walk = (d: string, depth: number) => {
    for (const e of ls(d)) {
      if (files >= cap) { more = true; return; }
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (depth < 24) walk(p, depth + 1); continue; }
      if (!e.isFile()) continue;
      const st = stat(p); if (!st) continue;
      files++; size += st.size;
      if (!/[\\/](node_modules|\.git)[\\/]/.test(p) && st.mtimeMs > last) last = st.mtimeMs;
    }
  };
  walk(dir, 0);
  return { files, size, last: Math.round(last), more };
}

export type ScanOptions = { home?: string; now?: number; roots?: Root[]; sessions?: Session[]; dest?: string; stamps?: (file: string) => string[] };

/** Looks at the computer and writes the list of what would go where. Reads only. */
export function scan(opts: ScanOptions = {}): Scan {
  const real = !opts.home, h = path.resolve(opts.home || os.homedir()), now = opts.now || Date.now();
  const dest = opts.dest || destOf(h), stamps = opts.stamps || stampOf, notes: string[] = [];
  const apps = appFolders(h), inApp = (p: string) => apps.some((a) => inside(a, p));
  const tmp = real ? path.resolve(os.tmpdir()) : "";

  // 1. Where each AI worked: its own records name the folders, and the requests made there.
  const roots0 = opts.roots || (real ? findRoots(0) : otherRoots(0, h));
  const sessions = opts.sessions || findSessions(0, h, roots0.map((r) => r.dir));
  const roots: Root[] = [...roots0, ...sessions.map((s) => ({ dir: s.dir, ai: s.ai, at: s.end }))].filter((r) => isDir(r.dir)).map((r) => ({ ...r, dir: path.resolve(r.dir) }));
  const own = roots.filter((r) => r.own);

  // 2. The project each working folder belongs to. A folder inside a code repository belongs to the whole repository.
  const topOf = (dir: string) => {
    if (inApp(dir)) return dir;
    for (let d = dir; d !== path.parse(d).root && d !== h && !sharedPlace(d, h); d = path.dirname(d)) if (fs.existsSync(path.join(d, ".git"))) return d;
    return dir;
  };
  // Too broad to be one project: a drive, a folder right under it, the place where every user's home folder is kept.
  const broad = (d: string) => { const root = path.parse(d).root, up = path.dirname(d); return d === root || up === root || (path.dirname(up) === root && /^(users|home)$/i.test(path.basename(up))) || inside(d, h); };
  const wide = (d: string) => broad(d) || sharedPlace(d, h) || inside(dest, d) || (!!tmp && inside(tmp, d) && !inApp(d)) || /[\\/](node_modules|\.git)([\\/]|$)/.test(d);
  // An AI opened somewhere broad (the home folder, Downloads, its own app folder) still names the files it saves.
  // The folder those files are in, right under a shared folder or the home folder, is taken as the project it worked on.
  const anchor = (file: string) => {
    const rel = path.relative(h, file).split(path.sep);
    if (rel[0] === ".." || path.isAbsolute(rel[0]) || rel[0].startsWith(".")) return "";
    const first = path.join(h, rel[0]);
    if (sharedPlace(first, h)) return rel.length >= 3 ? path.join(first, rel[1]) : "";
    return rel.length >= 2 ? first : "";
  };
  const savedInto = new Map<string, { dir: string; by: Session[] }>();
  for (const s of sessions) {
    if (!wide(path.resolve(s.dir)) && !inApp(s.dir)) continue;
    const hit = new Set<string>();
    for (const f of namedPaths([s], 0, h)) { const c = fs.existsSync(f) && !inApp(f) ? anchor(f) : ""; if (c && !wide(c) && !inApp(c) && isDir(c)) hit.add(c); }
    for (const c of hit) { const e = savedInto.get(key(c)) || { dir: c, by: [] }; e.by.push(s); savedInto.set(key(c), e); }
  }
  let tops = [...new Map([...roots.filter((r) => !r.own).map((r) => topOf(r.dir)), ...[...savedInto.values()].map((e) => e.dir)].filter((d) => !wide(d)).map((d) => [key(d), d])).values()];
  const opened = new Set(roots.filter((r) => !r.own).map((r) => key(topOf(r.dir))));
  // A folder that only holds other projects is not a project itself.
  const holder = (t: string) => (!opened.has(key(t)) && tops.some((o) => o !== t && inside(t, o))) || !hasMark(t) && new Set(tops.filter((o) => o !== t && inside(t, o)).map((o) => path.relative(t, o).split(path.sep)[0])).size >= 2;
  const holders = tops.filter(holder);
  tops = tops.filter((t) => !holders.includes(t));
  // A working folder inside another project moves with it, as one piece.
  tops = tops.filter((t) => !tops.some((o) => o !== t && inside(o, t)));
  if (holders.length) notes.push(`${holders.length} folder${holders.length === 1 ? " holds" : "s hold"} several projects and ${holders.length === 1 ? "is" : "are"} split into them: ${holders.map((x) => path.basename(x)).join(", ")}.`);
  const projectDirOf = (dir: string) => tops.filter((t) => inside(t, dir)).sort((a, b) => b.length - a.length)[0] || "";

  const taken = new Map<string, Set<string>>();
  const unique = (folder: string, name: string) => {
    const used = taken.get(folder) || new Set<string>(); taken.set(folder, used);
    let n = name, i = 2; while (used.has(n.toLowerCase())) n = `${name} ${i++}`;
    used.add(n.toLowerCase()); return n;
  };
  const projects: Project[] = [];
  for (const top of tops) {
    const guessed = !opened.has(key(top)), mine = guessed ? savedInto.get(key(top))?.by || [] : sessions.filter((s) => inside(top, s.dir)), byApp = new Map<string, AiWork>();
    for (const s of mine) {
      const w = byApp.get(s.ai) || { ai: aiFolder(s.ai), app: s.ai, sessions: 0, requests: 0, first: s.start, last: s.end };
      w.sessions++; w.requests += guessed ? 1 : s.turns?.length || 1; w.first = Math.min(w.first, s.start); w.last = Math.max(w.last, s.end); byApp.set(s.ai, w);
    }
    for (const r of roots) if (!r.own && inside(top, r.dir) && !byApp.has(r.ai)) byApp.set(r.ai, { ai: aiFolder(r.ai), app: r.ai, sessions: 0, requests: 0, first: r.at, last: r.at });
    const ais = [...byApp.values()].sort((a, b) => b.requests - a.requests || b.sessions - a.sessions || b.last - a.last);
    if (!ais.length) continue;
    const work = new Map<string, number>(); for (const a of ais) work.set(a.ai, (work.get(a.ai) || 0) + a.requests + a.sessions / 1000);
    const ai = [...work.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const was = path.basename(top), first = mine.slice().sort((a, b) => a.start - b.start).find((s) => topicOf(s.ask));
    const better = saysNothing(was) ? cleanName(topicOf(first?.ask || "")) : "";
    const name = unique(ai, better || cleanName(was) || "Project");
    const w = weigh(top), others = [...new Set(ais.map((a) => a.ai))].filter((x) => x !== ai);
    const kids = ls(top).filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules" && MARKS.some((m) => fs.existsSync(path.join(top, d.name, m)))).length;
    const check = !hasMark(top) && kids >= 2 ? `This folder holds ${kids} separate code projects. Look before it moves as one piece.` : guessed ? "No AI was opened in this folder. It is listed because an AI saved files into it." : "";
    const stays = inApp(top) ? "It is inside the AI app's own folder. The finished files in it are brought out instead." : installedApp(top) ? "It is an installed app that is running from here." : "";
    projects.push({
      id: "p" + (projects.length + 1), name, was, renamed: name !== was, from: top, to: path.join(dest, ai, name, "Project files"), ai, ais,
      files: w.files, size: w.size, more: w.more, last: Math.max(w.last, ...ais.map((a) => a.last)),
      why: `${ais[0].app} ${guessed ? "saved files" : "worked"} here${ais[0].requests && !guessed ? `, ${ais[0].requests} request${ais[0].requests === 1 ? "" : "s"}` : ""}` + (others.length ? `. ${others.join(" and ")} also worked here` : "") + (better ? `. Named after what was asked: "${first?.ask}"` : ""),
      stays, check,
    });
  }
  const projectAt = (dir: string) => { const top = projectDirOf(dir); return top ? projects.find((p) => p.from === top) || null : null; };

  // 3. Loose files: what an AI made that sits outside any project, or inside an AI app's own folders.
  const files: Loose[] = [], seen = new Set<string>(), usedTo = new Set<string>();
  let looked = 0, noSign = 0;
  const place = (to: string) => { let t = to, i = 2; const ext = path.extname(to), stem = to.slice(0, to.length - ext.length); while (usedTo.has(key(t))) t = `${stem} (${i++})${ext}`; usedTo.add(key(t)); return t; };
  const byWords = (file: string, ai: string) => {
    const scored = projects.map((p) => [p, Math.max(wordMatch(file, p.name), wordMatch(file, p.was)) + (p.ais.some((a) => a.ai === ai) ? 0.5 : 0)] as [Project, number]).filter((x) => x[1] >= 1).sort((a, b) => b[1] - a[1]);
    return scored.length && (scored.length === 1 || scored[0][1] > scored[1][1]) ? scored[0][0] : null;
  };
  /** The session of one AI that was open when a file was saved: the AI made it then. */
  const liveThen = (at: number, ai: string) => sessions.filter((s) => aiFolder(s.ai) === ai && (s.turns || [{ start: s.start, end: s.end }]).some((t) => t.start - 60000 <= at && at <= t.end + 120000)).sort((a, b) => b.start - a.start)[0];
  // The file names the AIs gave in their answers. A file whose name none of them ever wrote is not looked up answer by answer.
  const spoken = new Set<string>();
  for (const s of sessions) for (const t of s.turns || []) {
    for (const m of (t.say || "").toLowerCase().matchAll(/[^\s`'"<>|*()\[\]\\/]+\.[a-z0-9]{2,5}(?![a-z0-9])/g)) spoken.add(m[0].replace(/^[^a-z0-9]+/, ""));
    for (const g of t.gave || []) spoken.add((g.split(/[\\/]/).pop() || "").toLowerCase().split(/\s+/).pop() || "");
  }
  const wasNamed = (name: string) => spoken.has(name.toLowerCase().split(/\s+/).pop() || "");
  let stampBudget = win ? Infinity : 1500; // reading the note costs a moment on a Mac and on Linux
  const add = (file: string, ai: string, project: Project | null, sure: Sure, why: string) => {
    const st = stat(file); if (!st || !st.isFile()) return;
    const type = kindOf(path.basename(file)), home2 = project ? path.join(dest, project.ai, project.name) : path.join(dest, ai, "To sort");
    const to = place(project ? path.join(home2, typeFolder(type), path.basename(file)) : path.join(home2, path.basename(file)));
    files.push({ from: file, to, ai, project: project?.name || "", type, size: st.size, at: Math.round(st.mtimeMs), sure: project ? sure : "sort", why, inApp: inApp(file) });
  };
  const judge = (file: string, knownAi = "", knownWhy = "") => {
    const k = key(file); if (seen.has(k)) return; seen.add(k);
    const st = stat(file); if (!st || !st.isFile() || !st.size) return;
    looked++;
    const at = st.mtimeMs, born = Math.min(st.birthtimeMs || at, at), name = path.basename(file);
    // a. An AI named this file in its answer.
    const d = wasNamed(name) ? deliveredBy(file, at, sessions, h) : null;
    if (d) { const ai = aiFolder(d.s.ai); return add(file, ai, projectAt(d.s.dir) || byWords(file, ai), "sure", `${d.s.ai} named this file in its answer`); }
    // b. It sits in an AI app's own folder of things it made.
    if (knownAi) { const s = liveThen(born, knownAi) || liveThen(at, knownAi); const p = (s && projectAt(s.dir)) || byWords(file, knownAi); return add(file, knownAi, p, "likely", knownWhy + (s && p ? `, saved while it worked on ${p.name}` : "")); }
    // c. The browser's note of where it was downloaded from.
    const from = stampBudget-- > 0 ? aiOfUrls(stamps(file)) : "";
    if (from) return add(file, from, byWords(file, from), "likely", `Downloaded from ${from}`);
    // d. Its name.
    const named = aiOfName(name);
    if (named) return add(file, named, byWords(file, named), "likely", `Its name is the one ${named} gives`);
    // e. Saved while an AI was at work, with a name that matches that project.
    const live = sessions.filter((s) => (s.turns || [{ start: s.start, end: s.end }]).some((t) => t.start - 60000 <= born && born <= t.end + 120000));
    for (const s of live) { const p = projectAt(s.dir); if (p && Math.max(wordMatch(file, p.name), wordMatch(file, p.was))) return add(file, aiFolder(s.ai), p, "likely", `Saved while ${s.ai} worked on ${p.name}, and named like it`); }
    noSign++;
  };

  // Files an AI named with their full address, wherever they are.
  for (const f of namedPaths(sessions, 0, h)) if (!projectDirOf(f) && !inside(dest, f) && kindOf(path.basename(f))) judge(f);
  // What an AI app keeps in its own "made here" folders.
  for (const r of own) for (const f of listFiles(r.dir, 0, 3000, 4)) if (f.type !== "code") judge(f.path, aiFolder(r.ai), `${r.ai} keeps what it makes here`);
  // Finished files inside a project that stays in an app folder.
  for (const p of projects.filter((x) => x.stays && inApp(x.from))) for (const f of listFiles(p.from, 0, 3000, 5)) {
    const d = wasNamed(path.basename(f.path)) ? deliveredBy(f.path, f.at, sessions, h) : null; if (!d || seen.has(key(f.path))) continue;
    seen.add(key(f.path)); looked++; add(f.path, p.ai, p, "sure", `${d.s.ai} named this file in its answer`);
  }
  // The shared folders: Desktop, Downloads, Documents, Pictures, Videos, Music, and the home folder itself.
  const skipDir = /^(node_modules|venv|env|__pycache__|site-packages|\$RECYCLE\.BIN|System Volume Information|My Games|Saved Games)$/i;
  let budget = 40000;
  const sweep = (dir: string, depth: number, deep: number) => {
    for (const e of ls(dir)) {
      if (budget <= 0) return;
      if (e.name.startsWith(".") || e.isSymbolicLink()) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < deep && !skipDir.test(e.name) && !inApp(p) && !inside(dest, p) && !tops.some((t) => key(t) === key(p)) && !installedApp(p)) sweep(p, depth + 1, deep); continue; }
      if (!e.isFile()) continue;
      budget--;
      const type = kindOf(e.name);
      if (type && type !== "code" && !/^(desktop\.ini|thumbs\.db)$/i.test(e.name)) judge(p);
    }
  };
  sweep(h, 0, 0);
  for (const name of ["Desktop", "Downloads", "Documents", "Pictures", "Videos", "Movies", "Music", path.join("OneDrive", "Desktop"), path.join("OneDrive", "Documents"), path.join("OneDrive", "Pictures")]) if (isDir(path.join(h, name))) sweep(path.join(h, name), 0, 3);
  if (budget <= 0) notes.push("The shared folders hold more files than one scan looks at. The rest are looked at on the next scan.");

  // 4. The count per AI.
  const names = [...new Set([...projects.map((p) => p.ai), ...files.map((f) => f.ai)])];
  const ais = names.map((name) => ({
    name, apps: [...new Set([...projects.flatMap((p) => p.ais.filter((a) => a.ai === name).map((a) => a.app)), ...own.filter((r) => aiFolder(r.ai) === name).map((r) => r.ai)])],
    projects: projects.filter((p) => p.ai === name).length, files: files.filter((f) => f.ai === name).length,
  })).sort((a, b) => b.projects - a.projects || b.files - a.files);
  const cloud = cloudOf(dest);
  if (cloud) notes.push(`The Desktop on this computer is kept in ${cloud}. Everything in WORKOS would be uploaded there too.`);
  const inCloud = projects.filter((p) => !p.stays && cloudOf(p.from));
  if (inCloud.length) notes.push(`${inCloud.length} project${inCloud.length === 1 ? " is" : "s are"} in a cloud folder. Moving ${inCloud.length === 1 ? "it" : "them"} out removes ${inCloud.length === 1 ? "it" : "them"} from your other devices: ${inCloud.map((p) => p.name).join(", ")}.`);
  projects.sort((a, b) => a.ai.localeCompare(b.ai) || b.last - a.last);
  files.sort((a, b) => a.ai.localeCompare(b.ai) || a.project.localeCompare(b.project) || b.at - a.at);
  return { v: 1, at: now, home: h, dest, cloud, ais, projects, files, looked, noSign, notes };
}

/* ---------- The list in plain words ---------- */

const sizeText = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : n >= 1e6 ? Math.round(n / 1e6) + " MB" : n >= 1e3 ? Math.round(n / 1e3) + " KB" : n + " B");
const day = (t: number) => (t ? new Date(t).toISOString().slice(0, 10) : "");
export function summaryOf(s: Scan) {
  const moving = s.projects.filter((p) => !p.stays), eye = s.files.filter((f) => f.sure !== "sure").length + s.projects.filter((p) => p.renamed || p.check).length;
  return `${s.ais.length} AI${s.ais.length === 1 ? "" : "s"}, ${s.projects.length} project${s.projects.length === 1 ? "" : "s"} (${moving.length} would move), ${s.files.length} loose file${s.files.length === 1 ? "" : "s"}, ${eye} need your eye. ${s.noSign} other file${s.noSign === 1 ? "" : "s"} showed no sign of an AI and stay untouched.`;
}
/** The whole list as a page a person can read. Paths are shown from the home folder, as "~". */
export function reportOf(s: Scan) {
  const short = (p: string) => (inside(s.home, p) ? path.join("~", path.relative(s.home, p)) : p), out: string[] = [];
  out.push("# WorkOS scan", "", `Looked at on ${day(s.at)}. Nothing was moved.`, "", summaryOf(s), "", `WORKOS would be at \`${short(s.dest)}\`.`, "");
  for (const n of s.notes) out.push(`- ${n}`);
  if (s.notes.length) out.push("");
  for (const a of s.ais) {
    out.push(`## ${a.name}`, "", `${a.projects} project${a.projects === 1 ? "" : "s"}, ${a.files} loose file${a.files === 1 ? "" : "s"}${a.apps.length ? `. Found through: ${a.apps.join(", ")}` : ""}.`, "");
    const ps = s.projects.filter((p) => p.ai === a.name);
    if (ps.length) {
      out.push("| Project | Is now at | Size | Last used | Worked on by | What happens |", "| --- | --- | --- | --- | --- | --- |");
      for (const p of ps) out.push(`| ${p.name}${p.renamed ? ` (was \`${p.was}\`)` : ""} | \`${short(p.from)}\` | ${p.files}${p.more ? "+" : ""} files, ${sizeText(p.size)} | ${day(p.last)} | ${p.ais.map((x) => `${x.app} (${x.requests})`).join(", ")} | ${p.stays ? "Stays. " + p.stays : "Moves to `" + short(p.to) + "`" + (p.check ? ". " + p.check : "")} |`);
      out.push("");
    }
    const fs2 = s.files.filter((f) => f.ai === a.name);
    if (fs2.length) {
      out.push("| File | Is now in | Goes to | How sure | Why |", "| --- | --- | --- | --- | --- |");
      for (const f of fs2.slice(0, 400)) out.push(`| ${path.basename(f.from)} | \`${short(path.dirname(f.from))}\` | ${f.project ? `${f.project} / ${typeFolder(f.type)}` : "To sort"} | ${f.sure === "sure" ? "Sure" : f.sure === "likely" ? "Likely" : "AI known, project not"} | ${f.why} |`);
      if (fs2.length > 400) out.push(`| … and ${fs2.length - 400} more | | | | |`);
      out.push("");
    }
  }
  return out.join("\n");
}
