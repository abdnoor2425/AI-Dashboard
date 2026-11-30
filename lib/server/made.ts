// AI made: what was saved, in the last 14 days, inside the project folders your AI apps worked in on this computer.
// The folder list comes from each app's own record of where it was opened (Claude Code, Codex, Gemini CLI, Cursor).
// From those records the dashboard takes the folder path and, unless the owner switched it off, the first request of each session,
// so every file can say what it was made for. The rest of a conversation is never read, and nothing leaves this computer.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DAY } from "../rand.ts";

const win = process.platform === "win32", mac = process.platform === "darwin";
const home = () => os.homedir();
const safe = <T,>(fn: () => T, or: T): T => { try { return fn(); } catch { return or; } };
const ls = (dir: string) => safe(() => fs.readdirSync(dir, { withFileTypes: true }), [] as fs.Dirent[]);
const mtime = (p: string) => safe(() => fs.statSync(p).mtimeMs, 0);

// The field that says which folder an AI app was opened in. Each app has its own name for it.
const CWD = /"(?:cwd|workdir|working_dir|working_directory|workingDirectory|workingDir|project_path|projectPath|project_dir|projectDir|project_root|projectRoot|workspace_path|workspacePath|workspace_root|workspaceRoot|workspace_dir|workspaceDir)"\s*:\s*"((?:[^"\\]|\\.)+)"/;
export const cwdIn = (text: string) => { const m = CWD.exec(text); return m ? safe(() => JSON.parse('"' + m[1] + '"') as string, "") : ""; };
/** Looks through a session record for the one field that says which folder the app was opened in, and stops there.
 *  Nothing else in the record is kept or shown. */
function head(file: string, max = 6 * 1024 * 1024) {
  return safe(() => {
    const fd = fs.openSync(file, "r");
    try {
      const size = 262144, b = Buffer.alloc(size); let pos = 0, tail = "";
      while (pos < max) {
        const n = fs.readSync(fd, b, 0, size, pos); if (!n) break;
        const text = tail + b.subarray(0, n).toString("utf8"), hit = cwdIn(text);
        if (hit) return `"cwd":${JSON.stringify(hit)}`;
        tail = text.slice(-600); pos += n;
      }
      return "";
    } finally { fs.closeSync(fd); }
  }, "");
}

export type Root = { dir: string; ai: string; at: number };

