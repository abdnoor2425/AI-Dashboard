import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { freeUp, guarded, guardedName, maintainView, readKept, scanComputer, stillFits, writeKept, type Where } from "../lib/server/maintain.ts";

const DAY = 86400000, MB = 1048576;
/** A pretend computer: a home folder, a temporary folder, and the dashboard's own folder, all inside one test folder. */
function computer(t: any) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "aid-care-")), now = Date.now();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home"), tmp = path.join(root, "tmp"), own = path.join(home, "Desktop", "AI-Dashboard");
  const put = (rel: string, mb: number, daysOld: number, base = home) => {
    const p = path.join(base, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, ""); fs.truncateSync(p, Math.round(mb * MB));
    const at = new Date(now - daysOld * DAY); fs.utimesSync(p, at, at); return p;
  };
  /** A folder keeps the date of its newest file, the way one that nobody touched does. */
  const age = (rel: string, daysOld: number, base = home) => { const at = new Date(now - daysOld * DAY); const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) walk(path.join(d, e.name)); fs.utimesSync(d, at, at); }; walk(path.join(base, rel)); };
  const w: Where = { home, tmp, platform: "linux", env: {}, own: [own, path.join(own, ".keystone")] };
  fs.mkdirSync(own, { recursive: true }); fs.mkdirSync(tmp, { recursive: true });
  return { root, home, tmp, own, now, put, age, w };
}

test("the check lists only what is safe or clearly unused, and never keys, cloud folders, the dashboard or work in use", async (t) => {
  const c = computer(t), { put, age, w, now, home } = c;
  put("old-scratch.bin", 2, 5, c.tmp); put("fresh-scratch.bin", 2, 0, c.tmp);
  // Old folders in the temporary folder that hold someone's work: a database, a film, an AI's sessions. None is scratch.
  put("leads-pg-81/PG_VERSION", 0.01, 30, c.tmp); put("leads-pg-81/base/1/2600", 3, 30, c.tmp); age("leads-pg-81", 30, c.tmp);
  put("phone-review/take.mov", 4, 30, c.tmp); age("phone-review", 30, c.tmp);
  put("claude/session-1/notes.bin", 2, 30, c.tmp); age("claude", 30, c.tmp);
  put(".npm/_cacache/a/b.tgz", 3, 1);
  // A project nobody touched for four months, one quiet for six weeks, one in use, one an AI works in, and one in a cloud folder.
  put("work/old-site/package.json", 0.01, 120); put("work/old-site/src/app.js", 2, 120); put("work/old-site/node_modules/x/i.js", 4, 120); age("work/old-site", 120);
  put("work/quiet/package.json", 0.01, 40); put("work/quiet/node_modules/x/i.js", 2, 40); age("work/quiet", 40);
  put("work/live/package.json", 0.01, 1); put("work/live/node_modules/x/i.js", 2, 200);
  put("work/ai-job/package.json", 0.01, 200); put("work/ai-job/out.png", 3, 200); age("work/ai-job", 200);
  put("OneDrive/shared/package.json", 0.01, 300); put("OneDrive/shared/big.bin", 5, 300); age("OneDrive/shared", 300);
  put("Desktop/AI-Dashboard/package.json", 0.01, 300); put("Desktop/AI-Dashboard/big.bin", 5, 300); age("Desktop/AI-Dashboard", 300);
  put("Downloads/OldSetup.exe", 2, 45); put("Downloads/NewSetup.exe", 2, 3); put("Downloads/old-film.mp4", 60, 90); put("Downloads/old-small.pdf", 2, 90); put("Downloads/wallet-backup.pem", 60, 400);
  const r = await scanComputer(now, w, [path.join(home, "work", "ai-job")]);
  const got = r.items.map((x) => [x.kind, x.name, x.group, x.how]).sort();
  assert.deepEqual(got, [
    ["cache", "npm download cache", "safe", "delete"], ["download", "OldSetup.exe", "yours", "bin"], ["download", "old-film.mp4", "yours", "bin"],
    ["project", "old-site", "yours", "bin"], ["rebuild", "node_modules in old-site", "yours", "delete"], ["rebuild", "node_modules in quiet", "yours", "delete"],
    ["temp", "Temporary files", "safe", "delete"],
  ].sort());
  assert.equal(r.items[0].group, "safe", "what is safe comes first");
  assert.equal(r.items.find((x) => x.kind === "temp")!.bytes, 2 * MB, "a temporary file touched today is not counted, and neither is a folder holding work");
  assert.deepEqual(r.items.find((x) => x.kind === "temp")!.parts!.map((p) => path.basename(p)), ["old-scratch.bin"]);
  assert.ok(r.items.find((x) => x.kind === "project")!.bytes >= 6 * MB);
  // The names that are never offered, wherever they sit.
  for (const n of [".ssh", "OneDrive - Reyes Studio", "Dropbox", "Backups", "id_rsa", ".env", ".env.local", "client.pem", "vault.kdbx", "Google Drive"]) assert.ok(guardedName(n), n);
  for (const n of ["work", "old-site", "Downloads", "notes.md"]) assert.ok(!guardedName(n), n);
  assert.ok(guarded(path.join(home, "Desktop"), w), "a folder that holds the dashboard is never offered");
  assert.ok(!guarded(path.join(home, "work", "old-site"), w));

  // The page: sizes written out, the safe rows and the owner's rows apart.
  const v = maintainView({ report: r, log: [] }, now);
  assert.equal(v.state, "ok"); assert.equal(v.safe, "5 MB"); assert.equal(v.items.length, 7); assert.ok(v.items.every((x) => x.size && x.why));
  assert.equal(maintainView({ report: null, log: [] }, now).state, "off");
});

