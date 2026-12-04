import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { aiFolder, aiOfName, aiOfUrls, cleanName, cloudOf, destOf, kindOf, reportOf, saysNothing, scan, stampOf, summaryOf, typeFolder, wordMatch } from "../lib/server/organize.ts";

const min = 60000;
const iso = (t: number) => new Date(t).toISOString();

/** A practice computer: a home folder with three AIs, their records, their projects and loose files in the shared folders. */
function practiceHome() {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "aid-organize-")), now = Date.now();
  const put = (rel: string, body: string | Buffer = "x", ago = 50 * min) => { const f = path.join(h, ...rel.split("/")); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); fs.utimesSync(f, new Date(now - ago), new Date(now - ago)); return f; };
  const dir = (rel: string) => { const d = path.join(h, ...rel.split("/")); fs.mkdirSync(d, { recursive: true }); return d; };
  const claude = (name: string, cwd: string, turns: [string, string][], ago = 60 * min) => put(`.claude/projects/${name}/s.jsonl`, turns.flatMap(([ask, say], i) => [
    JSON.stringify({ type: "user", timestamp: iso(now - ago + i * min), cwd, message: { role: "user", content: ask } }),
    JSON.stringify({ type: "assistant", timestamp: iso(now - ago + i * min + 30000), message: { role: "assistant", content: [{ type: "text", text: say }] } }),
  ]).join("\n") + "\n", 0);
  const codex = (name: string, cwd: string, turns: [string, string][], ago = 90 * min) => put(`.codex/sessions/2026/11/01/rollout-${name}.jsonl`, [
    JSON.stringify({ timestamp: iso(now - ago), type: "session_meta", payload: { cwd } }),
    ...turns.flatMap(([ask, say], i) => [
      JSON.stringify({ timestamp: iso(now - ago + i * min), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: ask }] } }),
      JSON.stringify({ timestamp: iso(now - ago + i * min + 30000), type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: say }] } }),
    ]),
  ].join("\n") + "\n", 0);

  // A code project two AIs worked in. Claude did more of it.
  const plate = dir("work/platewise"); dir("work/platewise/.git"); put("work/platewise/package.json", "{}"); put("work/platewise/src/app.ts", "export {}");
  const poster = put("Desktop/Launch poster.png", Buffer.alloc(900, 1));
  claude("-work-platewise", plate, [["Make the launch poster for Platewise", `Saved it to ${poster}`], ["Now tidy the menu page", "Done, see `src/app.ts`."]]);
  codex("plate", dir("work/platewise/src"), [["Fix the build", "Fixed."]]);
  // A project that sits in Downloads.
  const reels = dir("Downloads/WSP Reels"); put("Downloads/WSP Reels/clip.mp4", Buffer.alloc(4000, 2));
  codex("reels", reels, [["Cut the three reels", "Cut. See clip.mp4."]]);
  // A folder that only holds other projects.
  codex("q4", dir("Codex/WorkOS/q4-265"), [["Plan the quarter", "Planned."]]); put("Codex/WorkOS/q4-265/plan.md", "plan");
  codex("aibb", dir("Codex/WorkOS/aibb-client-skills"), [["Write the client skills", "Written."]]); put("Codex/WorkOS/aibb-client-skills/skill.md", "skill");
  codex("holder", path.join(h, "Codex", "WorkOS"), [["List what is here", "Two projects."]]);
  // A task folder inside the AI app's own folder, named with a code.
  const scratch = dir("AppData/Roaming/Claude/scratch-workspaces/scratch-2026-11-14-450e6d");
  const deck = put("AppData/Roaming/Claude/scratch-workspaces/scratch-2026-11-14-450e6d/floris-deck.pdf", "%PDF deck");
  put("AppData/Roaming/Claude/scratch-workspaces/scratch-2026-11-14-450e6d/notes-along-the-way.md", "working notes");
  claude("-scratch", scratch, [["Build the Floris pitch deck", "The deck is ready: `floris-deck.pdf`"]]);
  // What Codex keeps in its own folder of pictures.
  const pic = put(".codex/generated_images/ig_0412.png", Buffer.alloc(700, 3), 80 * min);
  // Loose files in the shared folders.
  const gem = put("Downloads/Gemini_Generated_Image_k3x9.png", Buffer.alloc(800, 4));
  const menu = put("Downloads/platewise-menu-draft.pdf", "%PDF menu");
  const family = put("Pictures/family-trip.jpg", Buffer.alloc(500, 5));
  put("Downloads/NITRO-drivers/setup.txt", "driver notes");
  // An installed app, a sign-in file and a key: never listed.
  dir("Desktop/AI-Dashboard/.keystone"); put("Desktop/AI-Dashboard/package.json", "{}");
  codex("dash", path.join(h, "Desktop", "AI-Dashboard"), [["Update the dashboard", "Updated."]]);
  put(".codex/auth.json", '{"token":"secret"}'); put(".ssh/id_ed25519", "KEY");
  return { h, now, plate, poster, reels, scratch, deck, pic, gem, menu, family };
}
/** Every file under a folder with its size and the time it last changed. */
function snapshot(root: string) {
  const out: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = path.join(d, e.name); if (e.isDirectory()) { out.push("d " + path.relative(root, p)); walk(p); } else { const st = fs.statSync(p); out.push(`f ${path.relative(root, p)} ${st.size} ${Math.round(st.mtimeMs)}`); } } };
  walk(root);
  return out;
}

