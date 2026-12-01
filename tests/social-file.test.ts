import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { dayOf, isReport, mergeSocial, networksFor, numberOf, socialFromJson, socialFromReport, socialFromTables, tableFromText, tableOf } from "../lib/social-file.ts";
import { newestFile, readSocial, refreshSocial, saveUpload, sheetsOf, socialFolder } from "../lib/server/social-file.ts";
import { handle } from "../lib/api.ts";
import { makeState, makeWorkspace } from "../lib/sample.ts";

const DAY = 86400000, day = (n: number) => new Date(Date.UTC(2026, 10, 9) + n * DAY).toISOString().slice(0, 10);
// 14 days for two networks: Instagram reach 100 a day then 200 a day, followers climbing by 10 a day.
const longCsv = () => ["Date,Network,Followers,Reach", ...Array.from({ length: 14 }, (_, i) => [`${day(i)},Instagram,${1000 + i * 10},${i < 7 ? 100 : 200}`, `${day(i)},TikTok,${500 + i},${50}`]).flat()].join("\n");

test("numbers and dates are read the way people write them", () => {
  assert.deepEqual(["12,345", "12.345", "1.2K", "3,4 M", "1,234.5", "1.234,5", "0.5", "45%", "n/a", "1,5"].map(numberOf), [12345, 12345, 1200, 3400000, 1234.5, 1234.5, 0.5, null, null, 1.5]);
  assert.equal(dayOf("2026-11-23"), Date.UTC(2026, 10, 23));
  assert.equal(dayOf("23/11/2026"), Date.UTC(2026, 10, 23));
  assert.equal(dayOf("11/23/2026"), Date.UTC(2026, 10, 23));
  assert.equal(dayOf("03/04/2026"), Date.UTC(2026, 2, 4));
  assert.equal(dayOf("03/04/2026", true), Date.UTC(2026, 3, 3));
  assert.equal(dayOf("Nov 23, 2026"), Date.UTC(2026, 10, 23));
  assert.equal(dayOf(46349), Date.UTC(2026, 10, 23));
  assert.equal(dayOf("hello"), null);
});

test("a daily CSV becomes this week, last week and followers for each network", () => {
  const f = socialFromTables([tableOf(longCsv())], "metricool.csv", 1);
  const [ig, tt] = f.brands[""];
  assert.deepEqual([ig.id, ig.reach, ig.reachPrev, ig.followers, ig.followersDelta, ig.series.length], ["instagram", 1400, 700, 1130, 70, 7]);
  assert.deepEqual([tt.id, tt.reach, tt.reachPrev, tt.followers], ["tiktok", 350, 350, 513]);
  assert.equal(f.rows, 28);
  assert.equal(f.to, Date.UTC(2026, 10, 22));
});

test("other shapes of file: a summary, semicolons, one column per network, a title row, and the network in the file name", () => {
  const summary = socialFromTables([tableOf('Informe de Metricool\n\nRed social;Seguidores;Alcance;Nuevos seguidores\nInstagram;"12.840";48.210;96\nFacebook;3.100;9.050;-4\n')], "x.csv", 1).brands[""];
  assert.deepEqual(summary.map((n) => [n.id, n.followers, n.reach, n.followersDelta]), [["instagram", 12840, 48210, 96], ["facebook", 3100, 9050, -4]]);
  const wide = socialFromTables([tableOf(`Date\tInstagram followers\tInstagram reach\tLinkedIn followers\tLinkedIn impressions\n${day(12)}\t100\t10\t50\t5\n${day(13)}\t104\t20\t51\t7\n`)], "x.tsv", 1).brands[""];
  assert.deepEqual(wide.map((n) => [n.id, n.followers, n.followersDelta, n.reach]), [["instagram", 104, 4, 30], ["linkedin", 51, 1, 12]]);
  const named = socialFromTables([tableOf(`Day,Followers,Reach\n${day(13)},77,9\n`)], "tiktok_export.csv", 1).brands[""];
  assert.deepEqual([named[0].id, named[0].followers], ["tiktok", 77]);
  assert.throws(() => socialFromTables([tableOf("Name,Email\nDana,dana@example.com\n")], "people.csv", 1), /No followers or reach/);
});

