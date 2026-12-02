// Reviews: the owner's own review site, shown inside the dashboard.
//
// The site is a folder on this computer (the one its owner publishes). The dashboard reads the list of cuts from it,
// plays a cut from the folder itself, and hands a change request to the AI the owner picks. The rules:
//   - the AI never works in the site's folder. It works in a copy, so the current cut stays as it is;
//   - the changed version becomes the site's only when the owner approves it;
//   - what an approved version replaced is kept, and is offered on Computer maintenance to be removed;
//   - nothing goes online until the owner publishes, by the button or by asking their AI.
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { findBin, runBinIn } from "./agents.ts";

export type Cut = { id: string; title: string; note: string; page: string; film: string; playable: boolean; at: number };
export type Status = "working" | "ready" | "failed" | "approved" | "live" | "dropped";
export type Req = {
  id: string; cut: string; title: string; scene: string; time: string; text: string; notes: string[]; ai: string; at: number; status: Status;
  said?: string; error?: string; doneAt?: number; draft?: string; changed?: string[]; gone?: string[]; old?: string; oldBytes?: number;
  approvedAt?: number; publishedAt?: number; main?: string;
};
export type Store = { dir: string; live: string; ai: string; requests: Req[]; publishedAt?: number; publishedUrl?: string; mirror?: boolean; fetchedAt?: number };

const safe = <T,>(fn: () => T, or: T): T => { try { return fn(); } catch { return or; } };
const lst = (p: string) => safe(() => fs.lstatSync(p), null as fs.Stats | null);
const ls = (dir: string) => safe(() => fs.readdirSync(dir, { withFileTypes: true }), [] as fs.Dirent[]);
const within = (parent: string, child: string) => { const r = path.relative(parent, child); return r === "" || (!r.startsWith("..") && !path.isAbsolute(r)); };
const sha = (s: string) => crypto.createHash("sha1").update(s).digest("hex");
const BIG = 8 * 1048576;
/** Folders inside a site that are never copied, compared or served as part of a cut. */
const NOT_SITE = /^(node_modules|\.git|\.next|\.DS_Store|Thumbs\.db)$/;

/* ---------- What the dashboard remembers ---------- */

const fileOf = (home: string) => path.join(home, "reviews.json");
export const draftsOf = (home: string) => path.join(home, "reviews", "drafts");
export const oldOf = (home: string) => path.join(home, "reviews", "old");
const running = new Set<string>();
export function readStore(home: string): Store {
  const s = safe(() => JSON.parse(fs.readFileSync(fileOf(home), "utf8")) as Store, null as any) || {};
  const store: Store = { dir: String(s.dir || ""), live: String(s.live || ""), ai: String(s.ai || ""), requests: Array.isArray(s.requests) ? s.requests : [], publishedAt: s.publishedAt, publishedUrl: s.publishedUrl, mirror: !!s.mirror, fetchedAt: s.fetchedAt };
  // A request that was being worked on when the dashboard closed cannot finish any more.
  let fixed = false;
  for (const r of store.requests) if (r.status === "working" && !running.has(r.id)) { r.status = "failed"; r.error = "The dashboard was closed while the AI worked on this. Send it again."; fixed = true; }
  if (fixed) writeStore(home, store);
  return store;
}
export function writeStore(home: string, s: Store) {
  fs.mkdirSync(home, { recursive: true });
  const tmp = fileOf(home) + ".tmp"; fs.writeFileSync(tmp, JSON.stringify({ ...s, requests: s.requests.slice(0, 200) })); fs.renameSync(tmp, fileOf(home));
}

/* ---------- Finding the site's folder and reading its cuts ---------- */

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&middot;/g, "·").replace(/&[a-z]+;/g, " ").replace(/[▶►]/g, "").replace(/\s+/g, " ").trim();
const isSite = (dir: string) => fs.existsSync(path.join(dir, "index.html"));
const SKIP_HOME = /^(node_modules|Library|AppData|Applications|Program Files.*|Windows|\$.*|snap|go|venv)$/i;