test("WorkOS names: one folder per AI maker, and names that are allowed on every system", () => {
  assert.deepEqual(["Claude Code", "Claude desktop app", "Codex", "Gemini CLI", "Gemini app", "Muse Code", "Grok", "ChatGPT"].map(aiFolder), ["Claude", "Claude", "Codex", "Gemini", "Gemini", "Muse", "Grok", "ChatGPT"]);
  assert.equal(cleanName('Q4: launch / "hero" <v2>?'), "Q4 launch hero v2");
  assert.equal(cleanName("notes. "), "notes");
  assert.equal(cleanName("CON"), "CON project");
  assert.ok(cleanName("a".repeat(40) + " " + "b".repeat(40)).length <= 60);
  assert.deepEqual(["scratch-2026-11-14-450e6d", "tmp", "e70f1d36-6a16-4275-809b-ebd49104c3ae", "WSP Reels", "emami-blender-film", "q4-265"].map(saysNothing), [true, true, true, false, false, false]);
  assert.deepEqual(["a.png", "b.mp4", "c.pdf", "d.blend", "e.zip", "f.exe"].map((n) => typeFolder(kindOf(n))), ["Images", "Videos", "Documents", "Other", "Other", "Other"]);
  assert.equal(kindOf("f.exe"), "", "a program is not something an AI hands over");
});

test("WorkOS clues: the download note and the file name say which AI a file came from", () => {
  assert.equal(aiOfUrls(["https://files.oaiusercontent.com/file-abc", "https://chatgpt.com/c/1"]), "ChatGPT");
  assert.equal(aiOfUrls(["https://lh3.googleusercontent.com/x", "https://gemini.google.com/app/1"]), "Gemini");
  assert.equal(aiOfUrls(["https://claude.ai/chat/1"]), "Claude");
  assert.equal(aiOfUrls(["https://grok.com/imagine"]), "Grok");
  assert.equal(aiOfUrls(["https://example.com/report.pdf", "not a link"]), "");
  assert.equal(aiOfUrls(["https://notchatgpt.com.evil.example/x"]), "", "a look-alike address is not the AI");
  assert.deepEqual(["Gemini_Generated_Image_abc.png", "ChatGPT Image Nov 3, 2026.png", "holiday.png"].map(aiOfName), ["Gemini", "ChatGPT", ""]);
  assert.ok(wordMatch("platewise-menu-draft.pdf", "platewise") > 0);
  assert.equal(wordMatch("final-draft-copy.pdf", "platewise"), 0);
  assert.equal(wordMatch("image-file-video.png", "Image video project"), 0, "stock words match nothing");
  assert.equal(cloudOf(path.join("C:", "Users", "dana", "OneDrive", "Desktop", "WORKOS")), "OneDrive");
  assert.equal(cloudOf(path.join("home", "dana", "Desktop", "WORKOS")), "");
});

