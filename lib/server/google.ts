// Google: the first Google sign-in connects Analytics, Gmail, Drive and Calendar together. After that each app can also connect on its own.
// The dashboard ships with one Google app (see google-app.ts), so nobody has to set anything up in Google Cloud.
// The app's secret is not in the repo: token calls go through the relay (relay/worker.js), which adds it.
// NOTE: written against Google's public REST docs and not yet run against a live account.
import crypto from "node:crypto";
import { getSecrets, setSecrets } from "./store.ts";
import { GOOGLE_APP } from "./google-app.ts";
import { DAY, hash } from "../rand.ts";

export const GOOGLE_TOOLS = ["google-analytics", "calendar", "gmail", "drive"];
/** What each app asks Google for. Read only, apart from Gmail sending, which is only asked for when you turn on email alerts. */
const TOOL_SCOPES: Record<string, string[]> = {
  // The first-run sign-in: only your name, email and photo.
  account: ["profile"],
  "google-analytics": ["https://www.googleapis.com/auth/analytics.readonly"],
  calendar: ["https://www.googleapis.com/auth/calendar.readonly"],
  gmail: ["https://www.googleapis.com/auth/gmail.metadata"],
  drive: ["https://www.googleapis.com/auth/drive.metadata.readonly"],
};
const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const redirectUri = (origin: string) => `${origin}/api/oauth/google/callback`;

/** The Google app to sign in with: the one built into this copy, or (for older setups) one saved on this computer. */
function appKeys(wsId: string): { clientId: string; clientSecret: string; relay: string } | null {
  if (GOOGLE_APP.clientId && GOOGLE_APP.clientSecret) return { clientId: GOOGLE_APP.clientId, clientSecret: GOOGLE_APP.clientSecret, relay: "" };
  const s = getSecrets(wsId).google || {};
  if (s.clientId && s.clientSecret) return { clientId: s.clientId, clientSecret: s.clientSecret, relay: "" };
  return GOOGLE_APP.clientId && GOOGLE_APP.relayUrl ? { clientId: GOOGLE_APP.clientId, clientSecret: "", relay: GOOGLE_APP.relayUrl } : null;
}
/** Where a token call goes and what it carries. With a relay, the secret is never sent from (or known to) this computer. */
export function tokenTarget(keys: { clientId: string; clientSecret: string; relay: string }, params: Record<string, string>) {
  const body: Record<string, string> = { ...params, client_id: keys.clientId };
  if (keys.relay) return { url: keys.relay + "/token", body };
  return { url: "https://oauth2.googleapis.com/token", body: { ...body, client_secret: keys.clientSecret } };
}
export const googleReady = (wsId: string) => !!appKeys(wsId);

/** The Google sign-in page for one app, plus any other Google apps to connect in the same click ("also").
 *  Apps you connected before stay connected (Google adds the new access to the same sign-in). */
export function googleAuthUrl(wsId: string, origin: string, tool: string, withSend = false, also: string[] = [], another = false) {
  const keys = appKeys(wsId);
  if (!keys || !TOOL_SCOPES[tool]) return null;
  const s = getSecrets(wsId).google || {};
  const state = crypto.randomBytes(16).toString("hex");
  const verifier = crypto.randomBytes(32).toString("base64url");
  const extra = also.filter((t) => GOOGLE_TOOLS.includes(t) && t !== tool);
  // "another": a second Google account, only for the websites it holds in Analytics. The first account stays as it is.
  setSecrets(wsId, { google: { ...s, state, verifier, pending: tool, also: extra, another: another && tool === "google-analytics" } });
  const want = [tool, ...extra];
  const scope = Array.from(new Set(["openid", "email", ...want.flatMap((t) => TOOL_SCOPES[t]), ...(want.includes("gmail") && withSend ? [SEND_SCOPE] : [])])).join(" ");
  const p = new URLSearchParams({
    client_id: keys.clientId, redirect_uri: redirectUri(origin), response_type: "code", scope, access_type: "offline", prompt: another ? "consent select_account" : "consent",
    include_granted_scopes: "true", code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: `${wsId}.${state}`,
  });
  return "https://accounts.google.com/o/oauth2/v2/auth?" + p;
}

