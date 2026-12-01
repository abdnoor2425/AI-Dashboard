import assert from "node:assert/strict";
import test from "node:test";
import { handle, queueFor } from "../lib/api.ts";
import { makeState } from "../lib/sample.ts";
import { mailItem, mailNeedsReply } from "../lib/server/google.ts";
import { linearNext } from "../lib/server/linear.ts";
import { mailToItems } from "../lib/server/sync.ts";

const now = Date.UTC(2026, 10, 30, 10), DAY = 86400000;
const linear = (id: string, title: string, due: number | null, extra: any = {}) => ({
  id: "lin-" + id, kind: "decision", title, nextStep: linearNext({ identifier: "OPS-" + id, title, state: { name: "Todo", type: "unstarted" } }, true), scope: null, owner: "Dana", waitingOn: "me", due,
  sources: [{ tool: "linear", label: title, ref: "OPS-" + id, url: "https://linear.app/x/OPS-" + id }], evidence: "needs-context", lastVerified: now, factors: { impact: null }, status: "open", ...extra,
});
const mail = (id: string, from: string, subject: string, needsReply = true) => ({ id: "gm-" + id, tool: "gmail", from, subject, at: now - 3600000, needsReply, scope: null, scopeLabel: "", url: "https://mail.google.com/mail/u/0/#inbox/" + id });

function owner() {
  const state = makeState(now);
  const made = handle(state, { method: "POST", path: "/api/workspaces", body: { name: "Reyes Studio", owner: "Dana", real: true }, now } as any);
  const ws: any = state.workspaces[made.data.id]; state.active = made.data.id;
  ws.items = []; ws.inbox = [];
  return { state, ws };
}

test("Needs you lists Linear tasks and emails that need a reply, each with its next action", () => {
  const { state, ws } = owner();
  ws.items = [linear("1", "Approve the Platewise invoice", now + 2 * DAY), linear("2", "Plan the spring menu shoot", null), linear("3", "Fix the checkout copy", now + 5 * DAY, { waitingOn: "other", owner: "Dana" })];
  ws.inbox = [mail("a", "Priya Shah", "Contract questions before Friday"), mail("b", "Weekly digest", "Your week in numbers", false)];
  assert.equal(mailToItems(ws, now), 1);
  const q = queueFor(ws, "all", now);
  assert.deepEqual(new Set(q.needsYou.map((i: any) => i.id)), new Set(["lin-1", "lin-2", "gm-a"]));
  assert.equal(q.needsYou[0].id, "lin-1", "the one with a deadline comes first");
  assert.ok(!q.needsYou.some((i: any) => i.id === "lin-3"), "a task someone else holds is not yours to do");
  const ui = handle(state, { method: "GET", path: "/api/ui", query: {}, now } as any).data.needs;
  assert.equal(ui.total, 3);
  assert.deepEqual(ui.from, { linear: 2, gmail: 1, linearOn: false, gmailOn: false });
  const rows = Object.fromEntries(ui.rows.map((r: any) => [r.id, r]));
  assert.equal(rows["lin-1"].next, "Review it, then approve it or send it back on OPS-1 in Linear.");
  assert.equal(rows["lin-2"].next, "Start it: OPS-2 is still in Todo in Linear.");
  assert.equal(rows["gm-a"].next, "Open the email from Priya Shah in Gmail and reply.");
  assert.equal(rows["gm-a"].t, "Reply to Priya Shah: Contract questions before Friday");
  assert.equal(rows["gm-a"].from, "Gmail");
  assert.ok(ui.rows.every((r: any) => r.next && r.card.rows.some((x: any) => x[0] === "Next action")));
});

test("an email that was answered leaves the list, and one marked done stays done", () => {
  const { ws } = owner();
  ws.inbox = [mail("a", "Priya Shah", "Contract questions"), mail("c", "Omar Reyes", "Photos for the menu")];
  mailToItems(ws, now);
  ws.items.find((i: any) => i.id === "gm-c").status = "done";
  ws.inbox = [mail("c", "Omar Reyes", "Photos for the menu"), mail("d", "Lena Park", "Quick question")];
  assert.equal(mailToItems(ws, now + 1000), 1);
  assert.deepEqual(ws.items.map((i: any) => [i.id, i.status]).sort(), [["gm-c", "done"], ["gm-d", "open"]]);
  assert.deepEqual(queueFor(ws, "all", now + 1000).needsYou.map((i: any) => i.id), ["gm-d"]);
});

test("which unread emails need a reply, and the next action for each kind of Linear task", () => {
  assert.equal(mailNeedsReply(["INBOX", "UNREAD", "IMPORTANT"], "Priya Shah <priya@example.com>"), true);
  assert.equal(mailNeedsReply(["INBOX", "UNREAD", "CATEGORY_PERSONAL"], "Omar <omar@example.com>"), true);
  assert.equal(mailNeedsReply(["INBOX", "UNREAD", "CATEGORY_PROMOTIONS", "IMPORTANT"], "Shop <deals@example.com>"), false);
  assert.equal(mailNeedsReply(["INBOX", "UNREAD", "IMPORTANT"], "Billing <no-reply@example.com>"), false);
  assert.equal(mailNeedsReply(["INBOX", "UNREAD"], "Someone <a@example.com>"), false);
  assert.equal(mailItem(mail("z", "Lena Park", "Hello"), "Dana", now).kind, "reply");
  assert.match(linearNext({ identifier: "OPS-9", title: "Homepage hero", state: { name: "In Progress", type: "started" } }, true), /^Finish it and move OPS-9 to Done/);
  assert.match(linearNext({ identifier: "OPS-9", title: "Reply to the supplier", state: { name: "Todo" } }, true), /^Write your answer on OPS-9/);
  assert.match(linearNext({ identifier: "OPS-9", title: "Homepage hero", state: { name: "Todo" } }, false, "Dana Lee"), /^Dana has OPS-9 \(Todo\)/);
});

test("Needs you can show one source at a time: Gmail, Linear, or everything", async () => {
  const { fromButtons, fromOnly, fromOf } = await import("../lib/needs-from.ts");
  const it = (id: string, tool?: string) => ({ id, sources: tool ? [{ tool }] : [] });
  const list = [it("a", "linear"), it("b", "gmail"), it("c", "linear"), it("d"), it("e", "slack")];
  assert.deepEqual(fromOnly(list, "gmail").map((i) => i.id), ["b"]);
  assert.deepEqual(fromOnly(list, "linear").map((i) => i.id), ["a", "c"], "the order stays as it was ranked");
  assert.deepEqual(fromOnly(list, "other").map((i) => i.id), ["d", "e"]);
  assert.equal(fromOnly(list, "all"), list);
  assert.deepEqual(fromButtons(list).map((b) => [b.label, b.count]), [["All", 5], ["Gmail", 1], ["Linear", 2], ["Other", 2]]);
  assert.deepEqual(fromButtons([it("a", "gmail")]).map((b) => [b.label, b.count]), [["All", 1], ["Gmail", 1], ["Linear", 0]], "Gmail and Linear are always offered, Other only when there is something");
  assert.equal(fromOf({}), "other");
});
