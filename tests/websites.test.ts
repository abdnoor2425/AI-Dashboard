import assert from "node:assert/strict";
import test from "node:test";
import { siteProblem, syncAnalytics } from "../lib/server/google.ts";
import { handle } from "../lib/api.ts";
import { makeState } from "../lib/sample.ts";

// A pretend Google: four websites over two pages of the account list. One answers normally, one has no visits,
// one does not know the newer "key events" number, and one refuses every report.
const day = (d: string, ...m: number[]) => ({ dimensionValues: [{ value: d }], metricValues: m.map((v) => ({ value: String(v) })) });
function google(log: string[] = []) {
  return async (_ws: string, url: string, body?: any, who = "") => {
    log.push((who ? who + " " : "") + url.replace(/^https:\/\/[^/]+\/v1beta\//, "") + (body ? " " + body.metrics.map((m: any) => m.name).join("+") : ""));
    if (url.includes("accountSummaries")) {
      if (who === "second@example.com") return { accountSummaries: [{ displayName: "Second", propertySummaries: [{ property: "properties/5", displayName: "Fernway" }, { property: "properties/1", displayName: "Platewise" }] }] };
      return url.includes("pageToken=p2")
        ? { accountSummaries: [{ displayName: "Studio", propertySummaries: [{ property: "properties/3", displayName: "Old shop" }, { property: "properties/4", displayName: "Locked site" }] }] }
        : { accountSummaries: [{ displayName: "Studio", propertySummaries: [{ property: "properties/1", displayName: "Platewise" }, { property: "properties/2", displayName: "Quiet blog" }] }], nextPageToken: "p2" };
    }
    const id = /properties\/(\d+)/.exec(url)![1];
    if (url.endsWith("/dataStreams")) return id === "2" ? {} : { dataStreams: [{ webStreamData: { defaultUri: `https://site${id}.example.com/` } }] };
    if (id === "4") throw new Error("User does not have sufficient permissions for this property.");
    const names: string[] = body.metrics.map((m: any) => m.name);
    if (id === "3" && names.includes("keyEvents")) throw new Error("Field keyEvents is not a valid metric.");
    if (id === "2") return { rows: [] };
    if (body.dimensions?.[0]?.name === "date") return { rows: [day("20261128", 40, ...(names.includes("keyEvents") ? [3] : []), 55), day("20261129", 60, ...(names.includes("keyEvents") ? [2] : []), 70)] };
    if (body.dimensions?.[0]?.name === "pagePath") throw new Error("An extra report failed.");
    return { rows: [] };
  };
}

test("every website in Google Analytics is listed, and one that cannot be read says why instead of vanishing", async () => {
  const log: string[] = [];
  const sites = await syncAnalytics("w", [], google(log) as any, []);
  assert.deepEqual(sites.map((s) => [s.name, s.status.state]), [["Platewise", "fresh"], ["Quiet blog", "empty"], ["Old shop", "fresh"], ["Locked site", "error"]]);
  const [a, quiet, old, locked] = sites;
  assert.deepEqual(a.live.daily.map((d: any) => [d.visitors, d.leads, d.sessions]), [[40, 3, 55], [60, 2, 70]]);
  assert.deepEqual(a.live.pages, [], "a failed extra report never drops the website");
  assert.equal(a.domain, "site1.example.com");
  assert.match(quiet.status.note, /No website is set up/);
  assert.deepEqual(old.live.daily.map((d: any) => [d.visitors, d.leads, d.sessions]), [[40, 0, 55], [60, 0, 70]], "an older property is read without key events");
  assert.match(locked.status.note, /Viewer role/);
  assert.deepEqual(locked.live.daily, []);
  assert.ok(log.some((l) => l.includes("pageToken=p2")), "the second page of the account list is read");
  // The screens draw all four, including the two with no numbers.
  const now = Date.UTC(2026, 10, 30, 10), state = makeState(now), ws = state.workspaces[state.active];
  ws.sites = sites;
  const get = (path: string, query: any = {}) => handle(state, { method: "GET", path: "/api/" + path, query, now } as any).data;
  const listed = get("websites");
  assert.deepEqual(listed.sites.map((s: any) => [s.name, s.state, s.visitors]), [["Platewise", "fresh", 100], ["Quiet blog", "empty", 0], ["Old shop", "fresh", 100], ["Locked site", "error", 0]]);
  for (const s of sites) assert.equal(get("website", { site: s.id, range: "28" }).site.id, s.id);
  assert.ok(get("overview", { scope: "sites:all" }).numbers.length > 0);
  assert.ok(get("overview", { scope: "site:" + locked.id }).numbers);
});

test("a website that fails later keeps its last numbers, and a second Google account adds its own websites once", async () => {
  const first = await syncAnalytics("w", [], google() as any, []);
  const broken = async (ws: string, url: string, body?: any, who = "") => { if (/properties\/1:runReport/.test(url)) throw new Error("fetch failed"); return google()(ws, url, body, who); };
  const again = await syncAnalytics("w", first, broken as any, ["second@example.com"]);
  const plate = again.find((s) => s.name === "Platewise")!;
  assert.equal(plate.status.state, "error");
  assert.match(plate.status.note, /could not be reached/);
  assert.equal(plate.live.daily.length, 2, "the last good numbers stay");
  assert.deepEqual(again.map((s) => s.name), ["Platewise", "Quiet blog", "Old shop", "Locked site", "Fernway"]);
  assert.equal(again[4].googleAccount, "second@example.com");
  assert.equal(siteProblem(new Error("Quota exceeded")).includes("limiting"), true);
});