test("brands in a file go to the matching website, and everything adds up for all websites", () => {
  const f = socialFromTables([tableOf("Brand,Network,Followers,Reach\nPlatewise,Instagram,100,10\nPlatewise,TikTok,40,4\nFernway,Instagram,50,5\n")], "b.csv", 1);
  assert.deepEqual(networksFor(f, { name: "Platewise", domain: "platewise.com" })!.map((n) => n.followers), [100, 40]);
  assert.deepEqual(networksFor(f, { name: "Fernway" })!.map((n) => n.followers), [50]);
  assert.equal(networksFor(f, { name: "Unknown shop" }), null);
  assert.deepEqual(networksFor(f)!.map((n) => [n.id, n.followers, n.reach]), [["instagram", 150, 15], ["tiktok", 40, 4]]);
});

test("JSON from an AI, in the ready shape or as plain rows, and words from a PDF report", () => {
  const ready = socialFromJson({ networks: [{ network: "instagram", followers: "12,840", followersDelta: 96, reach: 48210, reachPrev: 45100, series: [{ date: "2026-11-22", reach: 7020 }] }] }, "m.json", 1);
  assert.deepEqual([ready.brands[""][0].followers, ready.brands[""][0].reach, ready.brands[""][0].series[0].t], [12840, 48210, Date.UTC(2026, 10, 22)]);
  const rows = socialFromJson([{ date: day(13), platform: "YouTube", subscribers: 900, views: 1200 }], "m.json", 1);
  assert.deepEqual([rows.brands[""][0].id, rows.brands[""][0].followers, rows.brands[""][0].reach], ["youtube", 900, 1200]);
  assert.throws(() => socialFromJson({ hello: 1 }, "m.json", 1), /No followers or reach/);
  const pdf = socialFromTables([tableFromText("Monthly report\nInstagram\nFollowers 12,840\nReach: 48.2K\nFacebook\n3,100 followers\nImpressions 9,050\n")], "report.pdf", 1).brands[""];
  assert.deepEqual(pdf.map((n) => [n.id, n.followers, n.reach]), [["instagram", 12840, 48200], ["facebook", 3100, 9050]]);
});

// A tiny .xlsx made here: a zip with a shared-strings file and one sheet.
function xlsx(files: Record<string, string>, deflate: boolean) {
  const parts: Buffer[] = [], central: Buffer[] = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), data = deflate ? zlib.deflateRawSync(raw) : raw, n = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(deflate ? 8 : 0, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(deflate ? 8 : 0, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(local, n, data); central.push(c, n); at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, end]);
}
const BOOK = {
  "xl/sharedStrings.xml": '<sst><si><t>Date</t></si><si><t>Network</t></si><si><t>Followers</t></si><si><r><t>Re</t></r><r><t>ach</t></r></si><si><t>Instagram</t></si></sst>',
  "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row><row r="2"><c r="A2"><v>46348</v></c><c r="B2" t="s"><v>4</v></c><c r="C2"><v>900</v></c><c r="D2"><v>40</v></c></row><row r="3"><c r="A3"><v>46349</v></c><c r="B3" t="s"><v>4</v></c><c r="D3"><v>60</v></c><c r="C3"><v>925</v></c></row></sheetData></worksheet>',
};

test("an Excel file is read without any extra software, packed or not", async () => {
  for (const packed of [true, false]) {
    const buf = xlsx(BOOK, packed);
    assert.deepEqual(sheetsOf(buf)[0][0], ["Date", "Network", "Followers", "Reach"]);
    const f = await readSocial("Metricool export.xlsx", buf, 5);
    assert.deepEqual([f.brands[""][0].id, f.brands[""][0].followers, f.brands[""][0].followersDelta, f.brands[""][0].reach, f.to], ["instagram", 925, 25, 100, Date.UTC(2026, 10, 23)]);
  }
  await assert.rejects(readSocial("broken.xlsx", Buffer.from("not a workbook"), 1), /could not be opened/);
  await assert.rejects(readSocial("notes.docx", Buffer.from("x"), 1), /CSV, Excel/);
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Network,Followers\nInstagram,42\n", "utf16le")]);
  assert.equal((await readSocial("win.csv", utf16, 1)).brands[""][0].followers, 42);
});