/** A local page a link points to, as a path inside the site, or "" when the link leaves the site. */
function localPage(dir: string, href: string, from = ""): string {
  let h = String(href || "").trim().split("#")[0].split("?")[0];
  if (!h || /^(mailto|tel|javascript|data):/i.test(h)) return "";
  if (/^https?:\/\//i.test(h)) h = safe(() => decodeURIComponent(new URL(h).pathname), ""); // the site's own address: the same page in the folder
  else h = safe(() => decodeURIComponent(h), h);
  if (!h) return "";
  let rel = h.startsWith("/") ? h.slice(1) : path.posix.join(path.posix.dirname(from || "index.html"), h);
  rel = path.posix.normalize(rel).replace(/^(\.\/)+/, "");
  if (!rel || rel.startsWith("..")) return "";
  const full = path.join(dir, rel);
  if (!within(dir, full)) return "";
  const st = lst(full);
  if (st?.isDirectory()) return fs.existsSync(path.join(full, "index.html")) ? path.posix.join(rel, "index.html") : "";
  return st?.isFile() ? rel : "";
}
/** The film inside a watch page: when the page only frames one other local page, that page is the film. */
function filmOf(dir: string, page: string): string {
  let cur = page;
  for (let i = 0; i < 3; i++) {
    const html = safe(() => fs.readFileSync(path.join(dir, cur), "utf8").slice(0, 400000), "");
    if (/<video\b/i.test(html)) return cur;
    const frames = [...html.matchAll(/<iframe\b[^>]*\bsrc=["']?([^"'\s>]+)/gi)].map((m) => localPage(dir, m[1], cur)).filter(Boolean);
    if (frames.length !== 1 || frames[0] === cur) return cur;
    cur = frames[0];
  }
  return cur;
}
/** Every cut the site lists on its front page: its name, the note under it and the page that plays it. */
export function readCuts(dir: string): Cut[] {
  const html = safe(() => fs.readFileSync(path.join(dir, "index.html"), "utf8"), "");
  const out: Cut[] = [], seen = new Set<string>();
  const add = (title: string, note: string, href: string) => {
    title = text(title).slice(0, 90); if (!title) return;
    const page = localPage(dir, href), film = page ? filmOf(dir, page) : "";
    const id = "c" + sha(page || "title:" + title).slice(0, 12);
    if (seen.has(id) || (page && /^index\.html$/i.test(page))) return; seen.add(id);
    out.push({ id, title, note: text(note).slice(0, 200), page, film, playable: !!page, at: page ? Math.round(lst(path.join(dir, film))?.mtimeMs || 0) : 0 });
  };
  const cards = [...html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)].map((m) => m[1]);
  for (const c of cards) add(/<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(c)?.[1] || "", /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(c)?.[1] || "", /<a\b[^>]*\bhref=["']?([^"'\s>]+)/i.exec(c)?.[1] || "");
  if (!cards.length) for (const m of html.matchAll(/<a\b[^>]*\bhref=["']?([^"'\s>]+)[^>]*>([\s\S]*?)<\/a>/gi)) if (localPage(dir, m[1]) && /\.html?$/i.test(localPage(dir, m[1]))) add(m[2], "", m[1]);
  return out;
}
/** The site's address on the internet, when its own front page links to its cuts by full address. */
function liveOf(dir: string): string {
  const html = safe(() => fs.readFileSync(path.join(dir, "index.html"), "utf8"), ""), count = new Map<string, number>();
  for (const m of html.matchAll(/href=["']?(https?:\/\/[^"'\s>]+)/gi)) {
    if (!localPage(dir, m[1])) continue;
    const o = safe(() => new URL(m[1]).origin, ""); if (o) count.set(o, (count.get(o) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

/** Folders in the home folder that look like a published review site: a front page, a publishing mark and cuts to play. */
export function findSites(home = os.homedir()): { dir: string; name: string; cuts: number }[] {
  const out: { dir: string; name: string; cuts: number }[] = [];
  const walk = (dir: string, depth: number) => {
    if (out.length >= 12) return;
    if (isSite(dir) && (fs.existsSync(path.join(dir, ".vercel")) || fs.existsSync(path.join(dir, "vercel.json")))) {
      const cuts = readCuts(dir).filter((c) => c.playable).length;
      if (cuts) { out.push({ dir, name: path.basename(dir), cuts }); return; }
    }
    if (depth >= 4) return;
    for (const d of ls(dir)) if (d.isDirectory() && !d.name.startsWith(".") && !SKIP_HOME.test(d.name)) walk(path.join(dir, d.name), depth + 1);
  };
  walk(home, 0);
  return out.sort((a, b) => b.cuts - a.cuts);
}
export function setSite(home: string, dir0: string): { ok: true } | { error: string } {
  const dir = path.resolve(String(dir0 || "").trim().replace(/^~(?=$|[\\/])/, os.homedir()));
  if (!lst(dir)?.isDirectory()) return { error: "That folder was not found on this computer." };
  if (!isSite(dir)) return { error: "That folder has no front page (index.html), so it is not a site." };
  const s = readStore(home); s.dir = dir; s.live = liveOf(dir) || (s.mirror ? "" : s.live); s.mirror = false; writeStore(home, s);
  loads.delete(path.resolve(home));
  return { ok: true };
}

/* ---------- Connecting by link: the site's address on the internet instead of its folder ---------- */

/** A web address a person pasted, or null when the text is a folder or something else. "my-site.vercel.app" counts too. */
export function linkOf(text0: string): URL | null {
  let t = String(text0 || "").trim();
  if (!t || /^[a-z]:[\\/]/i.test(t) || /^[\\/~.]/.test(t)) return null;
  if (!/^https?:\/\//i.test(t)) { if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i.test(t)) return null; t = "https://" + t; }
  const u = safe(() => new URL(t), null as URL | null);
  return u && /^https?:$/.test(u.protocol) ? u : null;
}
const titlesIn = (html: string) => [...html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)].map((m) => text(/<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(m[1])?.[1] || "")).filter(Boolean);
async function grab(url: string, ms = 20000): Promise<Response> { const c = new AbortController(), t = setTimeout(() => c.abort(), ms); try { return await fetch(url, { signal: c.signal, redirect: "follow" }); } finally { clearTimeout(t); } }

const FILE_EXT = "html?|css|js|mjs|json|svg|png|jpe?g|webp|gif|avif|ico|mp4|m4v|mov|webm|mp3|m4a|wav|ogg|vtt|srt|woff2?|ttf|otf|txt|wasm|pdf";
/** Every address on the same site that a page, a style sheet or a script points to. */
export function refsIn(body: string, kind: "html" | "css" | "js", base: URL): string[] {
  const out = new Set<string>();
  const add = (r: string) => { const u = safe(() => new URL(r.replace(/&amp;/g, "&"), base), null as URL | null); if (u && u.origin === base.origin) { u.hash = ""; u.search = ""; out.add(u.href); } };
  if (kind === "html") for (const m of body.matchAll(/\b(?:href|src|poster|data-src)\s*=\s*["']?([^"'\s>]+)/gi)) if (!/^(mailto|tel|javascript|data|blob|#)/i.test(m[1])) add(m[1]);
  if (kind !== "js") for (const m of body.matchAll(/url\(\s*["']?([^"')\s]+)/gi)) if (!/^data:/i.test(m[1])) add(m[1]);
  if (kind !== "css") for (const m of body.matchAll(new RegExp("[\"'`]((?:\\/|\\.{1,2}\\/)?[A-Za-z0-9_\\-./%]+\\.(?:" + FILE_EXT + "))[\"'`]", "gi"))) add(m[1]);
  return [...out];
}
type Load = { url: string; files: number; bytes: number; state: "loading" | "failed"; error?: string };
const loads = new Map<string, Load>();
export const loadingOf = (home: string) => loads.get(path.resolve(home)) || null;
export const mirrorOf = (home: string, origin: URL) => path.join(home, "reviews", "site", origin.host.replace(/[^a-z0-9.-]/gi, "_"));
/** Fetches the site from its address into the dashboard's own folder: every page it links to, and what those pages use.
 *  `keep` are files an approved change already replaced here; they are not fetched again. */
export async function mirror(root: URL, dest: string, onFile: (bytes: number) => void = () => {}, keep = new Set<string>()): Promise<{ files: number; bytes: number }> {
  const start = new URL("/", root).href, seen = new Set<string>([start]), queue = [start];
  let files = 0, bytes = 0, at = 0;
  const one = async (href: string) => {
    const u = new URL(href);
    let res: Response; try { res = await grab(href, 60000); } catch { return; }
    if (!res.ok || !res.body) return;
    if (new URL(res.url).origin !== root.origin) return;
    const type = String(res.headers.get("content-type") || "").toLowerCase(), isHtml = type.includes("text/html");
    let rel = safe(() => decodeURIComponent(u.pathname), u.pathname).replace(/^\/+/, "");
    if (!rel || rel.endsWith("/")) rel += "index.html"; else if (!path.posix.extname(rel) && isHtml) rel += ".html";
    rel = path.posix.normalize(rel);
    const file = path.join(dest, rel);
    if (rel.startsWith("..") || !within(dest, file) || rel.split("/").some((p) => NOT_SITE.test(p) || p.startsWith(".env") || p === ".vercel")) return;
    const kind = isHtml ? "html" : type.includes("css") ? "css" : /javascript|ecmascript/.test(type) ? "js" : "";
    if (keep.has(rel)) { // an approved version lives here: read the address for its links, but leave the file
      if (kind) for (const r of refsIn(safe(() => fs.readFileSync(file, "utf8"), ""), kind as any, u)) if (!seen.has(r) && seen.size < 4000) { seen.add(r); queue.push(r); }
      await res.body.cancel().catch(() => {}); return;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 1500 * 1048576 || bytes + buf.length > 8192 * 1048576) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".part"; fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file);
    files++; bytes += buf.length; onFile(buf.length);
    if (kind && buf.length < 6 * 1048576) for (const r of refsIn(buf.toString("utf8"), kind as any, u)) if (!seen.has(r) && seen.size < 4000) { seen.add(r); queue.push(r); }
  };
  // Four at a time. The list grows as pages are read, so it is done only when nothing is running and nothing is left.
  let active = 0;
  await new Promise<void>((done) => {
    const pump = () => { while (active < 4 && at < queue.length) { active++; one(queue[at++]).catch(() => {}).finally(() => { active--; pump(); }); } if (!active && at >= queue.length) done(); };
    pump();
  });
  if (!fs.existsSync(path.join(dest, "index.html"))) throw new Error("The link opened, but it has no front page to read.");
  return { files, bytes };
}
function startMirror(home: string, root: URL): Promise<void> {
  const key = path.resolve(home), dest = mirrorOf(home, root), load: Load = { url: root.origin, files: 0, bytes: 0, state: "loading" };
  loads.set(key, load);
  const s0 = readStore(home), keep = new Set<string>();
  if (s0.mirror && path.resolve(s0.dir) === path.resolve(dest)) for (const r of s0.requests) if (r.status === "approved" || r.status === "live") for (const f of r.changed || []) keep.add(f);
  return mirror(root, dest, (n) => { load.files++; load.bytes += n; }, keep).then(() => {
    const s = readStore(home); s.dir = dest; s.live = root.origin; s.mirror = true; s.fetchedAt = Date.now(); writeStore(home, s); loads.delete(key);
  }, (e: any) => { load.state = "failed"; load.error = String(e?.message || e).slice(0, 200); });
}
/** Connects the review site from what the owner pasted: a folder, or the site's link.
 *  With a link, the folder the site is published from is used when it is on this computer, because only that folder can publish.
 *  Otherwise the site is fetched from the link, to watch and change here. */
export async function connect(home: string, input: string, sites = findSites): Promise<{ ok: true; how: "folder" | "matched" | "link"; done?: Promise<void> } | { error: string }> {
  const link = linkOf(input);
  if (!link) {
    if (!/[\\/]/.test(String(input || "")) && !fs.existsSync(String(input || "").trim())) return { error: "That is not a link or a folder. Paste the address you open to watch your cuts, such as https://your-site.vercel.app." };
    const r = setSite(home, input); return "error" in r ? r : { ok: true, how: "folder" };
  }
  let html = "";
  try { const res = await grab(new URL("/", link).href); if (!res.ok) throw new Error(String(res.status)); html = await res.text(); }
  catch { return { error: "That link did not open from this computer. Check the address and that you are online." }; }
  const want = titlesIn(html);
  if (want.length) for (const f of sites()) {
    const have = readCuts(f.dir).map((c) => c.title), same = want.filter((t) => have.includes(t)).length;
    if (same >= Math.max(1, Math.ceil(want.length * 0.6))) { const r = setSite(home, f.dir); if ("ok" in r) { const s = readStore(home); s.live = link.origin; writeStore(home, s); return { ok: true, how: "matched" }; } }
  }
  return { ok: true, how: "link", done: startMirror(home, link) };
}
/** Fetches the linked site again, for new cuts. Approved versions made here are kept. */
export function refresh(home: string): { ok: true; done: Promise<void> } | { error: string } {
  const s = readStore(home), link = s.mirror ? linkOf(s.live) : null;
  if (!link) return { error: "This review site is a folder on this computer, so it is always up to date." };
  if (loadingOf(home)?.state === "loading") return { error: "It is being fetched right now." };
  if (s.requests.some((r) => r.status === "working" || r.status === "ready")) return { error: "A change is open. Approve it or put it aside first, then refresh." };
  return { ok: true, done: startMirror(home, link) };
}

/* ---------- Showing the site from its folder, so a cut plays inside the dashboard ---------- */

const MIME: Record<string, string> = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif", ico: "image/x-icon", mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", vtt: "text/vtt", srt: "text/plain; charset=utf-8", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", txt: "text/plain; charset=utf-8", wasm: "application/wasm", pdf: "application/pdf" };
/** Added to every page the dashboard shows: it tells the dashboard which scene and time the film is at. It changes nothing in the folder. */
export const PROBE = `<script>(function(){if(window.__aidProbe)return;window.__aidProbe=1;var kid=null,kidAt=0;
addEventListener('message',function(e){var d=e.data;if(!d)return;if(d.aidReview&&e.source!==window.parent){kid=d;kidAt=Date.now()}
if(d.aidSeek!=null){var v=document.querySelector('video,audio');if(v){try{v.currentTime=Number(d.aidSeek)||0}catch(_){}}for(var i=0;i<frames.length;i++){try{frames[i].postMessage(d,'*')}catch(_){}}}});
function own(){try{var b=window.__N2&&window.__N2.beats,t=window.__dbg&&window.__dbg.t;if(b&&b.length&&isFinite(t)){var s=b[0];for(var i=0;i<b.length;i++)if(t+.001>=b[i].t0)s=b[i];return{time:t,scene:String(s.n==null?'':s.n)}}}catch(_){}
var v=document.querySelector('video,audio');if(v&&isFinite(v.currentTime))return{time:v.currentTime,scene:''};return null}
setInterval(function(){if(parent===window)return;var s=own()||(kid&&Date.now()-kidAt<2000?kid:null);if(s)parent.postMessage({aidReview:1,time:s.time,scene:s.scene||''},'*')},400)})();</script>`;
const servers = new Map<string, { port: number; server: http.Server }>();
/** Serves one folder to this computer only, and returns the port. Asked again for the same folder, it gives the same port. */
export function serve(dir0: string): Promise<number> {
  const dir = path.resolve(dir0), had = servers.get(dir);
  if (had) return Promise.resolve(had.port);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const end = (code: number, msg: string) => { res.writeHead(code, { "content-type": "text/plain; charset=utf-8" }); res.end(msg); };
      if (req.method !== "GET" && req.method !== "HEAD") return end(405, "Only reading.");
      let rel = safe(() => decodeURIComponent(new URL(req.url || "/", "http://x").pathname), "/");
      let file = path.join(dir, rel);
      if (!within(dir, file) || rel.split("/").some((p) => NOT_SITE.test(p) || p === ".vercel" || p === ".env" || p.startsWith(".env."))) return end(404, "Not found.");
      let st = lst(file);
      if (st?.isDirectory()) { file = path.join(file, "index.html"); st = lst(file); }
      if (!st && !path.extname(file)) { file += ".html"; st = lst(file); } // clean addresses, as the host serves them
      if (!st?.isFile() || !within(safe(() => fs.realpathSync(dir), dir), safe(() => fs.realpathSync(file), ""))) return end(404, "Not found.");
      const type = MIME[path.extname(file).slice(1).toLowerCase()] || "application/octet-stream";
      const head: Record<string, string | number> = { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" };
      if (type.startsWith("text/html")) {
        const html = safe(() => fs.readFileSync(file, "utf8"), ""), at = html.search(/<\/body>/i);
        const body = Buffer.from(at >= 0 ? html.slice(0, at) + PROBE + html.slice(at) : html + PROBE);
        res.writeHead(200, { ...head, "content-length": body.length }); return res.end(req.method === "HEAD" ? undefined : body);
      }
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
      if (m && (m[1] || m[2])) { // a film is fetched in pieces, so it can be scrubbed
        const from = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2])), to = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
        if (from > to || from >= st.size) { res.writeHead(416, { "content-range": `bytes */${st.size}` }); return res.end(); }
        res.writeHead(206, { ...head, "accept-ranges": "bytes", "content-range": `bytes ${from}-${to}/${st.size}`, "content-length": to - from + 1 });
        if (req.method === "HEAD") return res.end();
        return fs.createReadStream(file, { start: from, end: to }).on("error", () => res.destroy()).pipe(res);
      }
      res.writeHead(200, { ...head, "accept-ranges": "bytes", "content-length": st.size });
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => { const port = (server.address() as any).port; server.unref(); servers.set(dir, { port, server }); resolve(port); });
  });
}
export function stopServing(dir: string) { const s = servers.get(path.resolve(dir)); if (s) { s.server.close(); servers.delete(path.resolve(dir)); } }

/* ---------- A copy for the AI to work in ---------- */

function filesOf(dir: string): Map<string, fs.Stats> {
  const out = new Map<string, fs.Stats>(), stack = [""];
  while (stack.length && out.size < 60000) {
    const rel = stack.pop()!;
    for (const d of ls(path.join(dir, rel))) {
      if (NOT_SITE.test(d.name)) continue;
      const r = rel ? rel + "/" + d.name : d.name, st = lst(path.join(dir, r));
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) stack.push(r); else if (st.isFile()) out.set(r, st);
    }
  }
  return out;
}
const MEDIA = /\.(mp4|m4v|mov|webm|mkv|mp3|m4a|wav|ogg|flac|png|jpe?g|webp|gif|avif|pdf|zip|woff2?|ttf|otf)$/i;
/** Copies the site for the AI. A large film is not doubled on disk where the computer can share it; it still counts as a file of its own. */
export function makeDraft(site: string, draft: string) {
  fs.mkdirSync(draft, { recursive: true });
  for (const [rel, st] of filesOf(site)) {
    const from = path.join(site, rel), to = path.join(draft, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    // Only a finished film, sound or picture may share its place on disk with the original. A page or script the AI may edit is always its own file.
    if (st.size >= BIG && MEDIA.test(rel)) { try { fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE_FORCE); } catch { try { fs.linkSync(from, to); continue; } catch { fs.copyFileSync(from, to); } } }
    else fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE);
    safe(() => fs.utimesSync(to, st.atime, st.mtime), undefined);
  }
}
const sameBytes = (a: string, b: string) => safe(() => fs.readFileSync(a).equals(fs.readFileSync(b)), false);
/** What the copy has that the site does not: files that are new or differ, and files that were taken away. */
export function compare(site: string, draft: string): { changed: string[]; gone: string[] } {
  const a = filesOf(site), b = filesOf(draft), changed: string[] = [], gone: string[] = [];
  for (const [rel, st] of b) {
    if (rel.startsWith(".vercel/")) continue;
    const was = a.get(rel);
    if (!was || was.size !== st.size) { changed.push(rel); continue; }
    if (was.ino === st.ino && was.dev === st.dev && was.ino !== 0 && st.nlink > 1) continue; // the very same file
    if (st.size < BIG ? !sameBytes(path.join(site, rel), path.join(draft, rel)) : Math.abs(was.mtimeMs - st.mtimeMs) > 2000) changed.push(rel);
  }
  for (const rel of a.keys()) if (!b.has(rel) && !rel.startsWith(".vercel/")) gone.push(rel);
  return { changed: changed.sort(), gone: gone.sort() };
}

/* ---------- Handing a request to the AI ---------- */

export type RunAi = (ai: string, prompt: string, cwd: string) => Promise<string>;
const AI_BIN: Record<string, string> = { "Claude Code": "claude", Codex: "codex", "Gemini CLI": "gemini", Grok: "grok", Hermes: "hermes", "Muse Code": "muse" };
export const REVIEW_AIS = Object.keys(AI_BIN);
/** Runs the chosen AI app inside the copy, allowed to change files there. Up to twenty minutes. */
export const runAi: RunAi = async (ai, prompt, cwd) => {
  const bin = AI_BIN[ai]; if (!bin) throw new Error(`${ai} cannot be given work from here yet.`);
  const T = 20 * 60000;
  let r: { code: number; out: string; err: string };
  if (ai === "Claude Code") r = await runBinIn(bin, ["-p", "--permission-mode", "acceptEdits", "--allowedTools", "Read,Edit,Write,MultiEdit,Glob,Grep"], T, cwd, prompt);
  else if (ai === "Codex") r = await runBinIn(bin, ["exec", "--skip-git-repo-check", "--full-auto", "-"], T, cwd, prompt);
  else if (ai === "Gemini CLI") {
    r = await runBinIn(bin, ["--approval-mode", "auto_edit", "-p", "Do exactly what the text above asks."], T, cwd, prompt);
    if (r.code !== 0 && /unknown (argument|option)|unrecognized/i.test(r.err + r.out)) r = await runBinIn(bin, ["-y", "-p", "Do exactly what the text above asks."], T, cwd, prompt);
  } else if (ai === "Muse Code") {
    const file = path.join(os.tmpdir(), `aid-review-${process.pid}-${Date.now()}.md`); fs.writeFileSync(file, prompt, { mode: 0o600 });
    try { r = await runBinIn(bin, ["exec", "--prompt-file", file], T, cwd); } finally { safe(() => fs.unlinkSync(file), undefined); }
  } else r = await runBinIn(bin, [ai === "Hermes" ? "-z" : "-p", prompt], T, cwd);
  const out = r.out.trim();
  if (r.code !== 0 && !out) throw new Error((r.err || "").trim().split("\n").filter(Boolean).slice(-1)[0]?.slice(0, 240) || `${ai} stopped without an answer.`);
  return out;
};
export function promptFor(r: Req, cut: Cut | undefined): string {
  const where = [r.scene ? "scene " + r.scene : "", r.time ? "at " + r.time : ""].filter(Boolean).join(", ");
  return `You are working in a copy of a video review site. This folder is the copy.

The cut: "${r.title}"${cut?.page ? `, played by the page ${cut.page}` : ""}${cut?.film && cut.film !== cut.page ? ` (the film itself is ${cut.film})` : ""}.
The owner watched it and asks for this change${where ? " (" + where + ")" : ""}:
${r.notes.map((n, i) => (r.notes.length > 1 ? `${i + 1}. ` : "") + n).join("\n")}

Rules:
- Make only what is asked. Leave every other cut and page as it is.
- Change files in this folder only. Do not publish, deploy, push, commit or delete anything.
- Never write over an existing film, sound or picture file. Save a changed one under a new name and point the page to it.
- When you are done, answer in at most three plain sentences, for a person who does not read code: what you changed, and anything they should check.`;
}

const clock = (secs: number) => { const s = Math.max(0, Math.floor(Number(secs) || 0)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const mainOf = (changed: string[], cut?: Cut) => changed.find((c) => c === cut?.film) || changed.find((c) => c === cut?.page) || changed.find((c) => /\.(mp4|mov|webm|m4v)$/i.test(c)) || changed.find((c) => /\.html?$/i.test(c)) || changed[0] || "";

async function work(home: string, id: string, run: RunAi) {
  running.add(id);
  let said = "", error = "";
  const s0 = readStore(home), r0 = s0.requests.find((x) => x.id === id);
  if (!r0?.draft) { running.delete(id); return; }
  const cut = readCuts(s0.dir).find((c) => c.id === r0.cut);
  try { said = await run(r0.ai, promptFor(r0, cut), r0.draft); } catch (e: any) { error = String(e?.message || e).slice(0, 300); }
  const s = readStore(home), r = s.requests.find((x) => x.id === id);
  running.delete(id);
  if (!r || r.status !== "working") return;
  const diff = safe(() => compare(s.dir, r.draft!), { changed: [], gone: [] });
  r.doneAt = Date.now(); r.said = said.slice(-900).trim();
  if (diff.changed.length + diff.gone.length === 0) { r.status = "failed"; r.error = error || (said ? "The AI answered, but nothing in the cut changed." : "The AI did not answer."); }
  else { r.status = "ready"; r.changed = diff.changed; r.gone = diff.gone; r.main = mainOf(diff.changed, cut); r.error = ""; }
  writeStore(home, s);
}

/** A new request, or one more note on a changed version that is waiting to be approved. The AI starts at once; this returns before it is done. */
export function suggest(home: string, input: { cut: string; scene?: string; time?: number | string; text: string; ai: string }, now: number, run: RunAi = runAi): { ok: true; id: string; done: Promise<void> } | { error: string } {
  const s = readStore(home);
  if (!s.dir || !isSite(s.dir)) return { error: "No review site is connected yet." };
  const cut = readCuts(s.dir).find((c) => c.id === input.cut);
  if (!cut || !cut.playable) return { error: "That cut is not on the review site." };
  const note = String(input.text || "").trim().slice(0, 2000);
  if (note.length < 3) return { error: "Say what should change first." };
  if (!REVIEW_AIS.includes(input.ai)) return { error: "Pick an AI to send it to." };
  if (s.requests.some((r) => r.cut === cut.id && r.status === "working")) return { error: "A change to this cut is being made right now. Wait until it is ready." };
  const scene = String(input.scene || "").slice(0, 20), time = typeof input.time === "number" ? clock(input.time) : String(input.time || "").slice(0, 12);
  let r = s.requests.find((x) => x.cut === cut.id && x.status === "ready" && x.draft && lst(x.draft)?.isDirectory());
  if (r) { r.notes.push(note); r.text = note; r.ai = input.ai; r.status = "working"; r.scene = scene || r.scene; r.time = time || r.time; r.at = now; r.said = ""; }
  else {
    // A try that failed leaves a copy behind. A new try starts clean, so that copy goes.
    for (const f of s.requests) if (f.cut === cut.id && f.status === "failed" && f.draft && within(draftsOf(home), f.draft)) { stopServing(f.draft); safe(() => fs.rmSync(f.draft!, { recursive: true, force: true }), undefined); f.draft = ""; f.status = "dropped"; }
    const id = "r" + sha(cut.id + now + Math.random()).slice(0, 12), draft = path.join(draftsOf(home), id);
    try { makeDraft(s.dir, draft); } catch (e: any) { return { error: "The cut could not be copied for the AI: " + String(e?.message || e).slice(0, 140) }; }
    r = { id, cut: cut.id, title: cut.title, scene, time, text: note, notes: [note], ai: input.ai, at: now, status: "working", draft };
    s.requests.unshift(r);
  }
  s.ai = input.ai; running.add(r.id); writeStore(home, s);
  return { ok: true, id: r.id, done: work(home, r.id, run) };
}

function moveAway(from: string, to: string) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try { fs.renameSync(from, to); } catch { fs.copyFileSync(from, to); fs.unlinkSync(from); }
}
/** The owner's yes. The changed files become the site's. What they replace is kept in the dashboard's own folder, for Computer maintenance. */
export function approve(home: string, id: string, now: number): { ok: true; req: Req } | { error: string } {
  const s = readStore(home), r = s.requests.find((x) => x.id === id);
  if (!r || r.status !== "ready" || !r.draft) return { error: "That changed version is no longer waiting." };
  if (!isSite(s.dir)) return { error: "The review site's folder was not found." };
  const diff = compare(s.dir, r.draft), old = path.join(oldOf(home), r.id);
  if (!diff.changed.length && !diff.gone.length) return { error: "Nothing in this version differs from the current cut." };
  let bytes = 0;
  try {
    for (const rel of [...diff.changed, ...diff.gone]) { const cur = path.join(s.dir, rel), st = lst(cur); if (st?.isFile() && within(s.dir, cur)) { bytes += st.size; moveAway(cur, path.join(old, rel)); } }
    for (const rel of diff.changed) { const to = path.join(s.dir, rel); if (!within(s.dir, to)) continue; fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(r.draft, rel), to); }
  } catch (e: any) { return { error: "The new version could not be put in place: " + String(e?.message || e).slice(0, 160) }; }
  stopServing(r.draft); safe(() => fs.rmSync(r.draft!, { recursive: true, force: true }), undefined);
  r.status = "approved"; r.approvedAt = now; r.changed = diff.changed; r.gone = diff.gone; r.draft = "";
  if (bytes) { r.old = old; r.oldBytes = bytes; safe(() => fs.writeFileSync(path.join(old, "ABOUT.txt"), `What "${r.title}" looked like before the change approved on ${new Date(now).toISOString().slice(0, 10)}.\nKept by AI-Dashboard. It can be removed on the Computer maintenance page.\n`), undefined); }
  writeStore(home, s);
  return { ok: true, req: r };
}
/** The owner does not want this changed version. The copy goes; the current cut was never touched. */
export function drop(home: string, id: string): { ok: true } | { error: string } {
  const s = readStore(home), r = s.requests.find((x) => x.id === id);
  if (!r || (r.status !== "ready" && r.status !== "failed")) return { error: "That request cannot be put aside now." };
  if (r.draft && within(draftsOf(home), r.draft)) { stopServing(r.draft); safe(() => fs.rmSync(r.draft!, { recursive: true, force: true }), undefined); }
  r.status = "dropped"; r.draft = ""; writeStore(home, s);
  return { ok: true };
}

/* ---------- Putting the approved site online ---------- */

export type Exec = (cmd: string, args: string[], cwd: string) => Promise<{ code: number; out: string; err: string }>;
const exec: Exec = async (cmd, args, cwd) => {
  const bin = await findBin(cmd);
  if (!bin) return { code: 127, out: "", err: cmd + " was not found" };
  return new Promise((resolve) => execFile(bin.cmd, [...bin.pre, ...args], { cwd, timeout: 10 * 60000, maxBuffer: 8 * 1048576, windowsHide: true }, (e: any, out, err) => resolve({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, out: String(out || ""), err: String(err || e?.message || "") })));
};
/** How this site goes online: with the Vercel command when the folder is linked to Vercel, or by a push when it is a repository with a remote. */
export async function publishWay(dir: string, run: Exec = exec): Promise<"vercel" | "git" | ""> {
  if ((fs.existsSync(path.join(dir, ".vercel", "project.json")) || fs.existsSync(path.join(dir, "vercel.json"))) && (await run("vercel", ["--version"], dir)).code === 0) return "vercel";
  if (fs.existsSync(path.join(dir, ".git")) && (await run("git", ["remote"], dir)).out.trim()) return "git";
  return "";
}
/** Publishes the site as it now stands, which includes every approved version. Only on the owner's click or ask. */
export async function publish(home: string, now: number, run: Exec = exec): Promise<{ ok: true; url: string; way: string; cuts: string[] } | { error: string }> {
  const s = readStore(home);
  if (!isSite(s.dir)) return { error: "No review site is connected yet." };
  if (s.mirror) return { error: "This site was connected by its link, so the dashboard holds a copy that may not have every file. Publishing from it could break the site. Connect the folder the site is published from, then publish." };
  const waiting = s.requests.filter((r) => r.status === "approved");
  if (!waiting.length) return { error: "There is no approved version waiting to go online. Approve a changed version first." };
  const way = await publishWay(s.dir, run);
  if (!way) return { error: "This computer is not set up to publish this site yet. Ask your AI: \"set up Vercel for my review site folder and sign me in\", then press Publish again." };
  let url = s.live;
  if (way === "vercel") {
    const r = await run("vercel", ["deploy", "--prod", "--yes"], s.dir);
    if (r.code !== 0) return { error: "Vercel did not take it: " + ((r.err || r.out).trim().split("\n").filter(Boolean).slice(-1)[0] || "no reason given").slice(0, 200) };
    url = s.live || (r.out + "\n" + r.err).match(/https:\/\/[^\s"']+/g)?.slice(-1)[0] || "";
  } else {
    const names = [...new Set(waiting.map((r) => r.title))].join(", ").slice(0, 120);
    await run("git", ["add", "-A"], s.dir);
    const c = await run("git", ["commit", "-m", "Approved review cuts: " + names], s.dir);
    if (c.code !== 0 && !/nothing to commit/i.test(c.out + c.err)) return { error: "The change could not be saved for publishing: " + (c.err || c.out).trim().split("\n")[0].slice(0, 200) };
    const p = await run("git", ["push"], s.dir);
    if (p.code !== 0) return { error: "The push did not go through: " + ((p.err || p.out).trim().split("\n").filter(Boolean).slice(-1)[0] || "").slice(0, 200) };
  }
  for (const r of waiting) { r.status = "live"; r.publishedAt = now; }
  s.publishedAt = now; s.publishedUrl = url; if (url && !s.live) s.live = url;
  writeStore(home, s);
  return { ok: true, url, way, cuts: [...new Set(waiting.map((r) => r.title))] };
}

/* ---------- For Computer maintenance and AI made ---------- */

/** What approved versions replaced and is still kept. Each is a folder in the dashboard's own data. */
export function replaced(home: string): { path: string; name: string; bytes: number; files: number; at: number }[] {
  const s = readStore(home), out: { path: string; name: string; bytes: number; files: number; at: number }[] = [];
  for (const r of s.requests) {
    if (!r.old || !within(oldOf(home), r.old) || !lst(r.old)?.isDirectory()) continue;
    let bytes = 0, files = 0; for (const st of filesOf(r.old).values()) { bytes += st.size; files++; }
    out.push({ path: r.old, name: "Replaced cut: " + r.title, bytes, files, at: r.approvedAt || r.at });
  }
  return out;
}
const TYPE = (f: string) => /\.(mp4|mov|webm|m4v)$/i.test(f) ? "video" : /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(f) ? "image" : /\.(mp3|wav|m4a)$/i.test(f) ? "audio" : /\.html?$/i.test(f) ? "site" : "doc";
/** Approved versions, as things an AI made: the request, the AI, and how long it took. */
export function madeItems(home: string): any[] {
  const s = readStore(home), out: any[] = [];
  for (const r of s.requests) {
    if ((r.status !== "approved" && r.status !== "live") || !r.main) continue;
    const file = path.join(s.dir, r.main), st = lst(file); if (!st) continue;
    out.push({ id: "m" + sha("review|" + r.id).slice(0, 14), title: r.title + " cut", file: path.basename(r.main), type: TYPE(r.main), ai: r.ai, project: "Reviews", path: file, rel: path.dirname(r.main).replace(/^\.$/, ""),
      at: r.approvedAt || r.at, born: r.at, size: st.size, why: r.notes[0].split("\n")[0].slice(0, 160), prompt: r.notes.join("\n\n"), said: r.said || "", work: path.basename(s.dir), sFrom: r.at, sTo: r.doneAt || r.approvedAt || r.at, steps: 0, how: "named" });
  }
  return out;
}

/* ---------- What the page shows ---------- */

const ago = (at: number, now: number) => { const m = Math.max(0, Math.round((now - at) / 60000)); return m < 1 ? "Just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + (Math.round(m / 60) === 1 ? " hour ago" : " hours ago") : m < 2880 ? "Yesterday" : new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" }); };
const TAG: Record<string, string> = { working: "Working", ready: "To review", failed: "Could not do it", approved: "Approved", live: "Live", dropped: "Put aside" };
export async function reviewsView(home: string, now: number, ais: string[]) {
  const s = readStore(home);
  const load = loadingOf(home), mb = (n: number) => (n >= 1048576 ? (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
  if (load?.state === "loading" && (!s.dir || !isSite(s.dir) || !s.mirror)) return { state: "loading", url: load.url, files: load.files, size: mb(load.bytes) };
  if (!s.dir || !isSite(s.dir)) return { state: "none", problem: load?.state === "failed" ? load.error || "The site could not be fetched." : "", found: findSites().slice(0, 6).map((f) => ({ dir: f.dir, name: f.name, cuts: f.cuts })) };
  const cuts = readCuts(s.dir), port = await serve(s.dir).catch(() => 0), base = port ? `http://127.0.0.1:${port}/` : "";
  const open = (c: Cut) => s.requests.find((r) => r.cut === c.id && (r.status === "working" || r.status === "ready")) || s.requests.find((r) => r.cut === c.id && r.status !== "dropped");
  const reqView = async (r: Req) => {
    const mins = r.doneAt ? Math.max(1, Math.round((r.doneAt - r.at) / 60000)) : 0;
    const draftPort = r.status === "ready" && r.draft && lst(r.draft)?.isDirectory() ? await serve(r.draft).catch(() => 0) : 0;
    return { id: r.id, cut: r.cut, title: r.title, where: [r.scene ? "Scene " + r.scene : "", r.time ? (r.scene ? "at " : "At ") + r.time : ""].filter(Boolean).join(" "), text: r.text, notes: r.notes, ai: r.ai, status: r.status, tag: TAG[r.status],
      said: r.said || "", error: r.error || "", when: ago(r.approvedAt || r.doneAt || r.at, now), took: mins ? "finished in " + mins + (mins === 1 ? " minute" : " minutes") : "", files: (r.changed || []).length,
      draft: draftPort ? `http://127.0.0.1:${draftPort}/` : "" };
  };
  const list = await Promise.all(s.requests.filter((r) => r.status !== "dropped").slice(0, 40).map(reqView));
  const cutView = cuts.map((c) => {
    const r = open(c), tag = !c.playable ? "In progress" : r && r.status !== "live" ? TAG[r.status] : "Live";
    const note = r?.status === "ready" ? "A changed version is ready for you to check." : r?.status === "working" ? `${r.ai} is working on your change.` : r?.status === "approved" ? "Approved. Not online yet." : r?.status === "failed" ? "The last change could not be made." : c.note;
    return { id: c.id, title: c.title, note, tag, kind: !c.playable ? "progress" : r && r.status !== "live" ? r.status : "live", playable: c.playable, src: c.playable ? base + c.film.split("/").map(encodeURIComponent).join("/") : "", film: c.film, req: r && r.status !== "live" ? r.id : "",
      initials: c.title.split(/\s+/).map((w) => w[0]).join("").replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase() };
  });
  const approved = s.requests.filter((r) => r.status === "approved");
  return { state: "ok", site: { name: s.mirror ? s.live.replace(/^https?:\/\//, "") : path.basename(s.dir), dir: s.dir, live: s.live, mirror: !!s.mirror, refreshing: load?.state === "loading", fetched: s.mirror && s.fetchedAt ? ago(s.fetchedAt, now) : "" }, cuts: cutView, requests: list, ais, ai: ais.includes(s.ai) ? s.ai : ais[0] || "",
    toReview: cutView.filter((c) => c.kind === "ready").length, working: cutView.filter((c) => c.kind === "working").length,
    publish: { waiting: approved.length, names: [...new Set(approved.map((r) => r.title))], last: s.publishedAt ? ago(s.publishedAt, now) : "", url: s.publishedUrl || s.live } };
}