async function tokenCall(keys: { clientId: string; clientSecret: string; relay: string }, params: Record<string, string>) {
  const to = tokenTarget(keys, params);
  const r = await fetch(to.url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(to.body) }).catch(() => null);
  if (!r) throw new Error("Could not reach Google sign-in. Check the internet connection and try again.");
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.error || "Google did not accept the sign-in.");
  return j;
}

/** Google sends you back here after sign-in. Returns the app that was asked for, every Google app the person allowed ("tools"), and which Google account it was. */
export async function finishGoogle(stateParam: string, code: string, origin: string) {
  const [wsId, state] = String(stateParam).split(".");
  const s = getSecrets(wsId).google || {};
  const keys = appKeys(wsId);
  if (!keys || !s.state || s.state !== state) throw new Error("This sign-in link has expired. Click Connect again.");
  const t = await tokenCall(keys, { code, redirect_uri: redirectUri(origin), grant_type: "authorization_code", code_verifier: s.verifier || "" });
  const granted = String(t.scope || "").split(" ");
  const tool = String(s.pending || "");
  if (TOOL_SCOPES[tool] && !TOOL_SCOPES[tool].every((x) => x === "profile" || granted.includes(x))) throw new Error("Google did not give access. Click Connect again and tick the box on Google's page.");
  // Google lets people untick apps on its page. Only the ones they allowed are connected.
  const tools = [tool, ...(Array.isArray(s.also) ? s.also : [])].filter((x) => GOOGLE_TOOLS.includes(x) && TOOL_SCOPES[x].every((y) => granted.includes(y)));
  let email = "", name = "", picture = "";
  try { const id = JSON.parse(Buffer.from(String(t.id_token).split(".")[1], "base64url").toString()); email = id.email || ""; name = id.given_name || id.name || ""; picture = id.picture || ""; } catch {}
  const more: any[] = Array.isArray(s.more) ? s.more : [];
  if (s.another && s.refreshToken && email && email !== s.email) {
    // A second account: kept beside the first, and only ever used to read Analytics.
    if (!t.refresh_token) throw new Error("Google did not give lasting access to that account. Click Add another Google account again.");
    const rest = more.filter((m) => m.email !== email).slice(-4);
    setSecrets(wsId, { google: { clientId: s.clientId, clientSecret: s.clientSecret, refreshToken: s.refreshToken, accessToken: s.accessToken, expiry: s.expiry, email: s.email, more: [...rest, { email, refreshToken: t.refresh_token, accessToken: t.access_token, expiry: Date.now() + (t.expires_in - 60) * 1000 }] } });
    return { wsId, email, tool, tools: ["google-analytics"], name, picture, another: true };
  }
  setSecrets(wsId, { google: { clientId: s.clientId, clientSecret: s.clientSecret, refreshToken: t.refresh_token || s.refreshToken, accessToken: t.access_token, expiry: Date.now() + (t.expires_in - 60) * 1000, email, more: more.filter((m) => m.email !== email) } });
  return { wsId, email, tool, tools, name, picture, another: false };
}

/** Disconnecting the last Google app also signs this computer out of Google and tells Google to forget the access. */
export async function signOutGoogle(wsId: string) {
  const s = getSecrets(wsId).google || {};
  for (const token of [s.refreshToken, ...(Array.isArray(s.more) ? s.more.map((m: any) => m.refreshToken) : [])]) if (token) await fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(token), { method: "POST" }).catch(() => {});
  setSecrets(wsId, { google: s.clientId ? { clientId: s.clientId, clientSecret: s.clientSecret } : null });
}