function claudeRoots(since: number): Root[] {
  const out: Root[] = [], base = path.join(home(), ".claude", "projects");
  // Claude Code keeps a list of the folders it was opened in, and names each session folder after the path.
  const listed = safe(() => Object.keys(JSON.parse(fs.readFileSync(path.join(home(), ".claude.json"), "utf8")).projects || {}), [] as string[]);
  const byName = new Map(listed.map((p) => [p.replace(/[^a-zA-Z0-9]/g, "-"), p]));
  for (const d of ls(base)) {
    if (!d.isDirectory()) continue;
    const known = byName.get(d.name);
    if (known) { const at = Math.max(0, ...ls(path.join(base, d.name)).filter((x) => x.name.endsWith(".jsonl")).map((x) => mtime(path.join(base, d.name, x.name)))); if (at >= since) out.push({ dir: known, ai: "Claude Code", at }); continue; }
    const files = ls(path.join(base, d.name)).filter((f) => f.isFile() && f.name.endsWith(".jsonl")).map((f) => path.join(base, d.name, f.name)).map((f) => [f, mtime(f)] as [string, number]).sort((a, b) => b[1] - a[1]);
    if (!files.length || files[0][1] < since) continue;
    const dir = cwdIn(head(files[0][0]));
    if (dir) out.push({ dir, ai: "Claude Code", at: files[0][1] });
  }
  return out;
}
function codexRoots(since: number): Root[] {
  const out: Root[] = [], base = path.join(process.env.CODEX_HOME || path.join(home(), ".codex"), "sessions");
  const walk = (dir: string, depth: number) => {
    for (const d of ls(dir)) {
      const p = path.join(dir, d.name);
      if (d.isDirectory() && depth < 4) walk(p, depth + 1);
      else if (d.isFile() && d.name.endsWith(".jsonl")) { const at = mtime(p); if (at >= since) { const dir2 = cwdIn(head(p)); if (dir2) out.push({ dir: dir2, ai: "Codex", at }); } }
    }
  };
  walk(base, 0);
  return out;
}
function cursorRoots(since: number): Root[] {
  const base = win ? path.join(process.env.APPDATA || path.join(home(), "AppData", "Roaming"), "Cursor") : mac ? path.join(home(), "Library", "Application Support", "Cursor") : path.join(home(), ".config", "Cursor");
  const out: Root[] = [], store = path.join(base, "User", "workspaceStorage");
  for (const d of ls(store)) {
    const file = path.join(store, d.name, "workspace.json"), at = Math.max(mtime(path.join(store, d.name)), mtime(file));
    if (at < since) continue;
    const folder = safe(() => JSON.parse(fs.readFileSync(file, "utf8")).folder as string, "");
    if (!folder || !folder.startsWith("file://")) continue;
    const dir = safe(() => { let p = decodeURIComponent(new URL(folder).pathname); if (win) p = p.replace(/^\/([a-zA-Z]:)/, "$1").replace(/\//g, "\\"); return p; }, "");
    if (dir) out.push({ dir, ai: "Cursor", at });
  }
  return out;
}
/** Gemini CLI names its notes folder after a fingerprint of the project path, so it can only confirm folders found another way,
 *  plus any listed in its own project list. */
function geminiRoots(since: number, known: Root[]): Root[] {
  const out: Root[] = [], base = path.join(home(), ".gemini");
  const list = safe(() => JSON.parse(fs.readFileSync(path.join(base, "projects.json"), "utf8")).projects, null as any);
  const dirs = new Set<string>([...known.map((r) => r.dir), ...(list && typeof list === "object" ? Object.keys(list) : [])]);
  for (const dir of dirs) {
    const at = mtime(path.join(base, "tmp", crypto.createHash("sha256").update(dir).digest("hex")));
    if (at >= since) out.push({ dir, ai: "Gemini CLI", at });
  }
  return out;
}

/** Hermes, Grok, Muse Code and any other command-line AI: each keeps session records in its own folder in the home folder.
 *  The newest records are looked through for the one field that names the project folder. Nothing else in them is kept.
 *  Folders where the app saves what it makes (pictures, videos, documents) are taken as they are. */
const OTHER_AIS: [string, string][] = [["Hermes", ".hermes"], ["Grok", ".grok"], ["Muse Code", ".muse"], ["Muse Code", path.join(".local", "share", "muse")], ["Muse Code", path.join(".config", "muse")], ["Gemini CLI", ".gemini"], ["Codex", ".codex"]];
const MADE_HERE = ["outputs", "output", "artifacts", "generated", "generated_images", "images", "media", "videos", "exports", "workspace", "scratch", path.join("cache", "scratch"), path.join("cache", "images"), path.join("cache", "media")];
export function otherRoots(since: number, h = home()): Root[] {
  const out: Root[] = [];
  for (const [ai, folder] of OTHER_AIS) {
    const base = ai === "Codex" && process.env.CODEX_HOME ? process.env.CODEX_HOME : path.join(h, folder);
    if (!safe(() => fs.statSync(base).isDirectory(), false)) continue;
    const records: [string, number][] = []; let seen = 0;
    const walk = (dir: string, depth: number) => {
      for (const d of ls(dir)) {
        if (seen > 6000) return;
        const p = path.join(dir, d.name);
        if (d.isDirectory()) { if (depth < 5 && !/^(node_modules|venv|\.venv|site-packages|bin|lib|skills|plugins|extensions|backups|logs?)$/i.test(d.name)) walk(p, depth + 1); continue; }
        if (!d.isFile() || !/\.(jsonl|json|ndjson)$/i.test(d.name)) continue;
        seen++; const at = mtime(p); if (at >= since) records.push([p, at]);
      }
    };
    walk(base, 0);
    for (const [file, at] of records.sort((a, b) => b[1] - a[1]).slice(0, 200)) { const dir = cwdIn(head(file, 1024 * 1024)); if (dir && path.isAbsolute(dir)) out.push({ dir, ai, at }); }
    for (const sub of MADE_HERE) { const dir = path.join(base, sub), at = mtime(dir); if (at && safe(() => fs.statSync(dir).isDirectory(), false)) out.push({ dir, ai, at: Math.max(at, since) }); }
  }
  return out;
}

/** Folders that are too broad to be one project, or that are not the owner's work. */
function tooWide(dir: string) {
  const d = path.resolve(dir), h = path.resolve(home());
  if (d === h || d === path.parse(d).root || path.dirname(d) === path.parse(d).root) return true;
  const rel = path.relative(h, d).split(path.sep)[0].toLowerCase();
  if (!path.relative(h, d).includes(path.sep) && ["desktop", "documents", "downloads", "pictures", "videos", "movies", "music", "onedrive", "library", "appdata"].includes(rel)) return true;
  return d.startsWith(os.tmpdir()) || /[\\/](node_modules|\.git|\.cache|AppData|Library[\\/]Caches)([\\/]|$)/i.test(d);
}

/** Every project folder an AI app was used in since `since`, newest first, one row per folder and AI. */
export function findRoots(since: number): Root[] {
  const found = [...claudeRoots(since), ...codexRoots(since), ...cursorRoots(since), ...otherRoots(since)];
  const all = [...found, ...geminiRoots(since, found)].filter((r) => !tooWide(r.dir) && safe(() => fs.statSync(r.dir).isDirectory(), false));
  const best = new Map<string, Root>();
  for (const r of all) { const k = r.ai + "|" + path.resolve(r.dir); const o = best.get(k); if (!o || o.at < r.at) best.set(k, { ...r, dir: path.resolve(r.dir) }); }
  return [...best.values()].sort((a, b) => b.at - a.at).slice(0, 60);
}

/* ---------- What a file was made for: the first request of the AI session that was open in its folder at the time ---------- */

export type Session = { ai: string; dir: string; start: number; end: number; ask: string };
const tidy = (t: string) => t.replace(/```[\s\S]*?(```|$)/g, " ").replace(/\s+/g, " ").trim();
/** True for text an app adds by itself around a request: settings, reminders, command wrappers. */
const machine = (t: string) => /^\s*[<\[{]|^(caveat:|you are |system:|# ?(agents|claude|context)\b)/i.test(t);
function textOf(c: any): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((x) => (typeof x === "string" ? x : x && typeof x.text === "string" && (!x.type || /text/.test(x.type)) ? x.text : "")).filter((t) => t && !machine(t)).join(" ");
  return c && typeof c.text === "string" ? c.text : "";
}
/** The person's own words in one line of a session record, whichever AI app wrote it. Empty when the line is not a request. */
export function askOf(o: any): string {
  if (!o || typeof o !== "object" || o.isMeta || o.isSidechain) return "";
  const m = o.message && typeof o.message === "object" ? o.message : o.payload && typeof o.payload === "object" ? o.payload : o;
  const role = m.role || o.role || (o.type === "user" || m.type === "user_message" || m.type === "user" ? "user" : "");
  if (role !== "user" && role !== "human") return "";
  const t = tidy(textOf(m.content ?? m.message ?? m.text ?? m.prompt ?? m.input ?? ""));
  return t && !machine(t) ? t : "";
}
/** One session record: when it began and the first thing the person asked. Only the start of the file is looked at. */
export function readSession(file: string, max = 1024 * 1024): { start: number; ask: string; dir: string } {
  const text = safe(() => { const fd = fs.openSync(file, "r"); try { const b = Buffer.alloc(max), n = fs.readSync(fd, b, 0, max, 0); return b.subarray(0, n).toString("utf8"); } finally { fs.closeSync(fd); } }, "");
  let start = 0, ask = "";
  const look = (o: any) => { if (!start) { const t = Date.parse(o?.timestamp || o?.payload?.timestamp || o?.created_at || ""); if (Number.isFinite(t)) start = t; } if (!ask) ask = askOf(o); };
  const whole = text.trimStart().startsWith("[") || (text.trimStart().startsWith("{") && !/\}\s*\n\s*\{/.test(text.slice(0, 4000))) ? safe(() => JSON.parse(text), null as any) : null;
  if (whole) { const list = Array.isArray(whole) ? whole : whole.messages || whole.history || whole.turns || whole.items || [whole]; if (Array.isArray(list)) for (const o of list.slice(0, 400)) { look(o); if (ask && start) break; } if (!start) look(whole); }
  else for (const line of text.split("\n")) { if (line.length < 2) continue; const o = safe(() => JSON.parse(line), null as any); if (!o) continue; look(o); if (ask && start) break; }
  const st = safe(() => fs.statSync(file), null as fs.Stats | null);
  if (!start && st) start = Math.min(st.birthtimeMs || st.mtimeMs, st.mtimeMs);
  const one = ask.split(/(?<=[.!?])\s/)[0] || ask;
  return { start, ask: (one.length > 150 ? one.slice(0, 148).replace(/\s+\S*$/, "") + "…" : one).replace(/[.\s]+$/, ""), dir: cwdIn(text.slice(0, 400000)) };
}
/** The AI sessions of the last days, with the folder each was opened in. */
export function findSessions(since: number, h = home()): Session[] {
  const out: Session[] = [], files: [string, string, string][] = []; // [file, ai, known folder]
  const listed = safe(() => Object.keys(JSON.parse(fs.readFileSync(path.join(h, ".claude.json"), "utf8")).projects || {}), [] as string[]);
  const byName = new Map(listed.map((p) => [p.replace(/[^a-zA-Z0-9]/g, "-"), p]));
  const base = path.join(h, ".claude", "projects");
  for (const d of ls(base)) if (d.isDirectory()) for (const f of ls(path.join(base, d.name))) if (f.isFile() && f.name.endsWith(".jsonl")) files.push([path.join(base, d.name, f.name), "Claude Code", byName.get(d.name) || ""]);
  const walk = (dir: string, ai: string, depth: number, n = { v: 0 }) => {
    for (const d of ls(dir)) {
      if (n.v > 4000) return;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) { if (depth < 5 && !/^(node_modules|venv|\.venv|site-packages|bin|lib|skills|plugins|extensions|backups|logs?|cache)$/i.test(d.name)) walk(p, ai, depth + 1, n); }
      else if (d.isFile() && /\.(jsonl|ndjson|json)$/i.test(d.name)) { n.v++; files.push([p, ai, ""]); }
    }
  };
  walk(path.join(process.env.CODEX_HOME || path.join(h, ".codex"), "sessions"), "Codex", 0);
  for (const [ai, folder] of OTHER_AIS) if (ai !== "Codex") walk(path.join(h, folder), ai, 0);
  const fresh = files.map(([f, ai, dir]) => [f, ai, dir, mtime(f)] as [string, string, string, number]).filter((x) => x[3] >= since).sort((a, b) => b[3] - a[3]).slice(0, 500);
  for (const [file, ai, known, end] of fresh) {
    const r = readSession(file), dir = known || r.dir;
    if (r.ask && dir && path.isAbsolute(dir)) out.push({ ai, dir: path.resolve(dir), start: r.start || end, end, ask: r.ask });
  }
  return out;
}
const inside = (parent: string, child: string) => { const r = path.relative(parent, child); return !r.startsWith("..") && !path.isAbsolute(r); };
/** The session a file most likely came from: one open in its folder while the file was saved, else the last one there before it. */
export function sessionFor(file: string, at: number, sessions: Session[]): Session | null {
  const near = sessions.filter((x) => inside(x.dir, file));
  const live = near.filter((x) => x.start - 2 * 60000 <= at && at <= x.end + 10 * 60000).sort((a, b) => b.dir.length - a.dir.length || b.start - a.start)[0];
  return live || near.filter((x) => x.end <= at && at - x.end < 36 * 3600000).sort((a, b) => b.end - a.end)[0] || null;
}

const TYPES: [string, RegExp][] = [
  ["image", /\.(png|jpe?g|webp|gif|svg|avif)$/i], ["video", /\.(mp4|mov|webm|m4v)$/i], ["site", /\.html?$/i],
  ["doc", /\.(md|mdx|pdf|docx?|pptx?|xlsx?|csv|txt|rtf)$/i], ["code", /\.(tsx?|jsx?|mjs|cjs|py|rb|go|rs|java|kt|swift|php|cs|css|scss|sql|sh|ps1|json|ya?ml|toml|vue|svelte|ipynb)$/i],
];
export const typeOf = (name: string) => TYPES.find(([, re]) => re.test(name))?.[0] || "";
const SKIP = /^(node_modules|dist|build|out|target|vendor|venv|env|__pycache__|coverage|tmp|temp|cache|logs?|Pods|DerivedData|bower_components|site-packages)$/i;
const DULL = /^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|tsconfig.*\.json|next-env\.d\.ts|thumbs\.db|desktop\.ini)$|\.(min\.(js|css)|map|log|lock|d\.ts)$/i;
/** Files that belong to the code of a project even though they are text or pictures: its notes for developers, its icons. */
const PART_OF_CODE = /^(readme|changelog|changes|history|license|licence|contributing|code_of_conduct|security|agents|claude|gemini|install|requirements|robots|todo|notice|authors)(\.[a-z0-9.]+)?$|^(favicon|apple-touch-icon|sprite|icon-?\d*|logo\d+)\b.*\.(png|svg|ico|webp|jpe?g)$/i;
export const idOf = (file: string) => "m" + crypto.createHash("sha1").update(file).digest("hex").slice(0, 14);
const KIND_WORD: Record<string, string> = { image: "Picture", video: "Video", doc: "Document", site: "Web page", code: "Code" };
/** A name a person can read, from the file's own name: "q4_launch-hero_v2.png" becomes "Q4 launch hero v2".
 *  A name that says nothing (a number, a code, "image") becomes what the file is and where it belongs: "Picture for Northline movers". */
export function nameOf(file: string, type: string, project: string) {
  const base = path.basename(file).replace(/\.[a-z0-9]+$/i, "");
  const words = base.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
  const real = words.replace(/\b(img|image|picture|photo|screenshot|screen shot|output|untitled|file|video|clip|export|download|generated|final|copy|new|document|doc|index|page|temp|tmp|result|out)\b/gi, "").replace(/\b[0-9a-f]{6,}\b/gi, "").replace(/[\d\s()]+/g, "");
  if (real.length < 3) return `${KIND_WORD[type] || "File"} for ${project}`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Files changed in one folder since `since`. Hidden folders, installs and build output are skipped. */
export function listFiles(root: string, since: number, cap = 1500) {
  const out: { path: string; at: number; size: number; type: string }[] = [];
  let seen = 0;
  const walk = (dir: string, depth: number) => {
    for (const d of ls(dir)) {
      if (seen > 20000 || out.length >= cap) return;
      if (d.name.startsWith(".") || d.isSymbolicLink()) continue;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) { if (depth < 6 && !SKIP.test(d.name)) walk(p, depth + 1); continue; }
      if (!d.isFile()) continue;
      seen++;
      const type = typeOf(d.name);
      if (!type || DULL.test(d.name)) continue;
      const st = safe(() => fs.statSync(p), null as fs.Stats | null);
      if (st && st.mtimeMs >= since && st.size > 0) out.push({ path: p, at: Math.round(st.mtimeMs), size: st.size, type });
    }
  };
  walk(root, 0);
  return out;
}

const pretty = (dir: string) => { const n = path.basename(dir).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim(); return n ? n.charAt(0).toUpperCase() + n.slice(1) : dir; };

/** The whole look: find the folders and list what was made. A thing a person would open (a picture, a video, a document, a web page)
 *  is one item, with a readable name and what it was made for. Code is not listed file by file: each project gets one line. */
export function scanMade(now: number, rootsIn?: Root[], sessionsIn?: Session[] | false) {
  const since = now - 14 * DAY, roots = rootsIn || findRoots(since);
  // `false` means the owner switched "Made for" off: no session is opened at all.
  const sessions = sessionsIn === false ? [] : sessionsIn || (rootsIn ? [] : findSessions(since - DAY));
  const byDir = new Map<string, Root[]>();
  for (const r of roots) byDir.set(r.dir, [...(byDir.get(r.dir) || []), r]);
  // A folder inside another found folder is listed once, under the deeper one.
  const dirs = [...byDir.keys()].sort((a, b) => b.length - a.length), taken = new Set<string>(), items: any[] = [];
  const projects = new Map<string, { name: string; ai: Set<string>; dir: string; code: number; codeAt: number; made: number }>();
  for (const dir of dirs) {
    const ais = byDir.get(dir)!.sort((a, b) => b.at - a.at).map((r) => r.ai), ai = ais[0];
    // A folder with no project file of its own is a shelf of projects: each folder inside it is listed under its own name.
    const shelf = ![".git", "package.json", "pyproject.toml", "Cargo.toml", "go.mod", "CLAUDE.md", "AGENTS.md", "GEMINI.md"].some((m) => fs.existsSync(path.join(dir, m)));
    for (const f of listFiles(dir, since)) {
      if (taken.has(f.path)) continue;
      taken.add(f.path);
      const first = path.relative(dir, f.path).split(path.sep), home2 = shelf && first.length > 1 ? path.join(dir, first[0]) : dir;
      const p = projects.get(home2) || { name: pretty(home2), ai: new Set<string>(), dir: home2, code: 0, codeAt: 0, made: 0 };
      for (const a of ais) p.ai.add(a); projects.set(home2, p);
      const file = path.basename(f.path);
      // Code, a project's own notes and icons, and tiny pictures are part of building it, not something made to be looked at.
      if (f.type === "code" || PART_OF_CODE.test(file) || (f.type === "image" && f.size < 3000)) { p.code++; p.codeAt = Math.max(p.codeAt, Math.min(f.at, now)); continue; }
      const from = sessionFor(f.path, f.at, sessions);
      p.made++;
      items.push({ id: idOf(f.path), title: nameOf(f.path, f.type, p.name), file, type: f.type, ai: from?.ai || ai, project: p.name, path: f.path, at: Math.min(f.at, now), size: f.size, ...(from ? { why: from.ask } : {}) });
    }
  }
  const media = items.filter((x) => x.type === "image" || x.type === "video").sort((a, b) => b.at - a.at).slice(0, 500);
  const rest = items.filter((x) => x.type !== "image" && x.type !== "video").sort((a, b) => b.at - a.at).slice(0, 500);
  return {
    when: now, why: sessionsIn !== false, items: [...media, ...rest].sort((a, b) => b.at - a.at),
    code: [...projects.values()].filter((p) => p.code > 0).map((p) => ({ project: p.name, ai: [...p.ai].join(" and "), files: p.code, at: p.codeAt, dir: p.dir })).sort((a, b) => b.at - a.at).slice(0, 60),
    roots: [...projects.values()].map((p) => ({ name: p.name, ai: [...p.ai].join(" and "), dir: p.dir })),
  };
}

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", avif: "image/avif" };
const VIDEO: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm" };
/** A video from the list, so it can be played where it is listed. Only files the scan found. */
export function videoFile(made: any, id: string) {
  const it = (made?.items || []).find((x: any) => x.id === id && x.type === "video");
  const type = it && VIDEO[path.extname(it.path).slice(1).toLowerCase()];
  const st = it && safe(() => fs.statSync(it.path), null as fs.Stats | null);
  return type && st && st.isFile() ? { path: it.path as string, type, size: st.size } : null;
}
/** The first lines of a listed document or web page, as plain words, so it can be recognised without opening it. */
export function peekText(made: any, id: string) {
  const it = (made?.items || []).find((x: any) => x.id === id && (x.type === "doc" || x.type === "site"));
  if (!it || !/\.(md|mdx|txt|csv|html?)$/i.test(it.path)) return null;
  const raw = safe(() => { const fd = fs.openSync(it.path, "r"); try { const b = Buffer.alloc(24000), n = fs.readSync(fd, b, 0, 24000, 0); return b.subarray(0, n).toString("utf8"); } finally { fs.closeSync(fd); } }, "");
  const text = /\.html?$/i.test(it.path) ? raw.replace(/<(script|style|head)[\s\S]*?(<\/\1>|$)/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&[a-z#0-9]+;/gi, " ") : raw;
  return text.replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*/g, "\n").trim().slice(0, 900);
}
/** A picture from the list, for its thumbnail. Only files the scan found, only pictures, and only up to 20 MB. */
export function readPicture(made: any, id: string) {
  const it = (made?.items || []).find((x: any) => x.id === id && x.type === "image");
  if (!it) return null;
  const type = MIME[path.extname(it.path).slice(1).toLowerCase()];
  const st = safe(() => fs.statSync(it.path), null as fs.Stats | null);
  if (!type || !st || !st.isFile() || st.size > 20 * 1024 * 1024) return null;
  return safe(() => ({ type, data: fs.readFileSync(it.path) }), null as { type: string; data: Buffer } | null);
}

/** Kinds of file that are safe to hand to the computer's default app. Anything that could run as a program opens its folder instead. */
const OPENABLE = /\.(png|jpe?g|webp|gif|avif|mp4|mov|webm|m4v|pdf|md|txt|csv|docx?|pptx?|xlsx?|html?)$/i;
const start = (cmd: string, args: string[]) => new Promise<void>((resolve) => { const c = execFile(cmd, args, { windowsHide: false }, () => resolve()); c.on("error", () => resolve()); setTimeout(resolve, 1500); });

/** Hands one file to the computer: its own app for a document or picture, its folder for anything else. */
export async function openPath(file0: string, how: string) {
  const file = how === "file" && OPENABLE.test(file0);
  if (win) await start("explorer.exe", file ? [file0] : ["/select," + file0]);
  else if (mac) await start("open", file ? [file0] : ["-R", file0]);
  else await start("xdg-open", [file ? file0 : path.dirname(file0)]);
  return { ok: true, opened: file ? "file" : "folder", note: how === "file" && !file ? "This kind of file opens in its folder, so nothing runs by accident." : "" };
}

/** Opens the folder of a project whose code was changed. Only folders the scan found. */
export async function openCode(made: any, project: string) {
  const c = (made?.code || []).find((x: any) => x.project === project);
  if (!c || !fs.existsSync(c.dir)) throw new Error("That folder is no longer in the list. Look again to refresh it.");
  if (win) await start("explorer.exe", [c.dir]); else if (mac) await start("open", [c.dir]); else await start("xdg-open", [c.dir]);
  return { ok: true, opened: "folder", note: "" };
}

/** Opens a found file, or shows it in its folder. Returns what happened in words. */
export async function openMade(made: any, id: string, how: string) {
  const it = (made?.items || []).find((x: any) => x.id === id);
  if (!it) throw new Error("That file is no longer in the list. Look again to refresh it.");
  if (!fs.existsSync(it.path)) throw new Error("That file has been moved or deleted since the last look.");
  return openPath(it.path, how);
}
