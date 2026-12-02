// AI made: what was saved, in the last 14 days, inside the project folders your AI apps worked in on this computer.
// The folder list comes from each app's own record of where it was opened: Claude Code, Codex, Gemini CLI, Cursor, the Claude desktop app,
// Grok, Hermes and Muse Code.
// From those records the dashboard takes the folder path and, unless the owner switched it off, each request and the AI's closing answer to it.
// A file is listed only when the AI named it in that closing answer: that is what was handed over, not what was made along the way.
// The steps in between are counted, never kept, and nothing leaves this computer.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { DAY } from "../rand.ts";

const win = process.platform === "win32", mac = process.platform === "darwin";
const home = () => os.homedir();
const safe = <T,>(fn: () => T, or: T): T => { try { return fn(); } catch { return or; } };
const ls = (dir: string) => safe(() => fs.readdirSync(dir, { withFileTypes: true }), [] as fs.Dirent[]);
const mtime = (p: string) => safe(() => fs.statSync(p).mtimeMs, 0);

// The field that says which folder an AI app was opened in. Each app has its own name for it.
const CWD = /"(?:cwd|workdir|working_dir|working_directory|workingDirectory|workingDir|project_path|projectPath|project_dir|projectDir|project_root|projectRoot|workspace_path|workspacePath|workspace_root|workspaceRoot|workspace_dir|workspaceDir|userSelectedFolders|selectedFolders|folders)"\s*:\s*\[?\s*"((?:[^"\\]|\\.)+)"/;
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

export type Root = { dir: string; ai: string; at: number; own?: boolean };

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
const DESKTOP = ["local-agent-mode-sessions", "claude-code-sessions"].flatMap((f) => [path.join("Library", "Application Support", "Claude", f), path.join("AppData", "Roaming", "Claude", f), path.join(".config", "Claude", f)]);
const OTHER_AIS: [string, string][] = [...DESKTOP.map((d) => ["Claude desktop app", d] as [string, string]), ["Hermes", ".hermes"], ["Grok", ".grok"], ["Muse Code", ".muse"], ["Muse Code", path.join(".local", "share", "muse")], ["Muse Code", path.join(".config", "muse")], ["Gemini CLI", ".gemini"], ["Codex", ".codex"]];
const MADE_HERE = ["outputs", "output", "artifacts", "generated", "generated_images", "images", "media", "videos", "exports", "workspace", "scratch", path.join("cache", "scratch"), path.join("cache", "images"), path.join("cache", "media")];
const NOT_AN_AI = /^\.(claude|codex|gemini|grok|hermes|muse|cursor|cache|config|local|npm|nvm|ssh|aws|azure|gnupg|docker|kube|vscode.*|git.*|keystone|trash|android|gradle|m2|cargo|rustup|pyenv|conda|ollama|mozilla|thunderbird|dropbox|oh-my-zsh|zsh.*|bash.*|pki|dotnet|nuget|expo|yarn|pnpm.*|bun|deno|java|ivy2|sbt|terraform.*|minikube|jupyter|ipython|matplotlib|keras|nltk.*|streamlit|wine|steam|var|password-store)$/i;
/** An AI app the dashboard has no name for yet: a hidden folder in the home folder that keeps sessions or chats, the way these apps do.
 *  It is read like the others, and shown under the folder's own name. */
export function newAis(h = home()): [string, string][] {
  const out: [string, string][] = [];
  for (const d of ls(h)) {
    if (!d.isDirectory() || !d.name.startsWith(".") || d.name.length < 4 || NOT_AN_AI.test(d.name)) continue;
    if (!ls(path.join(h, d.name)).some((x) => x.isDirectory() && /^(sessions|conversations|chats|transcripts|history)$/i.test(x.name))) continue;
    const n = d.name.slice(1).replace(/[-_]+/g, " ").trim();
    out.push([n.charAt(0).toUpperCase() + n.slice(1), d.name]);
    if (out.length >= 8) break;
  }
  return out;
}
export function otherRoots(since: number, h = home()): Root[] {
  const out: Root[] = [];
  for (const [ai, folder] of [...OTHER_AIS, ...newAis(h)]) {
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
    // The desktop app keeps what it makes in an "outputs" folder inside each of its sessions.
    if (ai === "Claude desktop app") {
      const deep = (dir: string, depth: number) => { for (const d of ls(dir)) { if (!d.isDirectory() || d.name === "node_modules") continue; const p = path.join(dir, d.name); if (/^(outputs?|artifacts|uploads)$/i.test(d.name)) { const at = mtime(p); if (at >= since) out.push({ dir: p, ai, at, own: true }); } else if (depth < 4) deep(p, depth + 1); } };
      deep(base, 0);
    }
    for (const [file, at] of records.sort((a, b) => b[1] - a[1]).slice(0, 200)) { const dir = cwdIn(head(file, 1024 * 1024)); if (dir && path.isAbsolute(dir)) out.push({ dir, ai, at }); }
    for (const sub of MADE_HERE) { const dir = path.join(base, sub), at = mtime(dir); if (at && safe(() => fs.statSync(dir).isDirectory(), false)) out.push({ dir, ai, at: Math.max(at, since), own: true }); }
  }
  return out;
}

/** The home folder and the big shared folders in it. An AI opened there is not in one project, so only the files saved
 *  while it was open there are listed, never the whole folder. */