test("freeing space removes only the ticked rows: junk is deleted, a person's things go to the bin, and anything that changed is left alone", async (t) => {
  const c = computer(t), { put, age, w, now, home } = c;
  const oldTmp = put("old-scratch.bin", 2, 5, c.tmp), freshTmp = put("fresh-scratch.bin", 2, 0, c.tmp), turned = put("turned.bin", 2, 5, c.tmp);
  put(".npm/_cacache/a/b.tgz", 3, 1);
  put("work/old-site/package.json", 0.01, 120); put("work/old-site/src/app.js", 2, 120); put("work/old-site/node_modules/x/i.js", 4, 120); age("work/old-site", 120);
  put("work/back-in-use/package.json", 0.01, 120); const again = put("work/back-in-use/notes.md", 2, 120); age("work/back-in-use", 120);
  const setup = put("Downloads/OldSetup.exe", 2, 45), film = put("Downloads/old-film.mp4", 60, 90);
  const r = await scanComputer(now, w);
  const id = (kind: string, name?: string) => r.items.find((x) => x.kind === kind && (!name || x.name === name))!.id;
  // Between the check and the click: one temporary file is used again, and one old project is worked on again.
  fs.utimesSync(turned, new Date(now), new Date(now)); fs.writeFileSync(again, "new work");
  assert.match(stillFits(r.items.find((x) => x.name === "back-in-use")!, w, now), /changed since the check/);

  // Nothing ticked from "Your call" except the two the owner chose. The film stays unticked.
  const out: any = await freeUp(r, [id("temp"), id("cache"), id("rebuild"), id("project", "old-site"), id("project", "back-in-use"), id("download", "OldSetup.exe"), "k-not-on-the-list"], now, w);
  assert.deepEqual(out.done.map((d: any) => [d.name, d.how]).sort(), [["OldSetup.exe", "bin"], ["Temporary files", "delete"], ["node_modules in old-site", "bin"], ["npm download cache", "delete"], ["old-site", "bin"]].sort());
  assert.deepEqual(out.left.map((l: any) => l.name), ["back-in-use"]);
  assert.ok(!fs.existsSync(oldTmp) && fs.existsSync(freshTmp) && fs.existsSync(turned), "only the temporary file nothing touched is gone");
  assert.deepEqual(fs.readdirSync(path.join(home, ".npm", "_cacache")), [], "the cache is emptied and its folder stays");
  assert.ok(fs.existsSync(again) && fs.existsSync(film) && !fs.existsSync(setup));
  // What went to the bin is whole, with the note that lets the desktop put it back.
  const trash = path.join(home, ".local", "share", "Trash");
  assert.ok(fs.existsSync(path.join(trash, "files", "old-site", "src", "app.js")) && fs.existsSync(path.join(trash, "files", "OldSetup.exe")));
  assert.match(fs.readFileSync(path.join(trash, "info", "old-site.trashinfo"), "utf8"), /^\[Trash Info\]\nPath=.*old-site\n/);
  assert.ok(fs.existsSync(path.join(trash, "files", "old-site", "node_modules", "x", "i.js")), "a project goes to the bin whole, so it works again when it is put back");
  assert.deepEqual(r.items.map((x) => x.name).sort(), ["back-in-use", "old-film.mp4"], "what was removed leaves the list");

  // A list more than a day old is not acted on, and a row that is not what it says is refused.
  assert.match((await freeUp({ ...r, when: now - 27 * 3600000 }, [id("download")], now, w) as any).error, /more than a day old/);
  assert.match((await freeUp(null, ["x"], now, w) as any).error, /Check again/);
  const fake = { ...r.items.find((x) => x.name === "old-film.mp4")!, kind: "cache" as const, path: path.join(home, "work") };
  assert.match(stillFits(fake, w, now), /not a known cache folder/);
  assert.match(stillFits({ ...fake, kind: "project", path: home }, w, now), /not a project folder|never touches/);
  assert.match(stillFits({ ...fake, kind: "download", path: path.join(home, "work", "back-in-use", "notes.md") }, w, now), /not a file in Downloads/);
  assert.match(stillFits({ ...fake, kind: "rebuild", path: path.join(home, "work", "back-in-use") }, w, now), /cannot be rebuilt|not a folder/);

  // The record of clean-ups is kept in the dashboard's own folder.
  const keep = path.join(c.own, ".keystone"); writeKept(keep, { report: r, log: [{ at: now, cleared: 9 * MB, binned: 4 * MB, items: 5, names: ["old-site"] }] });
  assert.equal(readKept(keep).log.length, 1); assert.equal(maintainView(readKept(keep), now).log[0].cleared, "9 MB");
});