test("the Metricool folder: the newest file is shown, a bad one says why, and the Social page and Overview use it", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "aid-social-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const state: any = makeState(); state.onboarded = true;
  const ws: any = (state.workspaces.mine = makeWorkspace({ id: "mine", name: "Reyes Studio", owner: "Dana", kind: "owner", empty: true }, Date.now())); state.active = "mine";
  assert.equal(await refreshSocial(ws, home), false);
  assert.equal(handle(state, { method: "GET", path: "/api/social" }).data.state, "unmatched");

  const saved = saveUpload("mine", "../../evil name?.csv", Buffer.from(longCsv()), home);
  assert.equal(path.dirname(saved), socialFolder("mine", home));
  assert.ok(fs.existsSync(path.join(socialFolder("mine", home), "READ ME.txt")));
  assert.equal(newestFile("mine", home)!.path, saved);
  assert.throws(() => saveUpload("mine", "run.exe", Buffer.from("x"), home), /CSV, Excel/);

  assert.equal(await refreshSocial(ws, home), true);
  assert.equal(await refreshSocial(ws, home), false);
  const cn = ws.connections.find((c: any) => c.id === "metricool");
  assert.deepEqual([cn.status, cn.account], ["connected", "From a file"]);
  const social = handle(state, { method: "GET", path: "/api/social" }).data;
  assert.deepEqual([social.state, social.totals.reach, social.totals.followers, social.source, social.file.used, social.pending.length], ["ok", 1750, 1643, "Metricool file", true, 0]);
  assert.equal(social.reach.length, 7);
  const reach = handle(state, { method: "GET", path: "/api/overview" }).data.numbers.find((n: any) => n.id === "reach");
  assert.deepEqual([reach.value, reach.source], [1750, "Metricool file"]);

  // The AI saves a newer file that cannot be read: the good numbers stay, and the reason is kept.
  const bad = path.join(socialFolder("mine", home), "newer.csv");
  fs.writeFileSync(bad, "Name,Email\nDana,dana@example.com\n"); fs.utimesSync(bad, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
  assert.equal(await refreshSocial(ws, home), true);
  assert.match(ws.socialFileProblem.error, /No followers or reach/);
  assert.equal(handle(state, { method: "GET", path: "/api/social" }).data.totals.reach, 1750);
  assert.equal(await refreshSocial(ws, home), false);
  // Sample workspaces never read the folder.
  assert.equal(await refreshSocial(state.workspaces.main, home), false);
});

// A Metricool report saved as PDF, page by page, in the order the words come out of the file: numbers, date range, page title, account.
const RANGE = "01 Nov 26 - 29 Nov 26", page = (body: string[], title: string) => [...body, RANGE, title, "Platewise"].join("\n");
const reportPages = () => [
  "Social Media Insights\nPlatewise",
  page(["1300", "+4.00%", "Instagram", "1200", "+5.00%", "Youtube", "100", "+0.00%"], "Followers"),
  page(["5000", "+25.00%", "Instagram", "4000", "+100.00%", "Youtube", "1000", "-50.00%"], "Impressions"),
  page(["90", "Instagram", "80", "Youtube", "10"], "Interactions"),
  page(["3", "Instagram", "2", "Youtube", "1"], "Posts"),
  page(["Showing 3 posts sorted by impressions", "Published Type Text Impressions Interactions", "Nov 18, 2026", "3:08 PM Five dinners from one tray Go 900 40", "Nov 12, 2026", "9:00 AM", "How we plan a week of meals in ten", "minutes... Go 700 30", "Nov 20, 2026", "6:30 PM Knife skills in sixty seconds Go 400 10"], "Ranking of posts"),
  page(["Followers", "1200", "+5.00%", "Total content", "2", "Acquired", "70", "Lost", "13"], "Community growth"),
  page(["Women 61.5%", "Men 30.5%", "Other 8.0%", "Unknown 0.0%"], "Gender"),
  page(["Published Type Text Impressions Likes Comments", "Nov 18, 2026", "3:08 PM Five dinners from one tray Go 900 35 5", "Nov 12, 2026", "9:00 AM How we plan a week of meals in ten minutes... Go 700 30 -"], "Ranking of posts"),
  page(["Subscribers", "100", "+0.00%", "Total content", "1"], "Community growth"),
  page(["Views", "1000", "-50.00%", "Watch time", "320"], "Views in period"),
  page(["Published Type Text Views Likes", "Nov 20, 2026", "6:30 PM Knife skills in sixty seconds Go 400 10"], "Ranking of published videos"),
];

