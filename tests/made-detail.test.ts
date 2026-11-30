import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { handle } from "../lib/api.ts";
import { makeState } from "../lib/sample.ts";
import { cwdIn, factsOf, findSessions, lengthOf, otherRoots, scanMade, sharedPlace, sizeOfPicture, typeOf, videoFile } from "../lib/server/made.ts";

const min = 60000;
/** The first bytes of a PNG that say how wide and tall it is, padded to a real picture's size. */
function png(w: number, h: number, size = 9000) {
  const b = Buffer.alloc(size, 1);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b, 0); b.write("IHDR", 12, "latin1"); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
/** A film header that says the file runs for `secs` seconds. */
function film(secs: number) {
  const b = Buffer.alloc(4000, 0); b.write("ftypisom", 4, "latin1"); b.write("mvhd", 40, "latin1"); b.writeUInt32BE(1000, 56); b.writeUInt32BE(secs * 1000, 60);
  return b;
}

test("AI made: more kinds of file are picked up, each with its own facts", () => {
  assert.deepEqual(["a.mp3", "b.wav", "c.heic", "d.mkv", "e.key", "f.epub", "g.bmp"].map(typeOf), ["audio", "audio", "image", "video", "doc", "doc", "image"]);
  assert.deepEqual(sizeOfPicture(png(1920, 1080)), [1920, 1080]);
  const gif = Buffer.alloc(40); gif.write("GIF89a", 0, "latin1"); gif.writeUInt16LE(320, 6); gif.writeUInt16LE(200, 8);
  assert.deepEqual(sizeOfPicture(gif), [320, 200]);
  const jpg = Buffer.alloc(60); Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x02, 0x58, 0x03, 0x20]).copy(jpg, 0);
  assert.deepEqual(sizeOfPicture(jpg), [800, 600]);
  assert.equal(sizeOfPicture(Buffer.alloc(100, 7)), null);
  assert.equal(lengthOf(film(95)), 95);
  assert.equal(lengthOf(Buffer.alloc(500, 3)), 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aid-facts-"));
  const put = (n: string, body: string | Buffer) => { const f = path.join(dir, n); fs.writeFileSync(f, body); return f; };
  assert.deepEqual(factsOf(put("a.md", "# Launch brief\nShip on Friday, don't wait."), "doc", 44), { words: 7 });
  assert.deepEqual(factsOf(put("a.html", "<style>p{color:red}</style><p>Five trays a week</p>"), "site", 51), { words: 4 });
  assert.deepEqual(factsOf(put("a.csv", "name,price\nSolo,29\nFamily,49\n"), "doc", 29), { rows: 2 });
  assert.deepEqual(factsOf(put("a.pdf", "%PDF /Type /Pages /Type /Page x /Type/Page y"), "doc", 44), { pages: 2 });
  assert.deepEqual(factsOf(put("a.mp4", film(42)), "video", 4000), { secs: 42 });
  assert.deepEqual(factsOf(put("a.png", png(640, 480)), "image", 9000), { dims: "640 × 480" });
  assert.deepEqual(factsOf(put("b.png", Buffer.alloc(9000, 7)), "image", 9000), {}, "a file that says nothing gets no made-up facts");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("AI made: an item knows its session, what else came from it, and shows its facts on the screen", () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "aid-made-detail-")), now = Date.now(), proj = path.join(h, "work", "platewise-launch");
  fs.mkdirSync(path.join(proj, "public", "social"), { recursive: true }); fs.writeFileSync(path.join(proj, "package.json"), "{}");
  const put = (rel: string, body: string | Buffer, ago: number) => { const f = path.join(proj, rel); fs.writeFileSync(f, body); fs.utimesSync(f, new Date(now - ago), new Date(now - ago)); return f; };
  const hero = put("public/hero.png", png(1600, 900), 50 * min), card = put("public/social/card.png", png(1080, 1080), 48 * min);
  const jingle = put("jingle.mp3", Buffer.alloc(6000, 4), 47 * min), teaser = put("teaser.mp4", film(31), 46 * min), old = put("notes.md", "Older notes for the launch", 3 * 86400000);
  const sessions = [{ ai: "Claude Code", dir: proj, start: now - 60 * min, end: now - 40 * min, ask: "Make the launch pictures and a jingle" }];
  const made = scanMade(now, [{ dir: proj, ai: "Codex", at: now }], sessions);
  const by = (f: string) => made.items.find((x: any) => x.path === f);
  assert.equal(made.v, 2);
  assert.deepEqual([by(hero).dims, by(card).rel, by(jingle).type, by(teaser).secs, by(old).words], ["1600 × 900", path.join("public", "social"), "audio", 31, 5]);
  assert.ok(by(hero).sid && by(hero).sid === by(card).sid && by(hero).sid === by(jingle).sid, "files of one session share its mark");
  assert.deepEqual([by(hero).how, by(hero).ai, by(old).sid, by(old).ai], ["live", "Claude Code", undefined, "Codex"]);
  assert.equal(videoFile(made, by(jingle).id)!.type, "audio/mpeg");
  const state = makeState(now), ws: any = state.workspaces[state.active]; ws.made = made;
  const view = handle(state, { method: "GET", path: "/api/ui", query: {}, now } as any).data.made;
  const v = (f: string) => view.shown.find((x: any) => x.path === f);
  assert.deepEqual(v(hero).facts, ["1600 × 900 pixels"]);
  assert.deepEqual(v(teaser).facts, ["31 s long"]);
  assert.match(v(hero).session, /· ran 20 minutes$/);
  assert.equal(view.counts.audio, 1);
  assert.equal(view.old, false);
  ws.made = { ...made, v: undefined };
  assert.equal(handle(state, { method: "GET", path: "/api/ui", query: {}, now } as any).data.made.old, true, "a list from the older version is looked up again");
  fs.rmSync(h, { recursive: true, force: true });
});