test("WorkOS scan: a practice computer is sorted by AI and project, and nothing on it changes", () => {
  const p = practiceHome(), before0 = process.env.CODEX_HOME; delete process.env.CODEX_HOME;
  const before = snapshot(p.h);
  const s = scan({ home: p.h, now: p.now, stamps: (f) => (f === p.menu ? ["https://chatgpt.com/c/abc"] : []) });
  if (before0) process.env.CODEX_HOME = before0;
  assert.deepEqual(snapshot(p.h), before, "the scan reads only");
  const dest = path.join(p.h, "Desktop", "WORKOS");
  assert.equal(s.dest, dest); assert.equal(destOf(p.h), dest);
  const proj = (from: string) => s.projects.find((x) => x.from === from)!, file = (from: string) => s.files.find((x) => x.from === from)!;

  // A project two AIs worked in sits under the one that did more, and the other is on record.
  const plate = proj(p.plate);
  assert.equal(plate.ai, "Claude"); assert.equal(plate.to, path.join(dest, "Claude", "platewise", "Project files")); assert.equal(plate.stays, "");
  assert.deepEqual(plate.ais.map((a) => [a.ai, a.requests]), [["Claude", 2], ["Codex", 1]]);
  assert.ok(!s.projects.some((x) => x.from === path.join(p.plate, "src")), "a folder inside a project moves with it");
  // A project in Downloads.
  assert.equal(proj(p.reels).to, path.join(dest, "Codex", "WSP Reels", "Project files"));
  // A folder that only holds projects is split into them.
  assert.ok(!s.projects.some((x) => x.from === path.join(p.h, "Codex", "WorkOS")));
  assert.deepEqual(s.projects.filter((x) => x.from.startsWith(path.join(p.h, "Codex", "WorkOS"))).map((x) => x.name).sort(), ["aibb-client-skills", "q4-265"]);
  assert.ok(s.notes.some((n) => /holds several projects/.test(n)));
  // A task folder inside the AI app stays, gets a real name, and its finished file is brought out.
  const fl = proj(p.scratch);
  assert.match(fl.name, /Floris/); assert.ok(fl.renamed); assert.match(fl.stays, /AI app's own folder/);
  assert.deepEqual([file(p.deck).ai, file(p.deck).project, file(p.deck).sure, file(p.deck).to], ["Claude", fl.name, "sure", path.join(dest, "Claude", fl.name, "Documents", "floris-deck.pdf")]);
  assert.ok(!s.files.some((x) => /notes-along-the-way/.test(x.from)), "working files are not brought out");
  // The running dashboard stays.
  assert.match(proj(path.join(p.h, "Desktop", "AI-Dashboard")).stays, /installed app/);

  // Loose files, by each clue.
  assert.deepEqual([file(p.poster).ai, file(p.poster).project, file(p.poster).sure], ["Claude", "platewise", "sure"]);
  assert.equal(file(p.poster).to, path.join(dest, "Claude", "platewise", "Images", "Launch poster.png"));
  assert.deepEqual([file(p.gem).ai, file(p.gem).project, file(p.gem).sure, file(p.gem).to], ["Gemini", "", "sort", path.join(dest, "Gemini", "To sort", "Gemini_Generated_Image_k3x9.png")]);
  assert.deepEqual([file(p.menu).ai, file(p.menu).project, file(p.menu).sure], ["ChatGPT", "platewise", "likely"]);
  assert.equal(file(p.menu).to, path.join(dest, "Claude", "platewise", "Documents", "platewise-menu-draft.pdf"), "a file goes to the project's one home, whichever AI made it");
  assert.deepEqual([file(p.pic).ai, file(p.pic).inApp, file(p.pic).sure !== "sure"], ["Codex", true, true]);

  // What is never listed: files with no sign of an AI, sign-ins, keys, and the app folders themselves.
  assert.equal(file(p.family), undefined); assert.ok(s.noSign >= 2);
  assert.ok(!s.files.some((x) => /auth\.json|id_ed25519|setup\.txt/.test(x.from)));
  assert.ok(s.projects.every((x) => x.stays || !/^(\.codex|\.claude|AppData|Library)$/.test(path.relative(p.h, x.from).split(path.sep)[0])), "no app folder is moved");
  // Every destination is inside WORKOS, under an AI folder, and no two things land on the same place.
  const tos = [...s.projects.map((x) => x.to), ...s.files.map((x) => x.to)];
  assert.ok(tos.every((t) => t.startsWith(dest + path.sep) && path.relative(dest, t).split(path.sep).length >= 3));
  assert.equal(new Set(tos.map((t) => t.toLowerCase())).size, tos.length);
  assert.deepEqual(s.ais.map((a) => a.name).sort(), ["ChatGPT", "Claude", "Codex", "Gemini"]);

  // The list in plain words.
  assert.match(summaryOf(s), /4 AIs, \d+ projects/);
  const page = reportOf(s);
  assert.match(page, /## Claude/); assert.match(page, /Nothing was moved/); assert.ok(!page.includes(p.h), "paths are shown from the home folder");
  fs.rmSync(p.h, { recursive: true, force: true });
});

test("WorkOS scan: an AI opened in the home folder is placed by the folder it saved into", () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "aid-organize-broad-")), now = Date.now();
  const film = path.join(h, "Desktop", "emami-blender-film", "renders", "film.mp4"), loose = path.join(h, "Desktop", "one-off.png");
  fs.mkdirSync(path.dirname(film), { recursive: true }); fs.writeFileSync(film, "film"); fs.writeFileSync(loose, "p");
  fs.mkdirSync(path.join(h, ".claude", "projects", "-home"), { recursive: true });
  fs.writeFileSync(path.join(h, ".claude", "projects", "-home", "s.jsonl"), [
    JSON.stringify({ type: "user", timestamp: iso(now - 30 * min), cwd: h, message: { role: "user", content: "Render the tower film" } }),
    JSON.stringify({ type: "assistant", timestamp: iso(now - 29 * min), message: { role: "assistant", content: [{ type: "text", text: `Rendered: ${film} and a still at ${loose}` }] } }),
  ].join("\n") + "\n");
  const s = scan({ home: h, now, stamps: () => [] });
  assert.deepEqual(s.projects.map((p) => [p.name, p.ai, p.from]), [["emami-blender-film", "Claude", path.join(h, "Desktop", "emami-blender-film")]]);
  assert.match(s.projects[0].check, /No AI was opened in this folder/);
  assert.ok(!s.projects.some((p) => p.from === h || p.from === path.join(h, "Desktop")), "the home folder and the Desktop are never a project");
  assert.deepEqual(s.files.map((f) => [f.from, f.ai, f.sure]), [[loose, "Claude", "sort"]], "a file saved straight onto the Desktop is a loose file");
  fs.rmSync(h, { recursive: true, force: true });
});