/** `who` is the email of an extra Google account (see "another"); left out, it is the account the dashboard was signed in with. */
async function accessToken(wsId: string, who = "") {
  const s = getSecrets(wsId).google;
  const keys = appKeys(wsId);
  if (!s?.refreshToken || !keys) throw new Error("Google is not signed in.");
  if (who) {
    const more: any[] = Array.isArray(s.more) ? s.more : [], m = more.find((x) => x.email === who);
    if (!m?.refreshToken) throw new Error(`${who} is not signed in.`);
    if (m.accessToken && m.expiry > Date.now()) return m.accessToken;
    const t = await tokenCall(keys, { refresh_token: m.refreshToken, grant_type: "refresh_token" });
    setSecrets(wsId, { google: { ...s, more: more.map((x) => (x.email === who ? { ...x, accessToken: t.access_token, expiry: Date.now() + (t.expires_in - 60) * 1000 } : x)) } });
    return t.access_token;
  }
  if (s.accessToken && s.expiry > Date.now()) return s.accessToken;
  const t = await tokenCall(keys, { refresh_token: s.refreshToken, grant_type: "refresh_token" });
  setSecrets(wsId, { google: { ...s, accessToken: t.access_token, expiry: Date.now() + (t.expires_in - 60) * 1000 } });
  return t.access_token;
}
/** The Google accounts whose websites are read: the signed-in one first, then any that were added for Analytics. */
export function googleAccounts(wsId: string): string[] {
  const s = getSecrets(wsId).google || {};
  return s.refreshToken ? [s.email || "", ...(Array.isArray(s.more) ? s.more.map((m: any) => String(m.email)) : [])] : [];
}
export function dropGoogleAccount(wsId: string, email: string) {
  const s = getSecrets(wsId).google || {};
  if (Array.isArray(s.more)) setSecrets(wsId, { google: { ...s, more: s.more.filter((m: any) => m.email !== email) } });
}

