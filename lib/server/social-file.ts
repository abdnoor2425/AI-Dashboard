// The Metricool folder. The owner, or their AI, saves a Metricool export here and the dashboard reads every file in it.
// Nothing is sent anywhere: the file is read on this computer, and only followers and reach are kept from it.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { HOME } from "./store.ts";
import { FILE_HELP, isReport, mergeSocial, socialFromJson, socialFromReport, socialFromTables, tableFromText, tableOf, type PostExtra, type SocialFile } from "../social-file.ts";

const MAX = 15 * 1024 * 1024;
const KINDS = /\.(csv|tsv|txt|xlsx|json|pdf)$/i;
export const socialFolder = (wsId: string, home = HOME) => path.join(home, "metricool", wsId.replace(/[^a-zA-Z0-9_-]/g, "_"));

const README = `Metricool numbers for AI-Dashboard

Save a Metricool export in this folder and the dashboard shows it on the Social page.
Every file is read, and a newer one replaces an older one for the same network. CSV, Excel (.xlsx), JSON and PDF all work.

The simplest file is a CSV with these columns:
date, network, followers, reach
One row for each network for each day, for at least the last 14 days.
Add a "brand" column when there is more than one website.

For an AI: JSON in this shape also works.
${JSON.stringify(FILE_HELP.json, null, 1)}
`;
/** Where the pictures of the posts are kept: cut from the report itself, so nothing is fetched from anywhere. */
export const picFolder = (wsId: string, home = HOME) => path.join(socialFolder(wsId, home), ".posts");
/** One post picture, by its name. Only names this dashboard gave are answered. */
export function readPostPic(wsId: string, id: string, home = HOME): Buffer | null {
  if (!/^[0-9a-f]{20}$/.test(id)) return null;
  try { return fs.readFileSync(path.join(picFolder(wsId, home), id + ".png")); } catch { return null; }
}
let CRC: number[] | null = null;
const crc32 = (b: Buffer) => { CRC ||= Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }); let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** A PNG from plain pixels (three or four numbers for each dot), written without a library. */
export function pngOf(data: Uint8Array | Uint8ClampedArray, w: number, h: number): Buffer | null {
  const ch = data.length === w * h * 4 ? 4 : data.length === w * h * 3 ? 3 : 0;
  if (!ch || w < 1 || h < 1) return null;
  const row = w * ch, raw = Buffer.alloc((row + 1) * h), src = Buffer.from(data.buffer, data.byteOffset, data.length);
  for (let y = 0; y < h; y++) src.copy(raw, y * (row + 1) + 1, y * row, (y + 1) * row);
  const chunk = (type: string, body: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(body.length); const td = Buffer.concat([Buffer.from(type, "latin1"), body]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = ch === 4 ? 6 : 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** A picture without the plain white bars a report pads it with. Returns the same pixels when there is nothing to cut. */
export function trimWhite(data: Uint8Array | Uint8ClampedArray, w: number, h: number): { data: Uint8Array | Uint8ClampedArray; w: number; h: number } {
  const ch = data.length === w * h * 4 ? 4 : data.length === w * h * 3 ? 3 : 0;
  if (!ch) return { data, w, h };
  const white = (x: number, y: number) => { const i = (y * w + x) * ch; return data[i] > 244 && data[i + 1] > 244 && data[i + 2] > 244; };
  const colWhite = (x: number) => { for (let y = 0; y < h; y += 2) if (!white(x, y)) return false; return true; };
  const rowWhite = (y: number, x0: number, x1: number) => { for (let x = x0; x <= x1; x += 2) if (!white(x, y)) return false; return true; };
  let x0 = 0, x1 = w - 1, y0 = 0, y1 = h - 1;
  while (x0 < x1 && colWhite(x0)) x0++; while (x1 > x0 && colWhite(x1)) x1--;
  while (y0 < y1 && rowWhite(y0, x0, x1)) y0++; while (y1 > y0 && rowWhite(y1, x0, x1)) y1--;
  const nw = x1 - x0 + 1, nh = y1 - y0 + 1;
  if ((nw === w && nh === h) || nw < 24 || nh < 24) return { data, w, h };
  const out = new Uint8Array(nw * nh * ch);
  for (let y = 0; y < nh; y++) out.set(data.subarray(((y + y0) * w + x0) * ch, ((y + y0) * w + x0 + nw) * ch), y * nw * ch);
  return { data: out, w: nw, h: nh };
}
/** Lines up what sits on one ranking page: each row's day, its "Go" link and its picture, by how far down the page they are. */
export function rowsOf(days: number[], links: { y: number; url: string }[], pics: { y: number; h: number; pic: string }[]): PostExtra[] {
  return days.slice().sort((a, b) => b - a).map((y) => {
    const l = links.filter((x) => Math.abs(x.y - y) < 26).sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0];
    const p = pics.filter((x) => Math.abs(x.y + x.h / 2 - y) < 30).sort((a, b) => Math.abs(a.y + a.h / 2 - y) - Math.abs(b.y + b.h / 2 - y))[0];
    return { ...(l ? { url: l.url } : {}), ...(p ? { pic: p.pic } : {}) };
  });
}
/** The link and the picture of every post in a Metricool report. The pictures are saved beside the report. A page that cannot be read
 *  this way simply has none: the numbers never depend on it. */
async function reportExtras(pdf: any, picDir: string | undefined, pdfjs: () => Promise<any>): Promise<(PostExtra[] | undefined)[]> {
  const out: (PostExtra[] | undefined)[] = []; let OPS: any = null, saved = 0;
  for (let n = 1; n <= pdf.numPages && n <= 120; n++) {
    try {
      const page = await pdf.getPage(n), text = await page.getTextContent();
      const days = (text.items as any[]).filter((i) => /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(String(i.str || "").trim())).map((i) => i.transform[5] as number);
      if (!days.length) { out.push(undefined); continue; }
      const links = ((await page.getAnnotations()) as any[]).filter((a) => a.subtype === "Link" && /^https:\/\/[a-z0-9.-]+\//i.test(a.url || "")).map((a) => ({ y: a.rect[1] as number, url: String(a.url).slice(0, 600) }));
      const pics: { y: number; h: number; pic: string }[] = [];
      if (picDir && saved < 400) {
        OPS ||= (await pdfjs()).OPS;
        const ops = await page.getOperatorList(); let m = [1, 0, 0, 1, 0, 0]; const stack: number[][] = [];
        for (let i = 0; i < ops.fnArray.length; i++) {
          const f = ops.fnArray[i], a = ops.argsArray[i];
          if (f === OPS.save) stack.push(m); else if (f === OPS.restore) m = stack.pop() || m;
          else if (f === OPS.transform) m = [m[0] * a[0] + m[2] * a[1], m[1] * a[0] + m[3] * a[1], m[0] * a[2] + m[2] * a[3], m[1] * a[2] + m[3] * a[3], m[0] * a[4] + m[2] * a[5] + m[4], m[1] * a[4] + m[3] * a[5] + m[5]];
          else if (f === OPS.paintImageXObject && a[1] >= 90 && a[1] <= 1200 && a[2] >= 90 && a[2] <= 1200 && Math.abs(m[0]) >= 38 && Math.abs(m[0]) < 200) {
            // Only the square-ish picture at the start of a row: the small marks beside it are the same on every row.
            // A picture that is not ready at once is waited for briefly, then passed over: a report never hangs on one.
            let timer: any; const o: any = page.objs.has(a[0]) ? page.objs.get(a[0]) : await Promise.race([new Promise((res) => { try { page.objs.get(a[0], res); } catch { res(null); } }), new Promise((res) => { timer = setTimeout(() => res(null), 500); })]); clearTimeout(timer);
            const cut = o?.data ? trimWhite(o.data, o.width, o.height) : null, png = cut ? pngOf(cut.data, cut.w, cut.h) : null;
            if (!png) continue;
            const id = crypto.createHash("sha1").update(png).digest("hex").slice(0, 20), file = path.join(picDir, id + ".png");
            if (!fs.existsSync(file)) { fs.mkdirSync(picDir, { recursive: true }); fs.writeFileSync(file, png); }
            saved++; pics.push({ y: m[5], h: Math.abs(m[3]), pic: id });
          }
        }
      }
      out.push(rowsOf(days, links, pics));
    } catch { out.push(undefined); }
  }
  return out;
}
/** Makes the folder, with a short note inside for whoever opens it. */
export function ensureFolder(wsId: string, home = HOME) {
  const dir = socialFolder(wsId, home);
  fs.mkdirSync(dir, { recursive: true });
  const note = path.join(dir, "READ ME.txt");
  if (!fs.existsSync(note)) fs.writeFileSync(note, README);
  return dir;
}

/* ---------- Excel, without a library: a .xlsx is a zip of small XML files ---------- */
function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error("This Excel file could not be opened. Save it again as .xlsx or as CSV.");
  let at = buf.readUInt32LE(end + 16); const count = buf.readUInt16LE(end + 10);
  for (let n = 0; n < count && at + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) break;
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28), extra = buf.readUInt16LE(at + 30), comment = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    at += 46 + nameLen + extra + comment;
    if (!/^xl\/(sharedStrings\.xml|workbook\.xml|worksheets\/sheet\d+\.xml)$/.test(name) || local + 30 > buf.length) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), raw = buf.subarray(start, start + size);
    const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: 80 * 1024 * 1024 }) : null;
    if (data) out.set(name, data);
  }
  return out;
}
const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, "&");
const textIn = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1])).join("");
/** Every sheet of a workbook as rows of cells. */
export function sheetsOf(buf: Buffer): unknown[][][] {
  const files = unzip(buf);
  const shared = [...(files.get("xl/sharedStrings.xml")?.toString("utf8") || "").matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((m) => textIn(m[1]));
  const sheets: unknown[][][] = [];
  for (const name of [...files.keys()].filter((n) => n.startsWith("xl/worksheets/")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
    const rows: unknown[][] = [];
    for (const r of files.get(name)!.toString("utf8").matchAll(/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g)) {
      const row: unknown[] = [];
      for (const c of r[1].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /\br="([A-Z]+)\d+"/.exec(c[1])?.[1] || "", type = /\bt="(\w+)"/.exec(c[1])?.[1] || "n", inner = c[2] || "";
        const col = ref ? [...ref].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1 : row.length;
        const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        row[col] = type === "s" ? shared[Number(v)] ?? "" : type === "inlineStr" ? textIn(inner) : type === "str" || type === "b" || type === "e" ? unxml(v || "") : v == null || v === "" ? "" : Number(v);
      }
      rows.push(Array.from(row, (x) => x ?? ""));
    }
    if (rows.length) sheets.push(rows);
  }
  if (!sheets.length) throw new Error("This Excel file has no readable sheet. Save it again as .xlsx or as CSV.");
  return sheets;
}

/** Reads one file's bytes into social numbers. The kind is taken from the file's name. */
export async function readSocial(name: string, data: Buffer, at: number, picDir?: string): Promise<SocialFile> {
  const file = path.basename(name).slice(0, 120), ext = path.extname(file).toLowerCase();
  if (!KINDS.test(file)) throw new Error("Use a CSV, Excel (.xlsx), JSON or PDF file.");
  if (data.length > MAX) throw new Error("That file is over 15 MB. Export a shorter date range.");
  if (!data.length) throw new Error("That file is empty.");
  if (ext === ".xlsx") return socialFromTables(sheetsOf(data), file, at);
  if (ext === ".json") { let j: any; try { j = JSON.parse(data.toString("utf8").replace(/^﻿/, "")); } catch { throw new Error("This JSON file could not be read. Check that it is complete."); } return socialFromJson(j, file, at); }
  if (ext === ".pdf") {
    let text = "", pages: string[] = [];
    let extras: (PostExtra[] | undefined)[] = [];
    try { const { extractText, getDocumentProxy, getResolvedPDFJS } = await import("unpdf"); const doc = await getDocumentProxy(new Uint8Array(data)); const r = await extractText(doc, { mergePages: false });
      try { extras = await reportExtras(doc, picDir, getResolvedPDFJS as any); } catch { extras = []; } pages = (Array.isArray(r.text) ? r.text : [r.text]).map(String); text = pages.join("\n"); }
    catch { throw new Error("This PDF could not be opened. Export the same report as CSV or Excel."); }
    // Metricool's own report ("Social Media Insights") has a page for every number of every network.
    if (isReport(pages)) { try { return socialFromReport(pages, file, at, extras); } catch { /* not that report after all: read it as plain words */ } }
    try { return socialFromTables([tableFromText(text)], file, at); }
    catch { throw new Error("No followers or reach numbers could be read from this PDF. A CSV or Excel export always works."); }
  }
  // CSV, TSV or text. Excel on Windows often saves CSV as UTF-16.
  const text = data[0] === 0xff && data[1] === 0xfe ? data.subarray(2).toString("utf16le") : data.toString("utf8");
  return socialFromTables([tableOf(text)], file, at);
}

/** The newest readable file in the folder, if it is newer than what is already shown. */
export function newestFile(wsId: string, home = HOME): { path: string; name: string; at: number } | null {
  const dir = socialFolder(wsId, home);
  let best: { path: string; name: string; at: number } | null = null;
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return null; }
  for (const name of names) {
    if (!KINDS.test(name) || name.startsWith(".") || name.startsWith("~$") || /^read ?me/i.test(name)) continue;
    const p = path.join(dir, name);
    try { const st = fs.statSync(p); if (st.isFile() && st.size > 0 && (!best || st.mtimeMs > best.at)) best = { path: p, name, at: Math.round(st.mtimeMs) }; } catch { /* a file that went away */ }
  }
  return best;
}

/** Saves a file the person picked or dropped into the folder, under a safe name. */
export function saveUpload(wsId: string, name: string, data: Buffer, home = HOME) {
  const clean = path.basename(String(name || "metricool.csv")).replace(/[^\w .()-]+/g, "_").replace(/^\.+/, "").slice(0, 100) || "metricool.csv";
  if (!KINDS.test(clean) || /^read ?me/i.test(clean)) throw new Error("Use a CSV, Excel (.xlsx), JSON or PDF file.");
  if (data.length > MAX) throw new Error("That file is over 15 MB. Export a shorter date range.");
  const file = path.join(ensureFolder(wsId, home), clean);
  fs.writeFileSync(file, data);
  return file;
}

/** Every readable file in the folder, oldest first. Metricool can save one file per network, so all of them count. */
export function allFiles(wsId: string, home = HOME): { path: string; name: string; at: number }[] {
  const dir = socialFolder(wsId, home), out: { path: string; name: string; at: number }[] = [];
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const name of names) {
    if (!KINDS.test(name) || name.startsWith(".") || name.startsWith("~$") || /^read ?me/i.test(name)) continue;
    const p = path.join(dir, name);
    try { const st = fs.statSync(p); if (st.isFile() && st.size > 0) out.push({ path: p, name, at: Math.round(st.mtimeMs) }); } catch { /* a file that went away */ }
  }
  return out.sort((a, b) => a.at - b.at).slice(-24);
}