test("AI made: Gemini sessions, the Claude desktop app and the shared folders are covered", () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "aid-made-ais-")), now = Date.now(), proj = path.join(h, "work", "fernway");
  fs.mkdirSync(proj, { recursive: true });
  // Gemini CLI files a session under a fingerprint of the project path.
  const mark = crypto.createHash("sha256").update(proj).digest("hex"), chats = path.join(h, ".gemini", "tmp", mark, "chats"); fs.mkdirSync(chats, { recursive: true });
  fs.writeFileSync(path.join(chats, "session-1.json"), JSON.stringify({ messages: [{ type: "user", timestamp: new Date(now - 30 * min).toISOString(), content: "Draw the autumn menu poster" }, { type: "gemini", content: "A private answer." }] }));
  const before = process.env.CODEX_HOME; delete process.env.CODEX_HOME;
  assert.deepEqual(findSessions(now - 86400000, h, [proj]).map((x) => [x.ai, x.dir, x.ask]), [["Gemini CLI", proj, "Draw the autumn menu poster"]]);
  assert.deepEqual(findSessions(now - 86400000, h), [], "without the folder it cannot be placed, so it is left out");
  // The desktop app keeps what it makes inside each session, and names the chosen folders as a list.
  const out = path.join(h, "Library", "Application Support", "Claude", "local-agent-mode-sessions", "a1", "b2", "local_c3", "outputs"); fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "plan.md"), "A plan");
  const roots = otherRoots(now - 86400000, h);
  if (before) process.env.CODEX_HOME = before;
  assert.ok(roots.some((r) => r.ai === "Claude desktop app" && r.dir === out && r.own));
  assert.equal(cwdIn('{"userSelectedFolders":["/Users/dana/work/fernway"]}'), "/Users/dana/work/fernway");
  assert.deepEqual([h, path.join(h, "Desktop"), path.join(h, "Documents"), path.join(h, "work"), path.join(h, "Desktop", "x")].map((d) => sharedPlace(d, h)), [true, true, true, false, false]);
  fs.rmSync(h, { recursive: true, force: true });
});