const PLACES = ["desktop", "documents", "downloads", "pictures", "videos", "movies", "music"];
export function sharedPlace(dir: string, h = home()) {
  const rel = path.relative(path.resolve(h), path.resolve(dir));
  return rel === "" || (!rel.includes(path.sep) && PLACES.includes(rel.toLowerCase()));
}
/** Folders that are too broad to be one project, or that are not the owner's work. */
function tooWide(dir: string) {
  const d = path.resolve(dir), h = path.resolve(home());
  // The Claude desktop app gives each task a workspace inside its own settings folder. That is where its work is.
  if (/[\\/]Claude[\\/]scratch-workspaces[\\/]/i.test(d + path.sep)) return false;
  if (d === h || d === path.parse(d).root || path.dirname(d) === path.parse(d).root) return true;
  const rel = path.relative(h, d).split(path.sep)[0].toLowerCase();
  if (!path.relative(h, d).includes(path.sep) && ["desktop", "documents", "downloads", "pictures", "videos", "movies", "music", "onedrive", "library", "appdata"].includes(rel)) return true;
  return d.startsWith(os.tmpdir()) || /[\\/](node_modules|\.git|\.cache|AppData|Library[\\/]Caches)([\\/]|$)/i.test(d);
}

/** Every project folder an AI app was used in since `since`, newest first, one row per folder and AI. */
export function findRoots(since: number): Root[] {
  const found = [...claudeRoots(since), ...codexRoots(since), ...cursorRoots(since), ...otherRoots(since)];
  const all = [...found, ...geminiRoots(since, found)].filter((r) => (r.own || !tooWide(r.dir)) && safe(() => fs.statSync(r.dir).isDirectory(), false));
  const best = new Map<string, Root>();
  for (const r of all) { const k = r.ai + "|" + path.resolve(r.dir); const o = best.get(k); if (!o || o.at < r.at) best.set(k, { ...r, dir: path.resolve(r.dir) }); }
  return [...best.values()].sort((a, b) => b.at - a.at).slice(0, 200);
}

/* ---------- What a file was made for: the first request of the AI session that was open in its folder at the time ---------- */

