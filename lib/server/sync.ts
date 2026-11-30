// Pulls fresh numbers from every connected tool into the open workspace. Syncing only reads: nothing is written back to a tool here.
import { GOOGLE_TOOLS, googleAccounts, mailItem, syncAnalytics, syncCalendar, syncDrive, syncGmail } from "./google.ts";
import { matchBrands, metricoolBrands, syncBrand } from "./metricool.ts";
import { syncLinear } from "./linear.ts";
import { syncStripe } from "./stripe.ts";
import { saveState } from "./store.ts";

const running = new Set<string>();
const USER_FIELDS = ["status", "doneAt", "snoozedUntil", "dismissed", "pin", "override", "comments", "alerts"];

/** Turns a failed fetch into words a person can act on. */
export function plainError(e: any, name: string) {
  const msg = String(e?.message || e || "");
  if (/fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|ETIMEDOUT|network|socket/i.test(msg)) return `Couldn't reach ${name}. Check your internet connection, then try again.`;
  return msg.slice(0, 180) || `${name} did not answer.`;
}

export function isSyncing(wsId: string) { return running.has(wsId); }

export async function syncWorkspace(ws: any, now = Date.now(), only?: string) {
  if (ws.sample) return { ok: true, note: "Sample workspaces have nothing to sync." };
  if (running.has(ws.id)) return { ok: true, note: "Already syncing." };
  running.add(ws.id);
  const conn = (id: string) => ws.connections.find((c: any) => c.id === id);
  const step = async (id: string, fn: () => Promise<string>) => {
    const c = conn(id);
    if (!c || (c.status !== "connected" && c.status !== "error") || (only && only !== id)) return;
    try { c.detail = await fn(); c.status = "connected"; c.lastSync = now; }
    catch (e: any) { c.status = "error"; c.detail = plainError(e, c.name); }
  };
  try {
    await step("google-analytics", async () => { ws.sites = await syncAnalytics(ws.id, ws.sites); ws.gaAccounts = googleAccounts(ws.id);
      const off = ws.sites.filter((s: any) => s.status?.state === "error").length;
      return `${ws.sites.length} website${ws.sites.length === 1 ? "" : "s"} found${off ? `, ${off} could not be read` : ""}`; });
    if (ws.modules?.calendar === true) await step("calendar", async () => { ws.events = await syncCalendar(ws.id, now); return "Read only, next seven days"; });
    await step("gmail", async () => {
      ws.inbox = [...ws.inbox.filter((m: any) => m.tool !== "gmail"), ...(await syncGmail(ws.id))];
      const n = mailToItems(ws, now);
      return `Reads senders and subject lines of unread mail${n ? `. ${n} need${n === 1 ? "s" : ""} a reply` : ""}`;
    });
    await step("drive", async () => { ws.files = await syncDrive(ws.id); return "Read only, recent files"; });
    await step("linear", async () => {
      const r = await syncLinear(ws.id, ws.setup?.about?.name || ws.owner, now);
      const old = new Map<string, any>(ws.items.map((i: any) => [i.id, i]));
      const fresh = r.items.map((n: any) => {
        const o = old.get(n.id);
        if (!o) return n;
        const keep: any = {}; for (const k of USER_FIELDS) if (o[k] !== undefined) keep[k] = o[k];
        const factors = { ...n.factors, ...Object.fromEntries(Object.entries(o.factors || {}).filter(([, v]) => v != null)) };
        return { ...n, ...keep, factors, ...(o.evidence === "verified" ? { evidence: o.evidence, evidenceNote: o.evidenceNote, missing: undefined } : {}) };
      });
      const ids = new Set(fresh.map((i: any) => i.id));
      // Keep hand-added items, and finished Linear items so "Done" stays a true record.
      ws.items = [...ws.items.filter((i: any) => !String(i.id).startsWith("lin-") || (!ids.has(i.id) && i.status !== "open")), ...fresh];
      conn("linear").account = r.account;
      return `${r.mine} assigned to you, ${r.given} you gave to others`;
    });
    await step("metricool", async () => {
      const brands = await metricoolBrands(ws.id);
      matchBrands(ws.sites, brands);
      let done = 0;
      for (const s of ws.sites) {
        if (!s.metricoolBrand?.confirmed) continue;
        const social = await syncBrand(ws.id, s.metricoolBrand, now);
        s.live = { ...(s.live || {}), social }; s.networks = social.networks.map((n: any) => n.id); done++;
      }
      return `${done} of ${ws.sites.length} brands confirmed`;
    });
    await step("stripe", async () => {
      ws.money = await syncStripe(ws.id, now);
      const paid = ws.money.payments.filter((p: any) => p.status === "paid").length;
      return ws.money.daily.length ? `Read only. ${paid} recent payment${paid === 1 ? "" : "s"}, twelve months of totals` : "Read only. No payments in the last twelve months";
    });
    ws.lastSync = now;
    saveState();
    return { ok: true };
  } finally { running.delete(ws.id); }
}

/** Unread emails that need a reply join "Needs you", each with its next action. One that was read or answered leaves by itself;
 *  one the owner marked done or snoozed stays as they left it. Returns how many are waiting. */
export function mailToItems(ws: any, now: number) {
  const owner = ws.setup?.about?.name || ws.owner || "You";
  const old = new Map<string, any>(ws.items.filter((i: any) => String(i.id).startsWith("gm-")).map((i: any) => [i.id, i]));
  const fresh = ws.inbox.filter((m: any) => m.tool === "gmail" && m.needsReply).map((m: any) => {
    const n: any = mailItem(m, owner, now), o = old.get(n.id);
    if (!o) return n;
    const keep: any = {}; for (const k of USER_FIELDS) if (o[k] !== undefined) keep[k] = o[k];
    return { ...n, ...keep };
  });
  const ids = new Set(fresh.map((i: any) => i.id));
  ws.items = [...ws.items.filter((i: any) => !String(i.id).startsWith("gm-") || (!ids.has(i.id) && i.status !== "open")), ...fresh];
  return fresh.filter((i: any) => i.status === "open").length;
}

/** Marks one Google app as connected or off. Each app connects on its own. */
export function markGoogle(ws: any, tool: string, status: "connected" | "off", account = "") {
  const c = ws.connections.find((x: any) => x.id === tool);
  if (!c || !GOOGLE_TOOLS.includes(tool)) return;
  c.status = status; c.account = account; c.detail = status === "connected" ? "Signed in. Fetching for the first time." : "Not connected";
  if (status === "off") c.lastSync = null;
}

/** Clears what one Google app brought in, when it is disconnected. */
export function clearGoogle(ws: any, tool: string) {
  if (tool === "google-analytics") ws.sites = [];
  if (tool === "calendar") ws.events = [];
  if (tool === "drive") ws.files = [];
  if (tool === "gmail") { ws.inbox = ws.inbox.filter((m: any) => m.tool !== "gmail"); ws.items = ws.items.filter((i: any) => !String(i.id).startsWith("gm-")); }
}