test("WorkOS scan: two files with one name get two places", () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "aid-organize-same-"));
  for (const d of ["Downloads", "Desktop"]) { fs.mkdirSync(path.join(h, d), { recursive: true }); fs.writeFileSync(path.join(h, d, "Gemini_Generated_Image_1.png"), "p"); }
  const s = scan({ home: h, stamps: () => [] });
  assert.deepEqual(s.files.map((f) => path.basename(f.to)).sort(), ["Gemini_Generated_Image_1 (2).png", "Gemini_Generated_Image_1.png"]);
  assert.deepEqual(scan({ home: fs.mkdtempSync(path.join(os.tmpdir(), "aid-organize-empty-")), stamps: () => [] }).projects, [], "an empty computer gives an empty list");
  fs.rmSync(h, { recursive: true, force: true });
});

test("WorkOS clues: Windows keeps the download address beside the file", { skip: process.platform !== "win32" }, () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "aid-organize-stamp-")), f = path.join(h, "poster.png");
  fs.writeFileSync(f, "p"); fs.writeFileSync(f + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\nReferrerUrl=https://gemini.google.com/app/1\r\nHostUrl=https://lh3.googleusercontent.com/x\r\n");
  assert.equal(aiOfUrls(stampOf(f)), "Gemini");
  assert.deepEqual(stampOf(path.join(h, "none.png")), []);
  fs.rmSync(h, { recursive: true, force: true });
});
