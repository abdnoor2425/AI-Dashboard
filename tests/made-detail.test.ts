import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { handle } from "../lib/api.ts";
import { makeState } from "../lib/sample.ts";
import { cwdIn, deliveredBy, factsOf, findSessions, lengthOf, namedPaths, otherRoots, readTurns, scanMade, sharedPlace, sizeOfPicture, typeOf, videoFile } from "../lib/server/made.ts";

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
  assert.equal(made.v, 3);
  assert.equal(made.mode, "all", "sessions with no answers read list everything, as before");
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

test("AI made: only what an AI handed over in its closing answer is listed, with the prompt and how it was made", () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "aid-made-final-")), now = Date.now(), proj = path.join(h, "work", "platewise-launch");
  fs.mkdirSync(path.join(proj, "public", "frames"), { recursive: true }); fs.writeFileSync(path.join(proj, "package.json"), "{}");
  const put = (rel: string, body: string | Buffer, ago: number) => { const f = path.join(proj, rel); fs.writeFileSync(f, body); fs.utimesSync(f, new Date(now - ago), new Date(now - ago)); return f; };
  const hero = put("public/hero.png", png(1600, 900), 50 * min), page = put("landing.html", "<h1>Dinner, planned</h1>", 48 * min);
  put("public/frames/frame-01.png", png(800, 450), 52 * min); put("public/frames/frame-02.png", png(800, 450), 51 * min); put("scratch-notes.md", "thinking out loud", 51 * min);
  const brief = put("launch-brief.md", "# Launch brief\nShip on Friday.", 5 * min), old = put("last-month.md", "An older file the AI only read", 9 * 86400000);
  // A Claude Code session: two requests, the steps in between, and what a command printed back.
  const line = (o: any) => JSON.stringify(o) + "\n", at = (ago: number) => new Date(now - ago).toISOString();
  const cc = path.join(h, ".claude", "projects", "-work-platewise-launch"); fs.mkdirSync(cc, { recursive: true });
  const file = path.join(cc, "one.jsonl");
  fs.writeFileSync(file,
    line({ type: "user", cwd: proj, timestamp: at(60 * min), message: { role: "user", content: "Make the hero picture and a landing page for the Platewise launch. Keep it calm." } })
    + line({ type: "assistant", timestamp: at(59 * min), message: { role: "assistant", content: [{ type: "text", text: "I will draw some frames first." }, { type: "tool_use", name: "Write", input: { file_path: "public/frames/frame-01.png" } }, { type: "tool_use", name: "Bash", input: { command: "secret-step" } }] } })
    + line({ type: "user", timestamp: at(58 * min), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "a long private printout" }] } })
    + line({ type: "assistant", timestamp: at(47 * min), message: { role: "assistant", content: [{ type: "tool_use", name: "Write", input: { file_path: "landing.html" } }] } })
    + line({ type: "assistant", timestamp: at(46 * min), message: { role: "assistant", content: [{ type: "text", text: "Done. The hero is at `public/hero.png` and the page is landing.html. I read last-month.md for the tone." }] } })
    + line({ type: "user", timestamp: at(10 * min), message: { role: "user", content: "Write the launch brief for Friday" } })
    + line({ type: "assistant", timestamp: at(4 * min), message: { role: "assistant", content: [{ type: "text", text: "The brief is in launch-brief.md." }] } }));
  fs.utimesSync(file, new Date(now - 4 * min), new Date(now - 4 * min));
  const r = readTurns(file);
  assert.deepEqual(r.turns.map((t) => [t.ask.slice(0, 20), t.steps, /hero\.png/.test(t.say)]), [["Make the hero pictur", 3, true], ["Write the launch bri", 0, false]]);
  assert.ok(!JSON.stringify(r).includes("private") && !JSON.stringify(r).includes("secret-step") && !JSON.stringify(r).includes("draw some frames"), "only the request and the closing answer are kept");
  // Codex writes the same things another way, and names a file on the Desktop by its full path.
  fs.mkdirSync(path.join(h, "Desktop")); const poster = path.join(h, "Desktop", "autumn-poster.png"); fs.writeFileSync(poster, png(1080, 1350)); fs.utimesSync(poster, new Date(now - 20 * min), new Date(now - 20 * min));
  const cx = path.join(h, ".codex", "sessions", "2026", "12"); fs.mkdirSync(cx, { recursive: true });
  fs.writeFileSync(path.join(cx, "r.jsonl"), line({ timestamp: at(30 * min), type: "session_meta", payload: { cwd: path.join(h, "work", "fernway") } })
    + line({ timestamp: at(30 * min), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Draw the autumn menu poster" }] } })
    + line({ timestamp: at(30 * min), type: "event_msg", payload: { type: "user_message", message: "Draw the autumn menu poster" } })
    + line({ timestamp: at(25 * min), type: "response_item", payload: { type: "function_call", name: "shell", arguments: "{}" } })
    + line({ timestamp: at(19 * min), type: "event_msg", payload: { type: "agent_message", message: "Saved the poster to " + poster + " for you." } }));
  const before = process.env.CODEX_HOME; delete process.env.CODEX_HOME;
  const sessions = findSessions(now - 86400000, h);
  if (before) process.env.CODEX_HOME = before;
  assert.deepEqual(sessions.map((x) => [x.ai, x.turns!.length, x.ask]).sort(), [["Claude Code", 2, "Make the hero picture and a landing page for the Platewise launch"], ["Codex", 1, "Draw the autumn menu poster"]]);
  assert.equal(deliveredBy(old, now - 9 * 86400000, sessions, h), null, "a file that was there before the request was not made by it");
  assert.equal(deliveredBy(poster, now - 20 * min, sessions, h)!.s.ai, "Codex");
  assert.deepEqual(namedPaths(sessions, now - 86400000, h).sort(), [poster, path.join(proj, "public", "hero.png")].sort(), "a full path anywhere, and a name given from the work folder");

  const made = scanMade(now, [{ dir: proj, ai: "Claude Code", at: now }], sessions);
  const by = (f: string) => made.items.find((x: any) => x.path === f);
  assert.equal(made.mode, "final");
  assert.deepEqual(made.items.map((x: any) => x.file).sort(), ["autumn-poster.png", "hero.png", "landing.html", "launch-brief.md"], "frames, notes and files it only read are left out; the poster on the Desktop is in");
  assert.equal(made.working, 4);
  assert.deepEqual([by(hero).why, by(hero).prompt, by(hero).steps, by(hero).how], ["Make the hero picture and a landing page for the Platewise launch", "Make the hero picture and a landing page for the Platewise launch. Keep it calm.", 3, "named"]);
  assert.match(by(hero).said, /^Done\. The hero is at/);
  assert.ok(by(hero).sid === by(page).sid && by(hero).sid !== by(brief).sid, "outputs of one prompt go together");
  const state = makeState(now), ws: any = state.workspaces[state.active]; ws.made = made;
  const view = handle(state, { method: "GET", path: "/api/ui", query: {}, now } as any).data.made;
  const v = view.shown.find((x: any) => x.path === hero);
  assert.deepEqual([view.mode, view.working, view.total, v.took, v.steps], ["final", 4, 4, "14 minutes", 3]);
  assert.ok(v.asked && v.prompt.endsWith("Keep it calm."));
  // Switched off: no request is read, and everything saved is listed as before.
  assert.equal(scanMade(now, [{ dir: proj, ai: "Claude Code", at: now }], false).mode, "all");
  fs.rmSync(h, { recursive: true, force: true });
});