async function g(wsId: string, url: string, body?: any, who = "") {
  const r = await fetch(url, { method: body ? "POST" : "GET", headers: { authorization: "Bearer " + (await accessToken(wsId, who)), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `Google answered ${r.status}.`);
  return j;
}

/** Send one plain-text email from the signed-in Gmail account. Used only for team alerts you send yourself. */
export async function sendMail(wsId: string, to: string[], subject: string, text: string) {
  const clean = (v: string) => v.replace(/[\r\n]+/g, " ").trim();
  const raw = [`To: ${to.map(clean).join(", ")}`, `Subject: =?UTF-8?B?${Buffer.from(clean(subject)).toString("base64")}?=`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", Buffer.from(text).toString("base64")].join("\r\n");
  try { await g(wsId, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { raw: Buffer.from(raw).toString("base64url") }); }
  catch (e: any) { throw new Error(/scope|permission|insufficient/i.test(String(e?.message)) ? "Gmail is not allowed to send yet. Allow it first." : String(e?.message || e)); }
}

const PALETTE = ["#0A6CFF", "#1F8F4E", "#D9630B", "#5450E0", "#0E8A8F", "#D6336C", "#B8892B", "#4A4F5A"];
const rows = (rep: any) => (rep.rows || []).map((r: any) => ({ d: r.dimensionValues.map((x: any) => x.value), m: r.metricValues.map((x: any) => Number(x.value) || 0) }));

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Why Google would not give a website's numbers, in words its owner can act on. */
export function siteProblem(e: any) {
  const m = String(e?.message || e || "");
  if (/permission|not have|forbidden|403|insufficient/i.test(m)) return "This Google account can see the website but is not allowed to read its numbers. Ask for the Viewer role in Google Analytics.";
  if (/quota|exhausted|429|rate/i.test(m)) return "Google is limiting how often this website can be read. It is tried again on the next refresh.";
  if (/fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|ETIMEDOUT|network|socket/i.test(m)) return "Google could not be reached. Check the internet connection.";
  return m.slice(0, 160) || "Google did not answer for this website.";
}

/** The website list and its numbers, straight from Google Analytics. Websites are never typed in by hand.
 *  Every website the signed-in accounts can see is on the list, always: one that has no visits, or that Google would not
 *  answer for, is still shown, with a `status` that says so. `call` is Google; a test gives its own. */
export async function syncAnalytics(wsId: string, existing: any[], call: typeof g = g, accounts: string[] = googleAccounts(wsId).slice(1)) {
  const props: { p: any; who: string; account: string }[] = [], listed = new Set<string>(), problems: string[] = [];
  for (const who of ["", ...accounts]) {
    try {
      let page = "";
      for (let n = 0; n < 10; n++) {
        const sum = await call(wsId, "https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200" + (page ? "&pageToken=" + encodeURIComponent(page) : ""), undefined, who);
        for (const a of sum.accountSummaries || []) for (const p of a.propertySummaries || []) {
          if (!p?.property || listed.has(p.property)) continue;
          listed.add(p.property); props.push({ p, who, account: a.displayName || "" });
        }
        page = sum.nextPageToken || "";
        if (!page) break;
      }
    } catch (e) { if (!who) throw e; problems.push(who); /* an added account that stopped answering never hides the first one's websites */ }
  }
  const sites: any[] = [];
  for (const [i, { p, who, account }] of props.slice(0, 60).entries()) {
    const id = "ga-" + String(p.property).split("/")[1];
    const old = existing.find((s) => s.id === id) || {};
    const run = (b: any) => call(wsId, `https://analyticsdata.googleapis.com/v1beta/${p.property}:runReport`, b, who);
    const day = (metrics: string[]) => run({ dateRanges: [{ startDate: "180daysAgo", endDate: "today" }], dimensions: [{ name: "date" }], metrics: metrics.map((name) => ({ name })), limit: 400 });
    // The visits by day are the one report a website needs. It is asked for again, and then in a plainer form, before giving up.
    let daily: any = null, problem = "", leads = true;
    try { daily = await day(["activeUsers", "keyEvents", "sessions"]); }
    catch (first) {
      await pause(call === g ? 900 : 0);
      try { daily = await day(["activeUsers", "keyEvents", "sessions"]); }
      catch { try { daily = await day(["activeUsers", "sessions"]); leads = false; } catch (last) { problem = siteProblem(last || first); } }
    }
    const [src, pages, streams, eng] = daily ? await Promise.all([
      run({ dateRanges: [{ startDate: "28daysAgo", endDate: "today" }], dimensions: [{ name: "sessionDefaultChannelGroup" }], metrics: [{ name: "activeUsers" }], limit: 12 }).catch(() => ({})),
      run({ dateRanges: [{ startDate: "28daysAgo", endDate: "today" }], dimensions: [{ name: "pagePath" }], metrics: [{ name: "activeUsers" }], orderBys: [{ metric: { metricName: "activeUsers" }, desc: true }], limit: 5 }).catch(() => ({})),
      call(wsId, `https://analyticsadmin.googleapis.com/v1beta/${p.property}/dataStreams`, undefined, who).catch(() => ({})),
      // Engagement and time on site: the last 28 days next to the 28 before.
      run({ dateRanges: [{ startDate: "28daysAgo", endDate: "today" }, { startDate: "56daysAgo", endDate: "29daysAgo" }], metrics: [{ name: "engagementRate" }, { name: "averageSessionDuration" }, { name: "sessions" }] }).catch(() => null),
    ]) : [{}, {}, await call(wsId, `https://analyticsadmin.googleapis.com/v1beta/${p.property}/dataStreams`, undefined, who).catch(() => ({})), null];
    const span = engagement(eng);
    const uri = (streams.dataStreams || []).map((s: any) => s.webStreamData?.defaultUri).find(Boolean) || "";
    const days = daily ? rows(daily).map((r: any) => ({ t: Date.UTC(+r.d[0].slice(0, 4), +r.d[0].slice(4, 6) - 1, +r.d[0].slice(6, 8)) + DAY / 2, visitors: r.m[0], leads: leads ? r.m[1] : 0, sessions: (leads ? r.m[2] : r.m[1]) ?? null })) : (old.live?.daily || []);
    const visits = days.reduce((n: number, d: any) => n + (d.visitors || 0), 0);
    sites.push({
      id, name: p.displayName, domain: uri.replace(/^https?:\/\//, "").replace(/\/$/, "") || old.domain || p.displayName, kind: "Website", color: old.color || PALETTE[(i + (hash(id) % 3)) % PALETTE.length],
      gaProperty: p.property, gaAccount: account, googleAccount: who, networks: old.networks || [], metricoolBrand: old.metricoolBrand || { id: "", name: "", matched: false, confirmed: false },
      status: problem ? { state: "error", note: problem, at: Date.now() } : !visits ? { state: "empty", note: uri ? "No visits in the last 180 days." : "No website is set up in this Analytics property yet, so it has no visits.", at: Date.now() } : { state: "fresh", note: "", at: Date.now() },
      live: {
        ...(old.live || {}),
        daily: days,
        ...(span ? { engagement: span.engagement, time: span.time } : {}),
        ...(daily ? { sources: rows(src).map((r: any) => ({ name: r.d[0], visitors: r.m[0] })), pages: rows(pages).map((r: any) => ({ path: r.d[0], visitors: r.m[0] })) } : {}),
      },
    });
  }
  // An added account that could not be reached keeps the websites it brought before.
  for (const who of problems) for (const s of existing) if (s.googleAccount === who && !sites.some((x) => x.id === s.id)) sites.push({ ...s, status: { state: "error", note: `${who} could not be reached. Its last numbers are shown.`, at: Date.now() } });
  return sites;
}

/** Reads the two-period engagement report: rows are tagged date_range_0 (now) and date_range_1 (before). */
export function engagement(rep: any) {
  if (!rep?.rows?.length) return null;
  const at = (n: number) => rep.rows.find((r: any) => (r.dimensionValues || []).some((d: any) => d.value === "date_range_" + n)) || (n === 0 && rep.rows.length === 1 ? rep.rows[0] : null);
  const num = (r: any, i: number) => (r && Number(r.metricValues?.[2]?.value) > 0 ? Number(r.metricValues?.[i]?.value) || 0 : null);
  const a = at(0), b = at(1);
  if (num(a, 0) == null) return null;
  return { engagement: { rate: num(a, 0) as number, prev: num(b, 0) }, time: { sec: num(a, 1) as number, prev: num(b, 1) } };
}

/** Who is on the websites right now: Google's count for the last 30 minutes, minute by minute, and the busiest page. */
export async function realtime(wsId: string, properties: string[]) {
  const minutes = Array.from({ length: 30 }, () => 0), pages = new Map<string, number>();
  let n = 0, ok = 0;
  await Promise.all(properties.slice(0, 12).map(async (p) => {
    try {
      const url = `https://analyticsdata.googleapis.com/v1beta/${p}:runRealtimeReport`;
      const [byMin, byPage] = await Promise.all([
        g(wsId, url, { dimensions: [{ name: "minutesAgo" }], metrics: [{ name: "activeUsers" }], limit: 40 }),
        g(wsId, url, { dimensions: [{ name: "unifiedScreenName" }], metrics: [{ name: "activeUsers" }], orderBys: [{ metric: { metricName: "activeUsers" }, desc: true }], limit: 3 }),
      ]);
      for (const r of rows(byMin)) { const i = 29 - Number(r.d[0]); if (i >= 0 && i < 30) minutes[i] += r.m[0]; }
      // The total is Google's own count of different people, not the sum of the minutes.
      n += Number(byMin.totals?.[0]?.metricValues?.[0]?.value) || Number((await g(wsId, url, { metrics: [{ name: "activeUsers" }] })).rows?.[0]?.metricValues?.[0]?.value) || 0;
      for (const r of rows(byPage)) pages.set(r.d[0], (pages.get(r.d[0]) || 0) + r.m[0]);
      ok++;
    } catch { /* one website not answering leaves the others standing */ }
  }));
  return { ok: ok > 0, n, minutes, pages: [...pages].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([path, v]) => ({ path, n: v })), note: ok ? "" : "Google Analytics gave no live reading just now." };
}

export async function syncCalendar(wsId: string, now: number) {
  const p = new URLSearchParams({ timeMin: new Date(now - DAY).toISOString(), timeMax: new Date(now + 8 * DAY).toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "60" });
  const j = await g(wsId, "https://www.googleapis.com/calendar/v3/calendars/primary/events?" + p);
  return (j.items || []).filter((e: any) => e.status !== "cancelled" && (e.start?.dateTime || e.start?.date)).map((e: any) => ({
    id: "gcal-" + e.id, title: e.summary || "Busy", start: Date.parse(e.start.dateTime || e.start.date + "T09:00:00"), end: Date.parse(e.end?.dateTime || e.end?.date || e.start.dateTime || e.start.date),
    with: (e.attendees || []).filter((a: any) => !a.self).slice(0, 3).map((a: any) => a.displayName || a.email).join(", "), scope: null, kind: /deadline|due/i.test(e.summary || "") ? "deadline" : "meeting", url: e.htmlLink,
  }));
}

/** Unread inbox mail: sender, subject and time only. The body is never read (the sign-in does not allow it). */
/** An unread email is one to answer when Gmail marked it important, or when a person wrote it: not a newsletter, a receipt or a notice. */
export function mailNeedsReply(labels: string[], from: string) {
  if (labels.some((l) => /^CATEGORY_(PROMOTIONS|SOCIAL|UPDATES|FORUMS)$/.test(l))) return false;
  if (/no-?reply|do-?not-?reply|notifications?@|newsletter|mailer-daemon|digest@|updates?@|billing@|receipts?@|invoice|noreply/i.test(from)) return false;
  return labels.includes("IMPORTANT") || labels.includes("CATEGORY_PERSONAL");
}
/** An email that needs a reply, as a "needs you" item with its next action. */
export function mailItem(m: any, owner: string, now: number) {
  return {
    id: m.id, actionKey: "gmail:" + m.id, kind: "reply", title: `Reply to ${m.from}: ${m.subject}`, nextStep: `Open the email from ${m.from} in Gmail and reply.`,
    scope: m.scope ?? null, scopeLabel: m.scopeLabel || undefined, owner, waitingOn: "me", due: null, receivedAt: m.at,
    sources: [{ tool: "gmail", label: m.subject, ref: m.from, url: m.url }],
    evidence: "needs-context", evidenceNote: "Brought in from Gmail. Only the sender and the subject are read, so how much it matters is left unknown.",
    missing: "how much it matters", lastVerified: now, factors: {}, status: "open",
  };
}

/** A mail link that opens in the connected account's own mailbox, whichever accounts the browser is signed in to. */
export const mailUrl = (me: string, where: string) => `https://mail.google.com/mail/${me ? "?authuser=" + encodeURIComponent(me) : "u/0/"}#${where}`;

export async function syncGmail(wsId: string) {
  const me = getSecrets(wsId).google?.email || "";
  const list = await g(wsId, "https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=INBOX&labelIds=UNREAD&maxResults=15");
  const out: any[] = [];
  for (const m of list.messages || []) {
    const d = await g(wsId, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`);
    const h = (n: string) => (d.payload?.headers || []).find((x: any) => x.name.toLowerCase() === n)?.value || "";
    out.push({ id: "gm-" + m.id, tool: "gmail", from: h("from").replace(/<.*>/, "").replace(/"/g, "").trim() || h("from"), subject: h("subject") || "(no subject)", preview: "", at: Number(d.internalDate) || Date.now(), needsReply: mailNeedsReply(d.labelIds || [], h("from")), scope: null, scopeLabel: "", url: mailUrl(me, "inbox/" + d.threadId) });
  }
  return out;
}

/** Emails you sent to one address, looked for in your last 60 sent emails. Only who, subject and time: the sign-in cannot read the body. */
export async function sentTo(wsId: string, email: string) {
  const want = email.trim().toLowerCase();
  const me = getSecrets(wsId).google?.email || "";
  const list = await g(wsId, "https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=SENT&maxResults=60");
  const ids: any[] = list.messages || [], out: any[] = [];
  for (let i = 0; i < ids.length; i += 10) {
    const got = await Promise.all(ids.slice(i, i + 10).map((m) => g(wsId, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject`).catch(() => null)));
    for (const d of got) { const row = d && sentRow(d, want, me); if (row) out.push(row); }
  }
  return out.sort((x, y) => y.at - x.at);
}

/** One sent email as the Your team page shows it, or null when it did not go to this address. */
export function sentRow(d: any, want: string, me = "") {
  const h = (n: string) => (d.payload?.headers || []).filter((x: any) => String(x.name).toLowerCase() === n).map((x: any) => String(x.value)).join(", ");
  const to: string[] = (h("to") + ", " + h("cc")).toLowerCase().match(/[^\s<>,;"']+@[^\s<>,;"']+/g) || [];
  if (!want || !to.includes(want)) return null;
  return { id: "gm-" + d.id, subject: h("subject") || "(no subject)", at: Number(d.internalDate) || 0, url: mailUrl(me, "all/" + (d.threadId || d.id)) };
}

export async function syncDrive(wsId: string) {
  const p = new URLSearchParams({ orderBy: "modifiedTime desc", pageSize: "20", fields: "files(id,name,mimeType,modifiedTime,webViewLink,owners(displayName))", q: "trashed = false" });
  const j = await g(wsId, "https://www.googleapis.com/drive/v3/files?" + p);
  const type = (m: string) => (/spreadsheet/.test(m) ? "sheet" : /folder/.test(m) ? "folder" : /video/.test(m) ? "video" : "doc");
  return (j.files || []).map((f: any) => ({ id: "gd-" + f.id, name: f.name, type: type(f.mimeType || ""), modified: Date.parse(f.modifiedTime), owner: f.owners?.[0]?.displayName || "", scope: null, scopeLabel: "", url: f.webViewLink || "#" }));
}