test("a Metricool PDF report gives every network, every number, the posts and the audience", () => {
  assert.equal(isReport(reportPages()), true);
  assert.equal(isReport(["Instagram followers 12,840", "Reach 48,210"]), false);
  const f = socialFromReport(reportPages(), "platewise.pdf", 5);
  const [ig, yt] = f.brands[""];
  assert.equal(f.kind, "report");
  assert.deepEqual([f.from, f.to], [Date.UTC(2026, 10, 1), Date.UTC(2026, 10, 29)]);
  assert.deepEqual(f.brands[""].map((n) => [n.id, n.followers, n.reach, n.reachPrev, n.interactions, n.posts]), [["instagram", 1200, 4000, 2000, 80, 2], ["youtube", 100, 1000, 2000, 10, 1]]);
  assert.deepEqual([f.totals!.followers.value, f.totals!.followers.pct, f.totals!.impressions.value, f.totals!.interactions.pct, f.totals!.posts.value], [1300, 4, 5000, null, 3]);
  assert.deepEqual(ig.groups!.map((g) => g.title), ["Community growth"]);
  assert.deepEqual(ig.groups![0].items.map((s) => [s.label, s.value, s.pct]), [["Followers", 1200, 5], ["Total content", 2, null], ["Acquired", 70, null], ["Lost", 13, null]]);
  assert.deepEqual(ig.lists, [{ title: "Gender", rows: [["Women", 61.5], ["Men", 30.5], ["Other", 8], ["Unknown", 0]] }]);
  assert.deepEqual(ig.top!.map((p) => [p.text, p.views, p.interactions, p.when]), [["Five dinners from one tray", 900, 40, "Nov 18, 3:08 PM"], ["How we plan a week of meals in ten minutes…", 700, 30, "Nov 12, 9:00 AM"]]);
  assert.deepEqual(ig.top![1].stats, [["Impressions", "700"], ["Likes", "30"]]);
  assert.deepEqual(yt.groups!.map((g) => g.title), ["Community growth", "Views in period"]);
  assert.deepEqual(yt.top!.map((p) => [p.text, p.views]), [["Knife skills in sixty seconds", 400]]);
  assert.deepEqual(f.top!.map((p) => [p.network, p.views]), [["Instagram", 900], ["Instagram", 700], ["YouTube", 400]]);
});

test("every file in the folder counts: one file per network adds up, and a newer file replaces an older one for the same network", () => {
  const a = socialFromTables([tableOf("Network,Followers,Reach\nInstagram,100,10\nTikTok,40,4\n")], "a.csv", 1);
  const b = socialFromTables([tableOf("Network,Followers,Reach\nInstagram,120,30\nYouTube,9,90\n")], "b.csv", 2);
  const m = mergeSocial([a, b])!;
  assert.deepEqual(m.brands[""].map((n) => [n.id, n.followers, n.reach]).sort(), [["instagram", 120, 30], ["tiktok", 40, 4], ["youtube", 9, 90]]);
  assert.deepEqual(m.files!.map((x) => x.name), ["b.csv", "a.csv"]);
  assert.equal(mergeSocial([]), null);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "aid-soc-")), dir = socialFolder("w1", home);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "instagram.csv"), "Network,Followers,Reach\nInstagram,100,10\n");
  fs.writeFileSync(path.join(dir, "tiktok.csv"), "Network,Followers,Reach\nTikTok,40,4\n");
  fs.writeFileSync(path.join(dir, "notes.csv"), "Name,Email\nDana,dana@example.com\n");
  const ws: any = { id: "w1" };
  return refreshSocial(ws, home).then(() => {
    assert.deepEqual(ws.socialFile.brands[""].map((n: any) => n.id).sort(), ["instagram", "tiktok"]);
  });
});

