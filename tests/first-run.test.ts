import assert from "node:assert/strict";
import test from "node:test";
import { handle, isOnboarded } from "../lib/api.ts";
import { makeState } from "../lib/sample.ts";

test("a new install opens on the welcome flow and ends in the person's own workspace", () => {
  const now = Date.parse("2026-11-16T10:00:00Z");
  const state: any = makeState(now);
  const call = (method: string, path: string, body?: any) => handle(state, { method, path: "/api/" + path, body, now });
  assert.equal(isOnboarded(state), false);
  assert.equal(call("GET", "bootstrap").data.firstRun.step, "intro");

  const { id } = call("POST", "firstrun/start").data;
  assert.equal(state.active, id);
  assert.equal(state.workspaces[id].sample, false);
  assert.equal(call("GET", "bootstrap").data.firstRun.step, "signin");
  // Starting again keeps the same workspace.
  assert.equal(call("POST", "firstrun/start").data.id, id);

  assert.equal(call("POST", "firstrun/step", { step: "nowhere" }).status, 400);
  // Welcome cannot be opened before the profile is filled in; every other step can, in any order.
  assert.equal(call("POST", "firstrun/step", { step: "welcome" }).status, 400);
  for (const step of ["ai", "connect", "signin", "intro", "signin"]) { call("POST", "firstrun/step", { step }); assert.equal(call("GET", "bootstrap").data.firstRun.step, step); }
  assert.equal(call("POST", "firstrun/start").data.id, id);
  call("POST", "firstrun/step", { step: "profile" });
  assert.equal(call("POST", "firstrun/profile", { name: "", business: "Northwind" }).status, 400);
  call("POST", "firstrun/profile", { name: "Sam", role: "Founder", business: "Northwind Studio", theme: "light" });
  assert.equal(state.workspaces[id].name, "Northwind Studio");
  assert.equal(state.workspaces[id].team[0].name, "Sam");
  assert.equal(state.theme, "light");
  assert.equal(call("GET", "bootstrap").data.firstRun.step, "welcome");
  // Going back from Welcome keeps what was entered, and Welcome can be opened again from the bar.
  call("POST", "firstrun/step", { step: "connect" });
  assert.equal(state.workspaces[id].name, "Northwind Studio");
  assert.equal(call("POST", "firstrun/step", { step: "welcome" }).status, 200);

  call("POST", "firstrun/finish");
  assert.equal(isOnboarded(state), true);
  assert.equal(call("GET", "bootstrap").data.firstRun, null);
  assert.equal(call("GET", "bootstrap").data.workspace.sample, false);

  // Resetting everything goes back to the welcome flow.
  call("POST", "reset", {});
  assert.equal(call("GET", "bootstrap").data.firstRun.step, "intro");
});

test("older installs that already have real data skip the welcome flow", () => {
  const state: any = makeState(Date.now());
  delete state.onboarded;
  assert.equal(isOnboarded(state), false);
  state.workspaces.mine = { ...state.workspaces.main, id: "mine", sample: false };
  assert.equal(isOnboarded(state), true);
});

test("after the welcome flow only the person's own workspaces are left, and new ones start empty", () => {
  const now = Date.parse("2026-11-16T10:00:00Z");
  const state: any = makeState(now);
  const call = (method: string, path: string, body?: any) => handle(state, { method, path: "/api/" + path, body, now });
  assert.ok(Object.values<any>(state.workspaces).some((w) => w.sample));
  const { id } = call("POST", "firstrun/start").data;
  call("POST", "firstrun/profile", { name: "Maya", business: "Harbor & Pine" });
  call("POST", "firstrun/finish");
  assert.deepEqual(Object.keys(state.workspaces), [id]);
  assert.equal(state.active, id);
  assert.ok(call("GET", "workspaces").data.workspaces.every((w: any) => !w.sample));

  // A second workspace, for a client, has no made-up examples in it.
  const extra = call("POST", "workspaces", { name: "Client Co", owner: "Jo", kind: "Bakery", accent: "green" }).data.id;
  const w = state.workspaces[extra];
  assert.equal(w.sample, false);
  assert.equal(w.sites.length, 0);
  assert.equal(w.items.length, 0);

  // Removing works, but the last workspace always stays.
  assert.equal(call("POST", "workspaces/delete", { id: extra }).status, 200);
  assert.equal(call("POST", "workspaces/delete", { id }).status, 400);
  assert.equal(state.active, id);
});

test("the window opens in the browser profile of the connected Google account, and mail links name that account", async () => {
  const fsx = await import("node:fs"), osx = await import("node:os"), px = await import("node:path");
  const { connectedEmails, profileFor, profileHome } = await import("../scripts/launch.mjs");
  const { mailUrl } = await import("../lib/server/google.ts");
  const dir = fsx.mkdtempSync(px.join(osx.tmpdir(), "aid-profile-"));
  fsx.writeFileSync(px.join(dir, "secrets.json"), JSON.stringify({ ws1: { google: { email: "Dana@Example.com" } }, ws2: { linear: {} } }));
  fsx.writeFileSync(px.join(dir, "Local State"), JSON.stringify({ profile: { info_cache: { Default: { user_name: "other@example.com" }, "Profile 3": { user_name: "dana@example.com" }, "../x": { user_name: "dana@example.com" } } } }));
  assert.deepEqual(connectedEmails(dir), ["dana@example.com"]);
  assert.equal(profileFor(dir, connectedEmails(dir)), "Profile 3");
  assert.equal(profileFor(dir, ["nobody@example.com"]), "");
  assert.equal(profileFor(dir, []), "");
  assert.equal(profileFor(px.join(dir, "missing"), ["dana@example.com"]), "", "a browser with no profiles is opened as before");
  assert.deepEqual(connectedEmails(px.join(dir, "missing")), []);
  assert.equal(profileHome("Google Chrome", "darwin", "/Users/dana", {} as any), px.join("/Users/dana", "Library", "Application Support", "Google", "Chrome"));
  assert.equal(profileHome("edge", "win32", "C:\\Users\\dana", { LOCALAPPDATA: "L" } as any), px.join("L", "Microsoft", "Edge", "User Data"));
  assert.equal(profileHome("chromium-browser", "linux", "/home/dana", {} as any), px.join("/home/dana", ".config", "chromium"));
  assert.equal(mailUrl("dana@example.com", "inbox/t1"), "https://mail.google.com/mail/?authuser=dana%40example.com#inbox/t1");
  assert.equal(mailUrl("", "inbox/t1"), "https://mail.google.com/mail/u/0/#inbox/t1");
  fsx.rmSync(dir, { recursive: true, force: true });
});
