import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import http from "node:http";
import { connect, linkOf, loadingOf, refresh, refsIn, approve, compare, drop, findSites, madeItems, oldOf, publish, readCuts, readStore, replaced, reviewsView, serve, setSite, stopServing, suggest, type Exec, type RunAi } from "../lib/server/reviews.ts";
import { freeUp, replacedRow, stillFits, type Where } from "../lib/server/maintain.ts";

const MB = 1048576;
/** A pretend computer with a pretend review site in it. Every name is made up. */
function computer(t: any) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "aid-rev-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home"), keep = path.join(home, "Desktop", "AI-Dashboard", ".keystone"), site = path.join(home, "Sites", "client-videos");
  const put = (rel: string, body: string) => { const p = path.join(site, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); return p; };
  put("index.html", `<main><h1>Client video library</h1>
    <article class="card"><h2>Fernway Homes</h2><p>Current review cut &middot; 8:46</p><div><a href="/watch/fernway.html">&#9654; &nbsp;Play cut</a></div></article>
    <article class="card" data-state="in-progress"><h2>Dana Fitness</h2><p>In progress. A playable version is not available yet.</p></article>
    <article class="card"><h2>Northline Movers</h2><p>Public review cut</p><a href="https://reviews.example-studio.test/northline/" target="_blank">Play cut</a></article></main>`);
  put("watch/fernway.html", `<html><head><title>Fernway Homes</title></head><body><nav><a href="/">Back</a></nav><iframe id="film" src="/files/fernway.html"></iframe></body></html>`);
  put("files/fernway.html", `<html><body><h1>More time for the work that matters</h1><script>window.__N2={beats:[{n:1,t0:0},{n:12,t0:200}]};window.__dbg={t:221}</script></body></html>`);
  put("northline/index.html", `<html><body><iframe src="/northline/player.html"></iframe></body></html>`);
  put("northline/player.html", `<html><body><video src="/northline/cut.mp4"></video></body></html>`);
  put(".vercel/project.json", `{"projectId":"prj_test"}`);
  put(".env", "TOKEN=never-shown");
  const big = put("northline/cut.mp4", ""); fs.truncateSync(big, 9 * MB);
  fs.appendFileSync(put("files/heavy.html", "<html><body>A film with its pictures inside the page</body></html>"), Buffer.alloc(9 * MB, 32));
  fs.mkdirSync(keep, { recursive: true });
  return { root, home, keep, site, put };
}
const editFilm: RunAi = async (_ai, prompt, cwd) => {
  const f = path.join(cwd, "files", "fernway.html");
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("More time", "Much more time") + "<!-- " + (prompt.match(/scene \d+/)?.[0] || "") + " -->");
  return "Held the last frame for two more seconds. Nothing else changed.";
};

test("the review site is found, its cuts are read, and a cut plays from the folder with the scene and time", async (t) => {
  const c = computer(t);
  assert.deepEqual(findSites(c.home).map((s) => [s.name, s.cuts]), [["client-videos", 2]]);
  const cuts = readCuts(c.site);
  assert.deepEqual(cuts.map((x) => [x.title, x.playable, x.film]), [["Fernway Homes", true, "files/fernway.html"], ["Dana Fitness", false, ""], ["Northline Movers", true, "northline/player.html"]]);
  assert.equal(cuts[0].note, "Current review cut · 8:46");
  assert.deepEqual(setSite(c.keep, path.join(c.home, "nowhere")), { error: "That folder was not found on this computer." });
  assert.deepEqual(setSite(c.keep, c.site), { ok: true });
  assert.equal(readStore(c.keep).live, "https://reviews.example-studio.test");

  const port = await serve(c.site); t.after(() => stopServing(c.site));
  assert.equal(await serve(c.site), port, "one folder, one port");
  const get = (p: string, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}${p}`, { headers });
  const film = await (await get("/files/fernway.html")).text();
  assert.ok(film.includes("More time for the work") && film.includes("aidReview"), "the page is shown with the scene reader added");
  assert.ok(!fs.readFileSync(path.join(c.site, "files/fernway.html"), "utf8").includes("aidReview"), "the file in the folder is not changed by showing it");
  assert.equal((await get("/northline/")).status, 200);
  const part = await get("/northline/cut.mp4", { range: "bytes=100-199" });
  assert.equal(part.status, 206); assert.equal((await part.arrayBuffer()).byteLength, 100);
  for (const no of ["/.env", "/.vercel/project.json", "/%2e%2e/%2e%2e/Desktop/AI-Dashboard/.keystone/reviews.json", "/missing.html"]) assert.equal((await get(no)).status, 404, no);
  assert.equal((await fetch(`http://127.0.0.1:${port}/files/fernway.html`, { method: "POST" })).status, 405);
});