test("a report's posts carry their own link and picture, and a post can be played where the network allows it", async () => {
  const { embedOf } = await import("../lib/social-file.ts");
  const { pngOf, rowsOf, trimWhite, readPostPic, picFolder } = await import("../lib/server/social-file.ts");
  // Each ranking page gives, row by row, what sits beside the words: the "Go" link and the picture.
  const extras: any[] = []; extras[5] = [{ url: "https://www.instagram.com/reel/Cx1_trayAAA/", pic: "a".repeat(20) }, { url: "https://www.instagram.com/p/Cx2_planBBB/" }, { url: "https://www.youtube.com/watch?v=kn1feSk1lls" }];
  extras[8] = [{ url: "https://www.instagram.com/reel/Cx1_trayAAA/" }, { pic: "b".repeat(20) }]; extras[11] = [{ pic: "c".repeat(20) }];
  const f = socialFromReport(reportPages(), "platewise.pdf", 5, extras), nets = f.brands[""];
  const ig = nets.find((n) => n.id === "instagram")!, yt = nets.find((n) => n.id === "youtube")!;
  assert.deepEqual(ig.top!.map((p) => [p.url, p.pic]), [["https://www.instagram.com/reel/Cx1_trayAAA/", "a".repeat(20)], ["https://www.instagram.com/p/Cx2_planBBB/", "b".repeat(20)]], "the overall page and the network page fill each other in");
  assert.deepEqual([yt.top![0].url, yt.top![0].pic], ["https://www.youtube.com/watch?v=kn1feSk1lls", "c".repeat(20)]);
  assert.ok(f.top!.every((p) => p.url) && f.top!.filter((p) => p.pic).length === 3);
  assert.equal(socialFromReport(reportPages(), "platewise.pdf", 5).top![0].url, undefined, "a report read without them still gives every number");
  // Rows are matched by how far down the page they sit, whatever order the parts were drawn in.
  assert.deepEqual(rowsOf([117, 410, 351], [{ y: 344, url: "https://b/" }, { y: 402, url: "https://a/" }], [{ y: 386, h: 42, pic: "p1" }, { y: 93, h: 42, pic: "p3" }]),
    [{ url: "https://a/", pic: "p1" }, { url: "https://b/" }, { pic: "p3" }]);
  // Where a post can play.
  assert.deepEqual(embedOf("https://www.youtube.com/watch?v=kn1feSk1lls"), { src: "https://www.youtube.com/embed/kn1feSk1lls", shape: "wide" });
  assert.deepEqual(embedOf("https://www.youtube.com/shorts/kn1feSk1lls"), { src: "https://www.youtube.com/embed/kn1feSk1lls", shape: "tall" });
  assert.deepEqual(embedOf("https://www.tiktok.com/@platewise/video/7300000000000000001?is_from_webapp=1&sender_device=pc"), { src: "https://www.tiktok.com/embed/v2/7300000000000000001", shape: "tall" });
  assert.deepEqual(embedOf("https://www.instagram.com/reel/Cx1_trayAAA/"), { src: "https://www.instagram.com/reel/Cx1_trayAAA/embed", shape: "tall" });
  assert.deepEqual(embedOf("https://www.linkedin.com/feed/update/urn:li:share:7300000000000000002"), { src: "https://www.linkedin.com/embed/feed/update/urn:li:share:7300000000000000002", shape: "card" });
  assert.deepEqual(embedOf("https://www.pinterest.com/pin/1234567890123/"), { src: "https://assets.pinterest.com/ext/embed.html?id=1234567890123", shape: "tall" });
  assert.match(embedOf("https://www.facebook.com/1000_2000")!.src, /^https:\/\/www\.facebook\.com\/plugins\/post\.php\?href=https%3A%2F%2Fwww\.facebook\.com%2F1000_2000&/);
  for (const bad of ["http://www.youtube.com/watch?v=kn1feSk1lls", "https://example.com/video/123456789", "https://www.tiktok.com/@platewise", "javascript:alert(1)", "not a link"]) assert.equal(embedOf(bad), null, bad);
  // The picture: white bars at the sides are cut, and what is saved is a real PNG that only its own name opens.
  const w = 40, h = 30, px = new Uint8Array(w * h * 3).fill(255);
  for (let y = 0; y < h; y++) for (let x = 8; x < 32; x++) px.set([200, 90, 40], (y * w + x) * 3);
  const cut = trimWhite(px, w, h), png = pngOf(cut.data, cut.w, cut.h)!;
  assert.deepEqual([cut.w, cut.h, png.readUInt32BE(16), png.readUInt32BE(20), png.toString("latin1", 1, 4)], [24, 30, 24, 30, "PNG"]);
  assert.equal(pngOf(new Uint8Array(5), 2, 2), null);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "aid-pics-")), id = "0123456789abcdef0123";
  fs.mkdirSync(picFolder("home", home), { recursive: true }); fs.writeFileSync(path.join(picFolder("home", home), id + ".png"), png);
  assert.ok(readPostPic("home", id, home)!.equals(png));
  assert.equal(readPostPic("home", "../" + id, home), null);
  assert.equal(readPostPic("home", "f".repeat(20), home), null);
  fs.rmSync(home, { recursive: true, force: true });
});