/** One request and what came back: when it was asked, when the AI finished, its closing words, and how many steps it took. */
export type Turn = { start: number; end: number; ask: string; say: string; steps: number; gave?: string[] };
export type Session = { ai: string; dir: string; start: number; end: number; ask: string; turns?: Turn[] };
const tidy = (t: string) => t.replace(/```[\s\S]*?(```|$)/g, " ").replace(/\s+/g, " ").trim();
/** True for text an app adds by itself around a request: settings, reminders, command wrappers. */
const machine = (t: string) => /^\s*[<\[{]|^(caveat:|you are |system:|this session is being continued|# ?(agents|claude|context)\b)/i.test(t);
const plain = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
/** The person's own words out of the wrapping an app puts around them. A request sent from a phone, a desktop app or another session
 *  arrives inside an envelope; a reminder the app adds by itself is cut away. Text with no wrapping comes back as it was. */
export function unwrap(t: string): string {
  if (!/^\s*</.test(t)) return t;
  const msgs = [...t.matchAll(/<message\b([^>]*)>([\s\S]*?)<\/message>/g)].filter((m) => !/\bfrom="/.test(m[1]) || /\bfrom="(human|user)"/.test(m[1]));
  const asked = msgs.filter((m) => /\btrigger="true"/.test(m[1]));
  let own = (asked.length ? asked : msgs).map((m) => m[2]);
  if (!own.length) own = [...t.matchAll(/<cited\b[^>]*\bauthor="user"[^>]*>([\s\S]*?)<\/cited>/g)].map((m) => m[1]);
  if (!own.length) own = [...t.matchAll(/<note>([\s\S]*?)<\/note>/g)].map((m) => m[1]);
  if (own.length) return plain(own.join(" ")).trim();
  return t.replace(/<(system-reminder|task-notification|system-note)\b[\s\S]*?<\/\1>/g, " ").trim();
}
function textOf(c: any): string {
  if (typeof c === "string") return unwrap(c);
  if (Array.isArray(c)) return c.map((x) => (typeof x === "string" ? x : x && typeof x.text === "string" && (!x.type || /text/.test(x.type)) ? x.text : "")).map(unwrap).filter((t) => t && !machine(t)).join(" ");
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
/** The AI's own words in one line of a session record. File names inside code marks are kept, since that is where an AI names what it made. */
export function sayOf(o: any): string {
  if (!o || typeof o !== "object" || o.isSidechain) return "";
  const m = o.message && typeof o.message === "object" ? o.message : o.payload && typeof o.payload === "object" ? o.payload : o;
  if (m.type === "agent_message" && typeof m.message === "string") return m.message.replace(/\s+/g, " ").trim();
  const role = m.role || o.role || (/^(assistant|gemini|model)$/.test(String(o.type)) || /^(assistant|gemini|model)$/.test(String(m.type)) ? "assistant" : "");
  if (role !== "assistant" && role !== "model") return "";
  const c = m.content ?? m.text ?? "";
  const t = typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (typeof x === "string" ? x : x && typeof x.text === "string" && (!x.type || /text/.test(x.type)) ? x.text : "")).filter(Boolean).join(" ") : "";
  return t.replace(/\s+/g, " ").trim();
}
/** How many things the AI did in one line of a session record: commands run, files written. Only counted. */
function stepsOf(o: any): number {
  const m = o?.message && typeof o.message === "object" ? o.message : o?.payload && typeof o.payload === "object" ? o.payload : o;
  if (!m || typeof m !== "object") return 0;
  if (Array.isArray(m.content)) { const n = m.content.filter((x: any) => x && x.type === "tool_use").length; if (n) return n; }
  if (Array.isArray(m.toolCalls)) return m.toolCalls.length;
  return /^(function_call|local_shell_call|custom_tool_call|tool_call)$/.test(String(m.type)) ? 1 : 0;
}
/** The files an AI handed to the person with a tool made for that: sending a file, publishing a page, attaching to a message.
 *  Only the file names are taken. */
export function gaveOf(o: any): string[] {
  const m = o?.message && typeof o.message === "object" ? o.message : o;
  if (!m || !Array.isArray(m.content)) return [];
  const out: string[] = [], take = (v: any) => { if (typeof v === "string") { if (v.length < 600 && /\.[A-Za-z0-9]{2,5}$/.test(v) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) out.push(v); } else if (Array.isArray(v)) v.slice(0, 40).forEach(take); else if (v && typeof v === "object") take(v.path ?? v.file_path ?? v.ref ?? v.file); };
  for (const x of m.content) {
    if (!x || x.type !== "tool_use" || !x.input || typeof x.input !== "object" || !/senduserfile|send_file|present_files|artifact|post_message|share_file|attach/i.test(String(x.name))) continue;
    for (const k of ["file_path", "file_paths", "path", "paths", "files", "attached_outputs", "attachments"]) take(x.input[k]);
  }
  return out;
}
/** Every request of one session with the AI's closing answer to it. What the AI did in between is counted, not kept. */
export function readTurns(file: string, max = 48 * 1024 * 1024, far = 640 * 1024 * 1024): { dir: string; turns: Turn[] } {
  const st = safe(() => fs.statSync(file), null as fs.Stats | null);
  const text = safe(() => { const fd = fs.openSync(file, "r"); try { const len = Math.min(max, st?.size || 0), b = Buffer.alloc(len), n = fs.readSync(fd, b, 0, len, 0); return b.subarray(0, n).toString("utf8"); } finally { fs.closeSync(fd); } }, "");
  const long = (st?.size || 0) > max;
  const turns: Turn[] = []; let cur: Turn | null = null, last = 0;
  const look = (o: any) => {
    const t = Date.parse(o?.timestamp || o?.payload?.timestamp || o?.created_at || ""); if (Number.isFinite(t)) last = t;
    const ask = askOf(o);
    if (ask) {
      if (cur && cur.ask === ask.slice(0, 1200) && !cur.say && !cur.steps) return; // the same request, written twice by the app
      cur = { start: last, end: last, ask: ask.slice(0, 1200), say: "", steps: 0 }; turns.push(cur); return;
    }
    if (!cur) return;
    const say = sayOf(o); if (say) cur.say = say.slice(0, 4000);
    const gave = gaveOf(o); if (gave.length) cur.gave = [...new Set([...(cur.gave || []), ...gave])].slice(0, 60);
    cur.steps += stepsOf(o); if (last > cur.end) cur.end = last;
  };
  const head = text.trimStart(), whole = head.startsWith("[") || (head.startsWith("{") && !/\}\s*\n\s*\{/.test(text.slice(0, 4000))) ? safe(() => JSON.parse(text), null as any) : null;
  if (whole) { const list = Array.isArray(whole) ? whole : whole.messages || whole.history || whole.turns || whole.items || [whole]; if (Array.isArray(list)) for (const o of list.slice(0, 20000)) look(o); }
  else {
    const one = (line: string) => {
      // What a command printed back is never a request or an answer, and can be very long: it is passed over unread.
      if (line.length < 2 || line.length > 400000 || (line.includes('"tool_use_id"') && !line.includes('"tool_use"'))) return;
      const o = safe(() => JSON.parse(line), null as any); if (o) look(o);
    };
    if (!long) for (const line of text.split("\n")) one(line);
    // A long session is read to its end a piece at a time, so what was handed over late in it is not missed.
    else safe(() => {
      const fd = fs.openSync(file, "r"), buf = Buffer.alloc(4 * 1024 * 1024), dec = new StringDecoder("utf8");
      try {
        let rest = "", skip = false, pos = 0, n = 0;
        while (pos < far && (n = fs.readSync(fd, buf, 0, Math.min(buf.length, far - pos), pos)) > 0) {
          pos += n;
          const parts = (rest + dec.write(buf.subarray(0, n))).split("\n"); rest = parts.pop() || "";
          for (let i = 0; i < parts.length; i++) { if (skip && i === 0) { skip = false; continue; } one(parts[i]); }
          if (rest.length > 400000) { rest = ""; skip = true; } // a line too long to matter: dropped up to its end
        }
        if (!skip) one(rest);
      } finally { fs.closeSync(fd); }
      return 0;
    }, 0);
  }
  const born = st ? Math.min(st.birthtimeMs || st.mtimeMs, st.mtimeMs) : 0, end = st?.mtimeMs || last;
  for (const t of turns) { if (!t.start) t.start = born; if (t.end < t.start) t.end = t.start; }
  if (turns.length) turns[turns.length - 1].end = Math.max(turns[turns.length - 1].end, end);
  return { dir: cwdIn(text.slice(0, 400000)), turns };
}
const firstLine = (ask: string) => { const one = ask.split(/(?<=[.!?])\s/)[0] || ask; return (one.length > 150 ? one.slice(0, 148).replace(/\s+\S*$/, "") + "…" : one).replace(/[.\s]+$/, ""); };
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
export function findSessions(since: number, h = home(), knownDirs: string[] = []): Session[] {
  const print = new Map(knownDirs.map((d) => [crypto.createHash("sha256").update(d).digest("hex"), d]));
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
  for (const [ai, folder] of [...OTHER_AIS, ...newAis(h)]) if (ai !== "Codex") walk(path.join(h, folder), ai, 0);
  const fresh = files.map(([f, ai, dir]) => [f, ai, dir, mtime(f)] as [string, string, string, number]).filter((x) => x[3] >= since).sort((a, b) => b[3] - a[3]).slice(0, 1500);
  let budget = 1500 * 1024 * 1024; // the newest sessions are read first, and a very long history stops here
  for (const [file, ai, known, end] of fresh) {
    if (budget <= 0) break;
    budget -= Math.min(640 * 1024 * 1024, safe(() => fs.statSync(file).size, 0));
    // Gemini CLI keeps a session under a fingerprint of the project path, not the path itself.
    const mark = /[\\/]tmp[\\/]([0-9a-f]{64})[\\/]/.exec(file);
    const r = readTurns(file), dir = known || r.dir || (mark && print.get(mark[1])) || "";
    if (r.turns.length && dir && path.isAbsolute(dir)) out.push({ ai, dir: path.resolve(dir), start: r.turns[0].start || end, end, ask: firstLine(r.turns[0].ask), turns: r.turns });
  }
  return out;
}
const inside = (parent: string, child: string) => { const r = path.relative(parent, child); return !r.startsWith("..") && !path.isAbsolute(r); };
/** The session a file most likely came from: one open in its folder while the file was saved, else the last one there before it. */
export function sessionFor(file: string, at: number, sessions: Session[]): Session | null { return sessionHow(file, at, sessions)?.s || null; }
/** The same, and whether the session was open at that moment ("live") or had ended shortly before ("after"). */
export function sessionHow(file: string, at: number, sessions: Session[]): { s: Session; how: "live" | "after" } | null {
  const near = sessions.filter((x) => inside(x.dir, file));
  const live = near.filter((x) => x.start - 2 * 60000 <= at && at <= x.end + 10 * 60000).sort((a, b) => b.dir.length - a.dir.length || b.start - a.start)[0];
  if (live) return { s: live, how: "live" };
  const after = near.filter((x) => x.end <= at && at - x.end < 36 * 3600000).sort((a, b) => b.end - a.end)[0];
  return after ? { s: after, how: "after" } : null;
}

const lowOf = new WeakMap<Turn, string>();
const low = (t: Turn) => { let v = lowOf.get(t); if (v == null) { v = t.say.toLowerCase().replace(/\\/g, "/"); lowOf.set(t, v); } return v; };
/** The request a file was the answer to: the AI named the file in its closing words, and the file was saved after that request began.
 *  A file the AI made along the way and never handed over has no such request. */
export function deliveredBy(file: string, at: number, sessions: Session[], h = home()): { s: Session; t: Turn } | null {
  const base = path.basename(file).toLowerCase(), full = file.toLowerCase().replace(/\\/g, "/"), short = inside(h, file) ? "~/" + path.relative(h, file).toLowerCase().replace(/\\/g, "/") : "";
  let best: { s: Session; t: Turn } | null = null;
  for (const s of sessions) {
    if (!s.turns) continue;
    const near = inside(s.dir, file);
    for (const t of s.turns) {
      if ((!t.say && !t.gave) || t.start - 2 * 60000 > at) continue;
      const said = low(t), sent = !!t.gave && t.gave.some((g) => path.resolve(s.dir, g.split(/[\\/]/).join(path.sep)).toLowerCase().replace(/\\/g, "/") === full);
      if (!sent && !(near ? said.includes(base) : said.includes(full) || (short && said.includes(short)))) continue;
      if (!best || t.start > best.t.start) best = { s, t };
    }
  }
  return best;
}
/** Files an AI named by their full path in a closing answer, wherever they are: a picture saved to the Desktop, say. */
export function namedPaths(sessions: Session[], since: number, h = home()): string[] {
  const out = new Set<string>();
  for (const s of sessions) for (const t of s.turns || []) {
    if (t.end < since) continue;
    if (s.dir) for (const g of t.gave || []) if (out.size < 2000) out.add(path.resolve(s.dir, g.split(/[\\/]/).join(path.sep)));
    if (!t.say) continue;
    for (const m of t.say.matchAll(/(?<![\w.\-~:\\/])(?:~|[A-Za-z]:)?[\\/][^\s`'"<>|*)\]]+\.[A-Za-z0-9]{2,5}/g)) {
      let p = m[0].replace(/[.,;:]+$/, ""); if (p.startsWith("~")) p = path.join(h, p.slice(1));
      if (path.isAbsolute(p) && out.size < 2000) out.add(path.resolve(p));
    }
    // A file named from the folder the AI was working in: a link target or a name in code marks.
    if (s.dir) for (const m of t.say.matchAll(/\]\(<?([^)\s>]+)>?\)|`([^`\n]{3,240})`/g)) {
      let p = (m[1] || m[2]).replace(/[#?].*$/, "").replace(/:\d+(?::\d+)?$/, "");
      if (!/\.[A-Za-z0-9]{2,5}$/.test(p) || /^[a-z][a-z0-9+.-]*:\/\//i.test(p) || /^(~|[A-Za-z]:|[\\/])/.test(p) || /[*<>|"]/.test(p)) continue;
      p = safe(() => decodeURIComponent(p), p);
      if (out.size < 2000) out.add(path.resolve(s.dir, p.split(/[\\/]/).join(path.sep)));
    }
  }
  return [...out];
}

/** What was saved out of the Gemini app. It keeps its chats in the Google account and nothing readable on this computer,
 *  so its pictures and videos are known only by the name it gives them when they are saved. */
export function geminiSaved(since: number, h = home()) {
  const out: { path: string; type: string; ai: string; at: number; born: number; size: number }[] = [];
  for (const place of ["Downloads", "Desktop", "Pictures", "Documents", "Videos", "Movies"]) for (const d of ls(path.join(h, place))) {
    const ai = !d.isFile() ? "" : /^gemini[_ -]generated[_ -]/i.test(d.name) ? "Gemini app" : /^(chatgpt image|dall[·\- ]?e[ _-]\d)/i.test(d.name) ? "ChatGPT" : "";
    if (!ai) continue;
    const p = path.join(h, place, d.name), st = safe(() => fs.statSync(p), null as fs.Stats | null), type = typeOf(d.name);
    if (!st || !st.size || st.mtimeMs < since || !type || type === "code") continue;
    out.push({ path: p, type, ai, at: Math.round(st.mtimeMs), born: Math.round(Math.min(st.birthtimeMs || st.mtimeMs, st.mtimeMs)), size: st.size });
  }
  return out;
}
const TYPES: [string, RegExp][] = [
  ["image", /\.(png|jpe?g|webp|gif|svg|avif|bmp|heic|tiff?|psd)$/i], ["video", /\.(mp4|mov|webm|m4v|mkv|avi)$/i], ["audio", /\.(mp3|wav|m4a|aac|ogg|flac)$/i], ["site", /\.html?$/i],
  ["doc", /\.(md|mdx|pdf|docx?|pptx?|xlsx?|csv|txt|rtf|key|pages|numbers|odt|ods|odp|epub|tex)$/i], ["code", /\.(tsx?|jsx?|mjs|cjs|py|rb|go|rs|java|kt|swift|php|cs|css|scss|sql|sh|ps1|json|ya?ml|toml|vue|svelte|ipynb)$/i],
];
export const typeOf = (name: string) => TYPES.find(([, re]) => re.test(name))?.[0] || "";
const SKIP = /^(node_modules|dist|build|out|target|vendor|venv|env|__pycache__|coverage|tmp|temp|cache|logs?|Pods|DerivedData|bower_components|site-packages)$/i;
const DULL = /^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|tsconfig.*\.json|next-env\.d\.ts|thumbs\.db|desktop\.ini)$|\.(min\.(js|css)|map|log|lock|d\.ts)$/i;
/** Files that belong to the code of a project even though they are text or pictures: its notes for developers, its icons. */
const PART_OF_CODE = /^(readme|changelog|changes|history|license|licence|contributing|code_of_conduct|security|agents|claude|gemini|install|requirements|robots|todo|notice|authors)(\.[a-z0-9.]+)?$|^(favicon|apple-touch-icon|sprite|icon-?\d*|logo\d+)\b.*\.(png|svg|ico|webp|jpe?g)$/i;
export const idOf = (file: string) => "m" + crypto.createHash("sha1").update(file).digest("hex").slice(0, 14);
const KIND_WORD: Record<string, string> = { image: "Picture", video: "Video", audio: "Sound", doc: "Document", site: "Web page", code: "Code" };
/** A name a person can read, from the file's own name: "q4_launch-hero_v2.png" becomes "Q4 launch hero v2".
 *  A name that says nothing (a number, a code, "image") becomes what the file is and where it belongs: "Picture for Northline movers". */
const GENERIC = /\b(img|image|picture|photo|screenshot|screen shot|output|untitled|file|video|clip|export|download|generated|final|copy|new|document|doc|index|page|temp|tmp|result|out|gemini|chatgpt|dall e)\b/gi;
/** True when a word reads like a word: letters only, with vowels among them. A code such as "ayjjejkjndwy" or "x7f3k" does not. */
function reads(w: string) {
  if (!/^[a-z]{3,}$/i.test(w) || /[bcdfghjklmnpqrstvwxz]{5,}/i.test(w)) return false;
  const v = (w.match(/[aeiou]/gi) || []).length / w.length;
  return v >= 0.2 && v <= 0.8;
}
const LEAD = /^(please|pls|kindly|can you|could you|would you|i want you to|i need you to|i want|i need|lets|let's|now|ok|okay|hey|hi|hello|also|and|then|so|but)[,\s]+/i;
const FILLER = /^(amazing|great|good|nice|perfect|awesome|cool|thanks|thank|you|yes|yeah|yep|no|nope|ok|okay|fine|wow|love|it|looks|look|excellent|brilliant|done|sure|right|alright|well|super|fantastic|beautiful|lovely|wonderful|this|that|is|was|so|very|really|much|job|work|one|again|hmm|hm|oh|ah|man|bro|bruh|lol|seems|its|it's|thats|that's|a|the|)$/i;
/** What a request is about, in a few words, to name a thing that has no name of its own. */
export function topicOf(ask: string) {
  let t = String(ask || "").replace(/\s+/g, " ").trim();
  // The first part that says something: "amazing, now make a poster for the launch" is about the poster.
  const parts = t.split(/[.!?;:\n]|, | - /).map((c) => {
    let x = c.trim();
    for (let i = 0; i < 3; i++) x = x.replace(LEAD, "");
    return x.replace(/^(make|create|generate|draw|design|write|build|render|produce|prepare|draft|give me|show me|get me|do|add|put together)\s+(me\s+|us\s+)?((a|an|the|some|my|our|one|two|three|\d+)\s+)?/i, "").trim();
  });
  t = (parts.find((c) => c.length >= 4 && c.split(" ").some((x) => !FILLER.test(x.replace(/[^a-z']/gi, "")))) || "").split(" ").slice(0, 8).join(" ");
  if (t.length > 64) t = t.slice(0, 64).replace(/\s+\S*$/, "");
  for (let i = 0; i < 4; i++) t = t.replace(/[\s,]+(for|the|a|an|of|and|to|in|with|on|at|from|that|which|so|or|by)$/i, "");
  return t.replace(/[\s,]+$/, "").length < 4 ? "" : t.charAt(0).toUpperCase() + t.slice(1);
}
/** The name shown for a thing. A file with a real name keeps it. A file named with a code, a number or a stock word
 *  is named after what was asked for, and failing that after its project. */
export function titleFor(file: string, type: string, project: string, ask = ""): { title: string; topic: boolean } {
  const base = path.basename(file).replace(/\.[a-z0-9]+$/i, "");
  const words = base.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
  const left = words.replace(GENERIC, " ").replace(/\b[0-9a-f]{6,}\b/gi, " ").split(/[\d\s()]+/).filter(Boolean);
  if (left.some(reads) && left.filter(reads).join("").length >= 3 && left.filter(reads).length * 2 >= left.length) return { title: words.charAt(0).toUpperCase() + words.slice(1), topic: false };
  const topic = topicOf(ask);
  return topic ? { title: topic, topic: true } : { title: `${KIND_WORD[type] || "File"} for ${project}`, topic: false };
}
export function nameOf(file: string, type: string, project: string) { return titleFor(file, type, project).title; }

/** Files changed in one folder since `since`. Hidden folders, installs and build output are skipped. */
export function listFiles(root: string, since: number, cap = 4000, deep = 6, skip: RegExp = SKIP) {
  const out: { path: string; at: number; size: number; type: string; born: number }[] = [];
  let seen = 0;
  const walk = (dir: string, depth: number) => {
    for (const d of ls(dir)) {
      if (seen > 20000 || out.length >= cap) return;
      if (d.name.startsWith(".") || d.isSymbolicLink()) continue;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) { if (depth < deep && !skip.test(d.name)) walk(p, depth + 1); continue; }
      if (!d.isFile()) continue;
      seen++;
      const type = typeOf(d.name);
      if (!type || DULL.test(d.name)) continue;
      const st = safe(() => fs.statSync(p), null as fs.Stats | null);
      if (st && st.mtimeMs >= since && st.size > 0) out.push({ path: p, at: Math.round(st.mtimeMs), size: st.size, type, born: Math.round(Math.min(st.birthtimeMs || st.mtimeMs, st.mtimeMs)) });
    }
  };
  walk(root, 0);
  return out;
}

const part = (file: string, from: number, len: number) => safe(() => { const fd = fs.openSync(file, "r"); try { const b = Buffer.alloc(len), n = fs.readSync(fd, b, 0, len, Math.max(0, from)); return b.subarray(0, n); } finally { fs.closeSync(fd); } }, Buffer.alloc(0));
/** How big a picture is, read from the first bytes of the file. */
export function sizeOfPicture(b: Buffer): [number, number] | null {
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString("latin1", 0, 3) === "GIF") return [b.readUInt16LE(6), b.readUInt16LE(8)];
  if (b.toString("latin1", 0, 2) === "BM") return [Math.abs(b.readInt32LE(18)), Math.abs(b.readInt32LE(22))];
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const k = b.toString("latin1", 12, 16);
    if (k === "VP8X") return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (k === "VP8 ") return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (k === "VP8L") { const v = b.readUInt32LE(21); return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)]; }
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}
/** How long a video or sound file runs, in seconds, from the film header an MP4, MOV or M4A file carries. */
export function lengthOf(b: Buffer): number {
  const i = b.indexOf("mvhd", 0, "latin1");
  if (i < 0 || i + 32 > b.length) return 0;
  const v1 = b[i + 4] === 1, scale = b.readUInt32BE(i + (v1 ? 24 : 16)), dur = v1 ? Number(b.readBigUInt64BE(i + 28)) : b.readUInt32BE(i + 20);
  return scale ? Math.round(dur / scale) : 0;
}
/** The plain facts about one made file: picture size, words, pages, running time. Only small reads, and nothing is kept but the numbers. */
export function factsOf(file: string, type: string, size: number) {
  const out: { dims?: string; words?: number; rows?: number; pages?: number; secs?: number } = {};
  if (type === "image") { const d = sizeOfPicture(part(file, 0, 262144)); if (d && d[0] > 0 && d[1] > 0) out.dims = d[0] + " × " + d[1]; }
  else if ((type === "video" || type === "audio") && /\.(mp4|mov|m4v|m4a)$/i.test(file)) { const secs = lengthOf(part(file, 0, 262144)) || lengthOf(part(file, size - 2097152, 2097152)); if (secs) out.secs = secs; }
  else if (/\.(md|mdx|txt|html?|tex|rtf)$/i.test(file) && size <= 2097152) { const t = part(file, 0, size).toString("utf8"); out.words = (( /\.html?$/i.test(file) ? t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ") : t).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length; }
  else if (/\.csv$/i.test(file) && size <= 4194304) out.rows = Math.max(0, part(file, 0, size).toString("utf8").split(/\r?\n/).filter((l) => l.trim()).length - 1);
  else if (/\.pdf$/i.test(file) && size <= 20971520) { const n = (part(file, 0, size).toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length; if (n) out.pages = n; }
  return out;
}

/** True when a folder name is a code and not a name: "V0001", a session id, a row of numbers. */
const codeName = (n: string) => /^[0-9a-f]{8}([-_ ][0-9a-f]{4}){3}[-_ ][0-9a-f]{12}$/i.test(n.trim()) || !n.split(/[^A-Za-z0-9]+/).some((x) => /^[A-Za-z]{2,}$/.test(x));
/** A folder's name as a person would say it. A folder named with a code takes the name of the folder it sits in. */
export const pretty = (dir: string) => {
  let d = dir;
  for (let i = 0; i < 3 && codeName(path.basename(d)); i++) { const up = path.dirname(d); if (up === d || path.resolve(up) === path.resolve(home()) || !path.basename(up)) { d = dir; break; } d = up; }
  if (codeName(path.basename(d))) d = dir;
  const n = path.basename(d).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim(); return n ? n.charAt(0).toUpperCase() + n.slice(1) : dir;
};

/** The whole look: find the folders and list what was made. A thing a person would open (a picture, a video, a document, a web page)
 *  is one item, with a readable name and what it was made for. Code is not listed file by file: each project gets one line. */
export function scanMade(now: number, rootsIn?: Root[], sessionsIn?: Session[] | false) {
  const since = now - 14 * DAY, roots = rootsIn || findRoots(since);
  // `false` means the owner switched "Made for" off: no session is opened at all.
  const sessions = sessionsIn === false ? [] : sessionsIn || (rootsIn ? [] : findSessions(since - DAY, home(), roots.map((r) => r.dir)));
  const sidOf = (x: Session, t?: Turn) => "s" + crypto.createHash("sha1").update(x.ai + "|" + x.dir + "|" + (t ? t.start : x.start)).digest("hex").slice(0, 10);
  // With the requests read, only what an AI handed over in a closing answer is listed. Everything else it saved was working material.
  const final = sessions.some((x) => x.turns), ownDirs = new Set(roots.filter((r) => r.own).map((r) => r.dir));
  let working = 0;
  const handed = (hit: { s: Session; t: Turn }) => ({ why: firstLine(hit.t.ask), prompt: hit.t.ask, said: hit.t.say.slice(0, 700) || (hit.t.gave ? "Sent as a file." : ""), work: pretty(hit.s.dir), sid: sidOf(hit.s, hit.t), sFrom: hit.t.start, sTo: hit.t.end, steps: hit.t.steps, how: "named" });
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
      if (final) {
        const got = deliveredBy(f.path, f.at, sessions);
        // An app's own outputs folder holds what it handed over. Its scratch and cache folders do not.
        const shelfOut = !got && ownDirs.has(dir) && /^(outputs?|artifacts|generated|generated_images|exports|images|media|videos)$/i.test(path.basename(dir));
        if (!got && !shelfOut) { working++; continue; }
        p.made++;
        items.push({ id: idOf(f.path), title: nameOf(f.path, f.type, p.name), file, type: f.type, ai: got?.s.ai || ai, project: p.name, path: f.path, rel: path.dirname(path.relative(home2, f.path)).replace(/^\.$/, ""), at: Math.min(f.at, now), born: Math.min(f.born, now), size: f.size, ...(got ? handed(got) : { how: "own" }) });
        continue;
      }
      const hit = sessionHow(f.path, f.at, sessions), from = hit?.s;
      p.made++;
      items.push({ id: idOf(f.path), title: nameOf(f.path, f.type, p.name), file, type: f.type, ai: from?.ai || ai, project: p.name, path: f.path, rel: path.dirname(path.relative(home2, f.path)).replace(/^\.$/, ""), at: Math.min(f.at, now), born: Math.min(f.born, now), size: f.size,
        ...(from ? { why: from.ask, sid: sidOf(from), sFrom: from.start, sTo: from.end, how: hit!.how } : {}) });
    }
  }
  // An AI opened in the home folder, or in Desktop, Documents or Downloads: only what was saved while it was open there.
  const places = new Map<string, Session[]>();
  for (const x of final ? [] : sessions) if (sharedPlace(x.dir)) places.set(x.dir, [...(places.get(x.dir) || []), x]);
  // A file the AI named by its full path, outside any project: on the Desktop, in Downloads, anywhere.
  for (const file of final ? namedPaths(sessions, since) : []) {
    if (taken.has(file)) continue;
    const st = safe(() => fs.statSync(file), null as fs.Stats | null), type = typeOf(file);
    if (!st || !st.isFile() || !st.size || st.mtimeMs < since || !type || type === "code" || PART_OF_CODE.test(path.basename(file))) continue;
    const got = deliveredBy(file, st.mtimeMs, sessions);
    if (!got) continue;
    taken.add(file);
    const name = pretty(path.dirname(file));
    items.push({ id: idOf(file), title: nameOf(file, type, name), file: path.basename(file), type, ai: got.s.ai, project: name, path: file, rel: "", at: Math.min(Math.round(st.mtimeMs), now), born: Math.min(Math.round(Math.min(st.birthtimeMs || st.mtimeMs, st.mtimeMs)), now), size: st.size, ...handed(got) });
  }
  for (const f of rootsIn ? [] : geminiSaved(since)) {
    if (taken.has(f.path)) continue;
    taken.add(f.path);
    const name = pretty(path.dirname(f.path));
    items.push({ id: idOf(f.path), title: nameOf(f.path, f.type, name), file: path.basename(f.path), type: f.type, ai: f.ai, project: name, path: f.path, rel: "", at: Math.min(f.at, now), born: Math.min(f.born, now), size: f.size, how: "own" });
  }
  for (const [dir, here] of places) {
    const name = path.resolve(dir) === path.resolve(home()) ? "Home folder" : pretty(dir);
    for (const f of listFiles(dir, since, 4000, path.resolve(dir) === path.resolve(home()) ? 1 : 3, /^(node_modules|dist|build|out|target|vendor|venv|env|__pycache__|coverage|tmp|temp|cache|logs?|Pods|DerivedData|bower_components|site-packages|Library|AppData|Applications)$/i)) {
      if (taken.has(f.path) || f.type === "code" || PART_OF_CODE.test(path.basename(f.path)) || (f.type === "image" && f.size < 3000)) continue;
      const from = here.filter((x) => x.start - 2 * 60000 <= f.at && f.at <= x.end + 10 * 60000).sort((a, b) => b.start - a.start)[0];
      if (!from) continue;
      taken.add(f.path);
      items.push({ id: idOf(f.path), title: nameOf(f.path, f.type, name), file: path.basename(f.path), type: f.type, ai: from.ai, project: name, path: f.path, rel: path.dirname(path.relative(dir, f.path)).replace(/^\.$/, ""), at: Math.min(f.at, now), born: Math.min(f.born, now), size: f.size, why: from.ask, sid: sidOf(from), sFrom: from.start, sTo: from.end, how: "live" });
    }
  }
  // A picture an app saved in its own outputs folder was made while it answered some request: that request says what it is.
  if (final) for (const x of items) {
    if (x.how !== "own") continue;
    let hit: { s: Session; t: Turn } | null = null;
    for (const se of sessions) if (se.ai === x.ai) for (const t of se.turns || []) if (t.start - 60000 <= x.at && x.at <= t.end + 2 * 60000 && (!hit || t.start > hit.t.start)) hit = { s: se, t };
    if (hit) Object.assign(x, handed(hit), { how: "during" });
  }
  const nth = new Map<string, number>();
  for (const x of [...items].sort((a, b) => a.at - b.at)) {
    const t = titleFor(x.path, x.type, x.project, x.prompt || x.why || "");
    if (!t.topic) { x.title = t.title; continue; }
    const n = (nth.get(t.title) || 0) + 1; nth.set(t.title, n);
    x.title = n > 1 ? t.title + " " + n : t.title;
  }
  const seenMedia = (x: any) => x.type === "image" || x.type === "video" || x.type === "audio";
  const media = items.filter(seenMedia).sort((a, b) => b.at - a.at).slice(0, 3000);
  const rest = items.filter((x) => !seenMedia(x)).sort((a, b) => b.at - a.at).slice(0, 3000);
  for (const x of [...media, ...rest]) Object.assign(x, factsOf(x.path, x.type, x.size));
  return {
    when: now, v: 3, mode: final ? "final" : "all", working, why: sessionsIn !== false, items: [...media, ...rest].sort((a, b) => b.at - a.at),
    code: [...projects.values()].filter((p) => p.code > 0).map((p) => ({ project: p.name, ai: [...p.ai].join(" and "), files: p.code, at: p.codeAt, dir: p.dir })).sort((a, b) => b.at - a.at).slice(0, 60),
    roots: [...projects.values()].map((p) => ({ name: p.name, ai: [...p.ai].join(" and "), dir: p.dir })),
  };
}

const MIME: Record<string, string> = { bmp: "image/bmp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", avif: "image/avif" };
const VIDEO: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", flac: "audio/flac" };
/** A video from the list, so it can be played where it is listed. Only files the scan found. */
export function videoFile(made: any, id: string) {
  const it = (made?.items || []).find((x: any) => x.id === id && (x.type === "video" || x.type === "audio"));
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
const OPENABLE = /\.(png|jpe?g|webp|gif|avif|bmp|heic|tiff?|mp4|mov|webm|m4v|mkv|avi|mp3|wav|m4a|aac|ogg|flac|pdf|md|txt|csv|docx?|pptx?|xlsx?|html?)$/i;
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