test("a change is made in a copy, shown for approval, and only an approved version replaces the cut", async (t) => {
  const c = computer(t), now = Date.now();
  setSite(c.keep, c.site);
  const cut = readCuts(c.site)[0], before = fs.readFileSync(path.join(c.site, "files/fernway.html"), "utf8");
  assert.deepEqual(suggest(c.keep, { cut: cut.id, text: "", ai: "Claude Code" }, now, editFilm), { error: "Say what should change first." });
  assert.deepEqual(suggest(c.keep, { cut: cut.id, text: "Hold the end", ai: "Nobody" }, now, editFilm), { error: "Pick an AI to send it to." });
  assert.deepEqual(suggest(c.keep, { cut: "c-none", text: "Hold the end", ai: "Codex" }, now, editFilm), { error: "That cut is not on the review site." });

  let free!: () => void; const gate = new Promise<void>((r) => (free = r));
  const slow: RunAi = async (...a) => { await gate; return editFilm(...a); };
  const s1: any = suggest(c.keep, { cut: cut.id, scene: "12", time: 221, text: "Hold the last frame two seconds longer.", ai: "Claude Code" }, now, slow);
  assert.ok(s1.ok);
  assert.equal(readStore(c.keep).requests[0].status, "working");
  assert.match((suggest(c.keep, { cut: cut.id, text: "And a bigger logo", ai: "Codex" }, now, editFilm) as any).error, /being made right now/);
  free(); await s1.done;

  let r = readStore(c.keep).requests[0];
  assert.equal(r.status, "ready"); assert.equal(r.time, "3:41"); assert.equal(r.scene, "12");
  assert.deepEqual(r.changed, ["files/fernway.html"]); assert.equal(r.said, "Held the last frame for two more seconds. Nothing else changed.");
  assert.equal(fs.readFileSync(path.join(c.site, "files/fernway.html"), "utf8"), before, "the current cut is untouched while the changed one waits");
  assert.ok(fs.readFileSync(path.join(r.draft!, "files/fernway.html"), "utf8").includes("Much more time <!--".slice(0, 14)));
  assert.equal(fs.statSync(path.join(r.draft!, "northline/cut.mp4")).size, 9 * MB, "the copy has every film, without the AI having touched it");
  assert.deepEqual(compare(c.site, r.draft!), { changed: ["files/fernway.html"], gone: [] });
  assert.notEqual(fs.statSync(path.join(r.draft!, "files/heavy.html")).ino, fs.statSync(path.join(c.site, "files/heavy.html")).ino, "a large page is a file of its own in the copy, so editing it cannot reach the current cut");

  const view: any = await reviewsView(c.keep, now, ["Claude Code", "Codex"]);
  t.after(() => { stopServing(c.site); if (r.draft) stopServing(r.draft); });
  assert.equal(view.toReview, 1);
  assert.deepEqual(view.cuts.map((x: any) => [x.title, x.tag]), [["Fernway Homes", "To review"], ["Dana Fitness", "In progress"], ["Northline Movers", "Live"]]);
  assert.match(view.requests[0].draft, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.ok((await (await fetch(view.requests[0].draft + "files/fernway.html")).text()).includes("Much more time"), "the changed version plays from the copy");
  assert.equal(view.publish.waiting, 0);
  assert.match(((await publish(c.keep, now, async () => ({ code: 0, out: "", err: "" }))) as any).error, /no approved version/);

  // One more note on the waiting version: the same copy is worked on again.
  const s2: any = suggest(c.keep, { cut: cut.id, text: "Make the logo bigger too.", ai: "Codex" }, now + 1000, async (_a, p, cwd) => { assert.ok(p.includes("1. Hold the last frame") && p.includes("2. Make the logo")); fs.writeFileSync(path.join(cwd, "files", "logo-big.svg"), "<svg/>"); return "Logo is bigger."; });
  await s2.done;
  r = readStore(c.keep).requests[0];
  assert.equal(readStore(c.keep).requests.length, 1); assert.deepEqual(r.changed, ["files/fernway.html", "files/logo-big.svg"]);

  const ok: any = approve(c.keep, r.id, now + 2000);
  assert.ok(ok.ok);
  assert.ok(fs.readFileSync(path.join(c.site, "files/fernway.html"), "utf8").includes("Much more time"), "the approved version is now the cut");
  assert.ok(fs.existsSync(path.join(c.site, "files/logo-big.svg")));
  assert.ok(!fs.existsSync(path.join(c.keep, "reviews", "drafts", r.id)), "the copy is gone once it is approved");
  assert.equal(fs.readFileSync(path.join(oldOf(c.keep), r.id, "files/fernway.html"), "utf8"), before, "what it replaced is kept");
  assert.match((approve(c.keep, r.id, now) as any).error, /no longer waiting/);

  // The old version is offered on Computer maintenance and goes to the bin; the new one is listed as AI made.
  const old = replaced(c.keep);
  assert.deepEqual(old.map((x) => x.name), ["Replaced cut: Fernway Homes"]);
  const w: Where = { home: c.home, tmp: path.join(c.root, "tmp"), platform: "linux", env: {}, own: [path.dirname(c.keep), c.keep] };
  const row = replacedRow(old[0]);
  assert.equal(row.group, "yours"); assert.equal(row.how, "bin");
  assert.equal(stillFits(row, w, now), "");
  assert.equal(stillFits({ ...row, path: c.keep }, w, now), "It is not a replaced version the dashboard kept.");
  assert.equal(stillFits({ ...row, path: oldOf(c.keep) }, w, now), "It is not a replaced version the dashboard kept.");
  const made = madeItems(c.keep);
  assert.deepEqual(made.map((m) => [m.title, m.ai, m.file, m.project, m.how]), [["Fernway Homes cut", "Codex", "fernway.html", "Reviews", "named"]]);
  assert.ok(made[0].prompt.includes("Hold the last frame") && made[0].prompt.includes("logo bigger"));
  const out: any = await freeUp({ when: now, took: 1, free: 0, total: 0, partial: false, skipped: 0, items: [row] } as any, [row.id], now, w);
  assert.equal(out.done.length, 1, JSON.stringify(out.left));
  assert.ok(!fs.existsSync(old[0].path) && fs.existsSync(path.join(c.home, ".local/share/Trash/files", r.id)), "it went to the bin, where it can be put back");
  assert.deepEqual(replaced(c.keep), []);

  // Publishing sends the folder as it stands, and only now is the request live.
  const calls: string[] = [];
  const vercel: Exec = async (cmd, args, cwd) => { calls.push([cmd, ...args].join(" ") + " @" + path.basename(cwd)); return { code: 0, out: args[0] === "deploy" ? "Production: https://reviews.example-studio.test [2s]" : "44.0.0", err: "" }; };
  const p: any = await publish(c.keep, now + 3000, vercel);
  assert.deepEqual([p.ok, p.way, p.cuts], [true, "vercel", ["Fernway Homes"]]);
  assert.deepEqual(calls, ["vercel --version @client-videos", "vercel deploy --prod --yes @client-videos"]);
  assert.equal(readStore(c.keep).requests[0].status, "live");
  assert.match(((await publish(c.keep, now, vercel)) as any).error, /no approved version/);
});

test("an AI that changes nothing or stops is reported plainly, and a put-aside version leaves the cut as it was", async (t) => {
  const c = computer(t), now = Date.now();
  setSite(c.keep, c.site);
  const cut = readCuts(c.site)[0], before = fs.readFileSync(path.join(c.site, "files/fernway.html"), "utf8");
  const a: any = suggest(c.keep, { cut: cut.id, text: "Change the music", ai: "Grok" }, now, async () => "I looked, but I cannot change music.");
  await a.done;
  let r = readStore(c.keep).requests[0];
  assert.deepEqual([r.status, r.error], ["failed", "The AI answered, but nothing in the cut changed."]);
  const b: any = suggest(c.keep, { cut: cut.id, text: "Change the music", ai: "Hermes" }, now, async () => { throw new Error("hermes was not found on this computer."); });
  await b.done;
  const s = readStore(c.keep);
  assert.deepEqual(s.requests.map((x) => x.status), ["failed", "dropped"], "a new try clears the failed one before it");
  assert.equal(s.requests[0].error, "hermes was not found on this computer.");
  assert.ok(!fs.existsSync(path.join(c.keep, "reviews", "drafts", r.id)));

  const d: any = suggest(c.keep, { cut: cut.id, text: "Shorter title", ai: "Codex" }, now, editFilm);
  await d.done;
  r = readStore(c.keep).requests[0];
  assert.equal(r.status, "ready");
  assert.deepEqual(drop(c.keep, r.id), { ok: true });
  assert.equal(fs.readFileSync(path.join(c.site, "files/fernway.html"), "utf8"), before);
  assert.ok(!fs.existsSync(path.join(c.keep, "reviews", "drafts", r.id)));
  // A site that is a repository without the Vercel command is published by a push; with neither, it says what to do.
  assert.match(((await publish(c.keep, now, async () => ({ code: 127, out: "", err: "" }))) as any).error, /no approved version/);
});

test("every AI is offered the Reviews actions", async () => {
  const { spawnSync } = await import("node:child_process");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "aid-revmcp-"));
  try {
    const r = spawnSync(process.execPath, ["mcp/server.mjs"], { env: { ...process.env, KEYSTONE_HOME: home } as any, input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) + "\n", encoding: "utf8" });
    const names = JSON.parse(r.stdout.trim().split("\n")[0]).result.tools.map((x: any) => x.name);
    for (const n of ["keystone_reviews", "keystone_maintenance", "keystone_review_suggest", "keystone_review_approve", "keystone_review_publish"]) assert.ok(names.includes(n), n);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

/** The pretend site as the internet would serve it: plain files, nothing added. */
function online(t: any, dir: string): Promise<string> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let file = path.join(dir, decodeURIComponent(new URL(req.url || "/", "http://x").pathname));
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
      if (!file.startsWith(dir) || !fs.existsSync(file) || /\.env|\.vercel/.test(file)) { res.writeHead(404); return res.end("no"); }
      const ext = path.extname(file).slice(1);
      res.writeHead(200, { "content-type": ext === "html" ? "text/html; charset=utf-8" : ext === "js" ? "text/javascript" : ext === "css" ? "text/css" : "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    });
    t.after(() => server.close());
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as any).port}`));
  });
}

test("a pasted link connects the review site: by its folder when that is on this computer, or by fetching it", async (t) => {
  const c = computer(t), now = Date.now();
  assert.equal(linkOf("https://client-reviews.example.test/")?.origin, "https://client-reviews.example.test");
  assert.equal(linkOf("client-reviews.vercel.app")?.origin, "https://client-reviews.vercel.app");
  for (const folder of ["C:\\Users\\dana\\review-site", "/Users/dana/review-site", "~/review-site", "./site", "review site", ""]) assert.equal(linkOf(folder), null, folder);
  assert.deepEqual(refsIn(`<a href="/watch/a.html">x</a><img src="pic.png"><a href="https://elsewhere.test/b.html">y</a><script>var f="/files/clip.mp4",g='notes';</script><style>a{background:url(/bg.webp)}</style>`, "html", new URL("https://s.test/dir/page.html")).sort(),
    ["https://s.test/bg.webp", "https://s.test/dir/pic.png", "https://s.test/files/clip.mp4", "https://s.test/watch/a.html"]);

  // what only a script names is fetched too
  c.put("files/fernway.html", fs.readFileSync(path.join(c.site, "files/fernway.html"), "utf8").replace("</body>", `<script>var logo="/files/logo.svg"</script></body>`));
  c.put("files/logo.svg", "<svg/>");
  const url = await online(t, c.site);
  assert.match(((await connect(c.keep, "http://127.0.0.1:9/")) as any).error, /did not open/);

  // The folder is on this computer: the link leads to it, so everything works, publishing too.
  const m: any = await connect(c.keep, url, () => findSites(c.home));
  assert.equal(m.how, "matched");
  let s = readStore(c.keep);
  assert.deepEqual([s.dir, s.live, s.mirror], [c.site, url, false]);

  // No folder here: the site is fetched from the link.
  const k2 = path.join(c.root, "other-keep");
  const l: any = await connect(k2, url, () => []);
  assert.equal(l.how, "link"); assert.equal(loadingOf(k2)?.state, "loading");
  assert.equal(((await reviewsView(k2, now, ["Codex"])) as any).state, "loading");
  await l.done;
  s = readStore(k2);
  assert.ok(s.mirror && s.dir.startsWith(path.join(k2, "reviews", "site")) && s.live === url);
  for (const f of ["index.html", "watch/fernway.html", "files/fernway.html", "files/logo.svg"]) assert.ok(fs.existsSync(path.join(s.dir, f)), f);
  assert.ok(!fs.existsSync(path.join(s.dir, ".env")) && !fs.existsSync(path.join(s.dir, ".vercel")));
  const cuts = readCuts(s.dir);
  assert.deepEqual(cuts.map((x) => [x.title, x.playable]), [["Fernway Homes", true], ["Dana Fitness", false], ["Northline Movers", false]], "a cut hosted at another address is listed, not played");
  const view: any = await reviewsView(k2, now, ["Codex"]); t.after(() => stopServing(s.dir));
  assert.deepEqual([view.state, view.site.mirror, view.site.name], ["ok", true, url.replace("http://", "")]);

  // A change works on the fetched copy, and its approved version survives a refresh that brings a new cut.
  const a: any = suggest(k2, { cut: cuts[0].id, text: "Hold the end longer", ai: "Codex" }, now, editFilm); await a.done;
  assert.match((refresh(k2) as any).error, /A change is open/);
  assert.ok((approve(k2, readStore(k2).requests[0].id, now) as any).ok);
  assert.match(((await publish(k2, now, async () => ({ code: 0, out: "1", err: "" }))) as any).error, /connected by its link/);
  c.put("index.html", fs.readFileSync(path.join(c.site, "index.html"), "utf8").replace("</main>", `<article><h2>Harbor Dental</h2><p>New cut</p><a href="/watch/harbor.html">Play</a></article></main>`));
  c.put("watch/harbor.html", "<html><body><video src='/files/harbor.mp4'></video></body></html>"); c.put("files/harbor.mp4", "film");
  const r: any = refresh(k2); assert.ok(r.ok); await r.done;
  assert.deepEqual(readCuts(s.dir).filter((x) => x.playable).map((x) => x.title), ["Fernway Homes", "Harbor Dental"]);
  assert.ok(fs.readFileSync(path.join(s.dir, "files/fernway.html"), "utf8").includes("Much more time"), "the approved version was not fetched over");
  assert.match((refresh(c.keep) as any).error, /always up to date/);
});