test("a request sent through an app's wrapping is still read, a file named from the work folder counts, and the Gemini app's saved pictures show", async (t) => {
  const { askOf, unwrap, geminiSaved, gaveOf } = await import("../lib/server/made.ts");
  const { whereIs } = await import("../lib/server/agents.ts");
  // The person's words sit inside an envelope when they were sent from a phone, a desktop app or another session.
  const wake = '<wake reason="mention"><project id="p"><thread ts="t"><message from="claude" id="a">Earlier answer</message><message trigger="true" from="human" trust="principal" author="Dana" id="b">make the launch poster &amp; a one-page plan</message></thread></project></wake>';
  assert.equal(unwrap(wake), "make the launch poster & a one-page plan");
  assert.equal(askOf({ type: "user", message: { role: "user", content: wake } }), "make the launch poster & a one-page plan");
  assert.equal(askOf({ type: "user", message: { role: "user", content: [{ type: "text", text: '<coordinator-relay><relay from="coordinator"><cited author="user">Draft the Fernway quote</cited><note>Please do this.</note></relay></coordinator-relay>' }] } }), "Draft the Fernway quote");
  assert.equal(unwrap("<relay><note>Check the Northline numbers</note></relay>"), "Check the Northline numbers");
  assert.equal(askOf({ type: "user", message: { role: "user", content: "<system-reminder>Keep the list current.</system-reminder> Now make it warmer" } }), "Now make it warmer");
  for (const noise of ["<task-notification><status>done</status></task-notification>", "<system-reminder>Nothing to do.</system-reminder>", '<wake reason="external-event"><event source="github">{}</event></wake>'])
    assert.equal(askOf({ type: "user", message: { role: "user", content: noise } }), "", "what an app says by itself is not a request");
  assert.equal(unwrap("make a poster"), "make a poster");

  // A closing answer names its files from the folder the AI worked in, as a link or in code marks, with either slash.
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "aid-rel-")), dir = path.join(temp, "task");
  fs.mkdirSync(path.join(dir, "renders"), { recursive: true }); fs.mkdirSync(path.join(dir, "out"));
  const now = Date.now(), poster = path.join(dir, "renders", "poster.png"), plan = path.join(dir, "out", "plan.md");
  fs.writeFileSync(poster, png(1200, 800)); fs.writeFileSync(plan, "# Plan\n\nOne page.");
  const turn = { start: now - 5 * min, end: now + min, ask: "make the launch poster and a one-page plan", say: "Done. See [the poster](renders/poster.png) and `out\\plan.md`. Details at https://example.com/a.png and [docs](https://example.com/b.md); I also edited `lib/app.ts:12`.", steps: 4 };
  const sessions = [{ ai: "Claude Code", dir, start: turn.start, end: turn.end, ask: turn.ask, turns: [turn] }];
  const named = namedPaths(sessions, now - 14 * 86400000);
  assert.deepEqual(named.sort(), [path.join(dir, "lib", "app.ts"), plan, poster].sort(), "web links are not files, and a line number is not part of the name");
  assert.equal(deliveredBy(poster, now, sessions)?.t, turn);
  // The folder itself is not a project the scan lists (a temp folder), yet what the AI handed over from it is shown.
  const made = scanMade(now, [], sessions);
  assert.deepEqual(made.items.map((i: any) => [i.file, i.ai, i.why]).sort(), [["plan.md", "Claude Code", "make the launch poster and a one-page plan"], ["poster.png", "Claude Code", "make the launch poster and a one-page plan"]]);

  // A file handed over with a tool made for sending files counts too, even when the closing words do not name it.
  const film = path.join(dir, "renders", "teaser.mp4"), frame = path.join(dir, "renders", "frame-0001.png"); fs.writeFileSync(film, Buffer.alloc(20000, 1)); fs.writeFileSync(frame, png(800, 450));
  const record = path.join(temp, "session.jsonl"), at = (ms: number) => new Date(now + ms).toISOString();
  fs.writeFileSync(record, [
    { type: "user", cwd: dir, timestamp: at(-4 * min), message: { role: "user", content: "render the teaser" } },
    { type: "assistant", timestamp: at(-3 * min), message: { role: "assistant", content: [{ type: "tool_use", name: "Bash", input: { command: "render" } }] } },
    { type: "user", timestamp: at(-3 * min), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } },
    { type: "assistant", timestamp: at(-2 * min), message: { role: "assistant", content: [{ type: "tool_use", name: "SendUserFile", input: { files: ["renders/teaser.mp4"] } }, { type: "tool_use", name: "mcp__chat__post_message", input: { text: "Here", attached_outputs: [{ kind: "link", ref: "https://example.com/x.png" }] } }] } },
    { type: "assistant", timestamp: at(-1 * min), message: { role: "assistant", content: [{ type: "text", text: "The teaser is sent." }] } },
  ].map((o) => JSON.stringify(o)).join("\n"));
  const read = readTurns(record);
  assert.deepEqual(read.turns.map((x) => [x.ask, x.steps, x.gave]), [["render the teaser", 3, ["renders/teaser.mp4"]]]);
  assert.deepEqual(gaveOf({ message: { content: [{ type: "tool_use", name: "Write", input: { file_path: "notes.md" } }] } }), [], "writing a file is not handing it over");
  const sent = [{ ai: "Claude Code", dir, start: now - 4 * min, end: now, ask: "render the teaser", turns: read.turns }];
  assert.deepEqual(scanMade(now, [], sent).items.map((i: any) => [i.file, i.why]), [["teaser.mp4", "render the teaser"]], "the frame beside it stays a working file");

  // A very long session is read to its end, past long lines of command output, so a late request is not missed.
  const big = path.join(temp, "long.jsonl"), pad = JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "x".repeat(500000) }] } });
  fs.writeFileSync(big, [JSON.stringify({ type: "user", cwd: dir, timestamp: at(-9 * min), message: { role: "user", content: "first ask" } }), pad, pad, pad,
    JSON.stringify({ type: "user", timestamp: at(-2 * min), message: { role: "user", content: "late ask é" } }), JSON.stringify({ type: "assistant", timestamp: at(-min), message: { role: "assistant", content: [{ type: "text", text: "Late answer names `renders/teaser.mp4`." }] } })].join("\n"));
  assert.deepEqual(readTurns(big, 1024 * 1024).turns.map((x) => [x.ask, /teaser/.test(x.say)]), [["first ask", false], ["late ask é", true]]);
  assert.deepEqual(readTurns(big, 1024 * 1024, 1024 * 1024).turns.map((x) => x.ask), ["first ask"], "and it stops at its limit");

  // The Gemini app keeps nothing readable here: its pictures are known by the name it saves them under.
  const h = path.join(temp, "home"); fs.mkdirSync(path.join(h, "Downloads"), { recursive: true });
  fs.writeFileSync(path.join(h, "Downloads", "Gemini_Generated_Image_k2x9ab.png"), png(1024, 1024)); fs.writeFileSync(path.join(h, "Downloads", "holiday.png"), png(1024, 1024));
  assert.deepEqual(geminiSaved(now - 86400000, h).map((f) => [path.basename(f.path), f.type]), [["Gemini_Generated_Image_k2x9ab.png", "image"]]);
  assert.deepEqual(geminiSaved(now + 86400000, h), []);
  // The app is found by its name among the installed apps, and the command-line Gemini is a different thing.
  // On Windows the app's folders are looked up from the computer's own settings, so the test points those at its pretend home.
  const kept = [process.env.LOCALAPPDATA, process.env.APPDATA]; process.env.LOCALAPPDATA = path.join(h, "AppData", "Local"); process.env.APPDATA = path.join(h, "AppData", "Roaming");
  t.after(() => { for (const [k, v] of [["LOCALAPPDATA", kept[0]], ["APPDATA", kept[1]]] as [string, string | undefined][]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  assert.equal((await whereIs("gemini-app", h, [], [path.join(temp, "apps")])), null);
  fs.mkdirSync(path.join(temp, "apps", "Gemini.app"), { recursive: true });
  assert.equal((await whereIs("gemini-app", h, [], [path.join(temp, "apps")]))?.how, "app");
  fs.mkdirSync(path.join(h, ".gemini"));
  assert.equal((await whereIs("gemini", h, [], []))?.how, "settings");
  fs.rmSync(temp, { recursive: true, force: true });
});

test("AI made: a codeword name is replaced by what was asked for, a project search finds it, and a new AI app is picked up by itself", async () => {
  const { titleFor, topicOf, newAis, geminiSaved } = await import("../lib/server/made.ts");
  // A real name stays. A code, a number or a stock word gives way to the request, and failing that to the project.
  assert.deepEqual(titleFor("/x/launch-poster-v2.png", "image", "Platewise", "make a poster"), { title: "Launch poster v2", topic: false });
  for (const odd of ["ayjjejkjndwy.png", "ig_0a1b2c3d4e5f.png", "IMG_20261201_0042.jpg", "Gemini_Generated_Image_k2x9ab.png", "output (3).png", "x7f3kq9.mp4"])
    assert.deepEqual(titleFor("/x/" + odd, "image", "Platewise", "Please make me a calm launch poster for the Fernway autumn menu, in warm colours."), { title: "Calm launch poster for the Fernway autumn menu", topic: true }, odd);
  assert.deepEqual(titleFor("/x/ayjjejkjndwy.png", "image", "Platewise"), { title: "Picture for Platewise", topic: false });
  assert.equal(topicOf("can you create a 30 second teaser video for Northline and"), "30 second teaser video for Northline");
  assert.equal(topicOf("ok"), "");
  assert.equal(topicOf("amazing, now make a poster for the Fernway launch"), "Poster for the Fernway launch");
  assert.equal(topicOf("Great work! Looks good. Can you build the pricing page next"), "Pricing page next");
  assert.equal(topicOf("perfect, thanks"), "");
  const { pretty } = await import("../lib/server/made.ts");
  assert.equal(pretty("/w/Northline film/V0001"), "Northline film");
  assert.equal(pretty("/w/Storyboards/01a2071a-6cba-7a81-ad29-f97e189d07ed"), "Storyboards");
  assert.equal(pretty("/w/q4-launch"), "Q4 launch");

  // Two pictures a Codex request saved in its own outputs folder, under code names, far from the project it was asked in.
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "aid-names-")), now = Date.now();
  const outs = path.join(temp, "codex", "generated_images"), proj = path.join(temp, "work", "fernway-menu"); fs.mkdirSync(outs, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  for (const n of ["ig_0a1b2c3d4e5f.png", "ig_9f8e7d6c5b4a.png"]) fs.writeFileSync(path.join(outs, n), png(1024, 1024));
  const turn = { start: now - 3 * min, end: now + min, ask: "Draw two poster ideas for the autumn menu", say: "Two ideas are ready.", steps: 2 };
  const made = scanMade(now, [{ dir: outs, ai: "Codex", at: now, own: true }], [{ ai: "Codex", dir: proj, start: turn.start, end: turn.end, ask: turn.ask, turns: [turn] }]);
  assert.deepEqual(made.items.map((i: any) => [i.title, i.how, i.work, i.why]).sort((x: any, y: any) => x[0].localeCompare(y[0])), [["Poster ideas for the autumn menu", "during", "Fernway menu", "Draw two poster ideas for the autumn menu"], ["Poster ideas for the autumn menu 2", "during", "Fernway menu", "Draw two poster ideas for the autumn menu"]]);

  // An AI app the dashboard has no name for: a hidden folder in the home folder that keeps sessions.
  const h = path.join(temp, "home"); fs.mkdirSync(path.join(h, ".nova-agent", "sessions"), { recursive: true }); fs.mkdirSync(path.join(h, ".npm", "sessions"), { recursive: true }); fs.mkdirSync(path.join(h, ".plain"), { recursive: true });
  assert.deepEqual(newAis(h), [["Nova agent", ".nova-agent"]]);
  fs.mkdirSync(path.join(h, "Downloads")); fs.writeFileSync(path.join(h, "Downloads", "ChatGPT Image Dec 1, 2026, 10_30_12 AM.png"), png(1024, 1024));
  assert.deepEqual(geminiSaved(now - 86400000, h).map((f) => f.ai), ["ChatGPT"]);

  // Every connected AI can be picked on the page, also one that delivered nothing, and a search by project finds what was saved elsewhere.
  const state: any = makeState(now); const ws = state.workspaces[state.active]; ws.made = { ...made, connected: ["Codex", "Claude Code", "Gemini app"] };
  const ui = handle(state, { method: "GET", path: "/api/ui", query: {}, now }).data.made;
  assert.deepEqual(ui.ais, [["Codex", 2], ["Claude Code", 0], ["Gemini app", 0]]);
  assert.deepEqual(ui.shown.map((x: any) => [x.work, x.project]), [["Fernway menu", "Generated images"], ["Fernway menu", "Generated images"]]);
  fs.rmSync(temp, { recursive: true, force: true });
});