const busy = new Set<string>();
/** Brings the workspace up to date with its folder. Returns true when what is shown changed. Every file in the folder is read and joined:
 *  a newer file wins for the networks it holds. A file that cannot be read is remembered with its reason, so the page can say why,
 *  and it never hides the files that could be read. */
export async function refreshSocial(ws: any, home = HOME): Promise<boolean> {
  if (!ws || ws.sample || busy.has(ws.id)) return false;
  const files = allFiles(ws.id, home), f = files[files.length - 1];
  if (!f) return false;
  const live = files.filter((x) => x.at > (ws.socialFileOff || 0));
  const seen = Math.max(ws.socialFile?.at || 0, ws.socialFileProblem?.at || 0, ws.socialFileOff || 0);
  // A file read by an older version is read once more, so its posts gain their links and pictures.
  if (seen >= f.at && (!ws.socialFile || ((ws.socialFile.seen ?? 1) === live.length && (ws.socialFile.v || 1) >= 2))) return false;
  busy.add(ws.id);
  try {
    const reads: SocialFile[] = []; let problem: any = null;
    for (const x of live) {
      try { reads.push(await readSocial(x.name, fs.readFileSync(x.path), x.at, picFolder(ws.id, home))); }
      catch (e: any) { problem = { file: x.name, at: x.at, error: String(e?.message || e).slice(0, 240) }; }
    }
    // The file was removed on the page while it was being read: leave it removed.
    if ((ws.socialFileOff || 0) >= f.at) return false;
    const merged = mergeSocial(reads);
    if (merged) { ws.socialFile = { ...merged, at: Math.max(merged.at, f.at), seen: live.length, v: 2 }; }
    if (problem && (!merged || problem.at >= f.at)) ws.socialFileProblem = problem; else delete ws.socialFileProblem;
    if (!merged) return true;
    const cn = ws.connections?.find((x: any) => x.id === "metricool");
    if (cn && !(cn.status === "connected" && cn.account !== "From a file" && cn.account)) { cn.status = "connected"; cn.account = "From a file"; }
    if (cn && cn.account === "From a file") { cn.detail = `${live.length > 1 ? live.length + " files" : f.name}, read ${new Date(f.at).toISOString().slice(0, 10)}`; cn.lastSync = f.at; }
    return true;
  } finally { busy.delete(ws.id); }
}
