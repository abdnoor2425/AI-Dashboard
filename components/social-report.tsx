"use client";
// Social numbers that came from a file. The posts lead: each one shows its own picture, opens in a viewer with the real post and its
// numbers, and links to where it lives. The headline numbers sit above, and every other number the file gives is one fold away.
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { compact } from "@/lib/format";
import { embedOf } from "@/lib/social-file";
import { HBars } from "@/components/charts";
import { Fold, Icon, Section } from "@/components/ui";

const COLOR: Record<string, string> = { instagram: "#E1306C", facebook: "#1877F2", tiktok: "#12B5A5", youtube: "#E5372B", linkedin: "#0A66C2", pinterest: "#BD081C", x: "#6B7280", threads: "#6B7280", bluesky: "#1185FE", twitch: "#9146FF", google: "#34A853" };
const colorOf = (id: string) => COLOR[id] || "#B8892B";
const idOfName = (name?: string) => String(name || "").toLowerCase().replace(/[^a-z]/g, "");
const full = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
const day = (t: number | null) => (t ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "");
type Stat = { label: string; value: number; pct: number | null };
type Post = { at: number; when: string; text: string; views: number | null; interactions: number | null; network?: string; stats?: [string, string][]; url?: string; pic?: string };

function Pct({ p }: { p: number | null | undefined }) {
  if (p == null) return null;
  const flat = Math.abs(p) < 0.005;
  return <span className={"delta num " + (flat ? "flat" : p > 0 ? "up" : "down")}>{flat ? "Steady" : (p > 0 ? "+" : "−") + Math.abs(p).toLocaleString("en-US", { maximumFractionDigits: 1 }) + "%"}</span>;
}
/** What the number was in the period before, worked back from the change the file gives. */
const before = (s: Stat) => (s.pct == null || s.pct <= -100 ? null : s.value / (1 + s.pct / 100));

function Tile({ s, on, onPick, big }: { s: Stat; on: boolean; onPick: () => void; big?: boolean }) {
  return (
    <button type="button" className={"soc-tile" + (on ? " on" : "")} aria-pressed={on} onClick={onPick}>
      <span className="t-cap">{s.label}</span>
      <span className={(big ? "t-big" : "t-mid") + " num"} style={{ display: "block", marginTop: 6 }}>{full(s.value)}</span>
      <span style={{ display: "block", marginTop: 8, minHeight: 22 }}>{s.pct != null ? <Pct p={s.pct} /> : <span className="t-foot faint">This period</span>}</span>
    </button>
  );
}

function Why({ s, where, period, file }: { s: Stat; where: string; period: string; file: string }) {
  const was = before(s);
  return (
    <div className="soc-why" role="status">
      <Icon name="eye" size={15} />
      <span><b>{s.label}: {full(s.value)}</b>{period ? ` for ${period}` : ""}. {s.pct == null ? "The file gives no earlier period to compare with." : was == null ? "There was nothing in the period before." : `${s.pct >= 0 ? "Up" : "Down"} ${Math.abs(s.pct).toLocaleString("en-US", { maximumFractionDigits: 1 })}% on the period before, when it was about ${full(Math.round(was * 100) / 100)}.`} From “{where}” in {file}.</span>
    </div>
  );
}

const statsOf = (p: Post): [string, string][] => {
  const s: [string, string][] = p.stats && p.stats.length ? p.stats.slice() : [["Views", p.views == null ? "Not in the file" : full(p.views)]];
  if (p.interactions != null && !s.some((x) => /interactions/i.test(x[0]))) s.push(["Interactions", full(p.interactions)]);
  return s;
};
const picOf = (p: Post) => (p.pic ? "/api/social/pic?id=" + encodeURIComponent(p.pic) : "");

/** One post as a picture card. The picture is the one in the report, so it is the real post. */
function PostCard({ p, rank, showNet, onOpen }: { p: Post; rank: number; showNet?: boolean; onOpen: () => void }) {
  const c = colorOf(idOfName(p.network));
  return (
    <button type="button" className="soc-card" style={{ ["--c" as any]: c }} onClick={onOpen} aria-label={`Open post: ${p.text}`}>
      <span className="soc-shot">
        {p.pic ? <img src={picOf(p)} alt="" loading="lazy" /> : <span className="soc-noshot"><Icon name="social" size={22} /></span>}
        <span className="soc-rankb num">{rank}</span>
        <span className="soc-views"><b className="num">{p.views == null ? "·" : compact(p.views)}</b> views</span>
      </span>
      <span className="soc-cardt">{p.text}</span>
      <span className="soc-cardm">{showNet && p.network ? <><i className="soc-dot" />{p.network} · </> : null}{p.when}</span>
    </button>
  );
}

/** The post itself, shown in the dashboard: the network's own player where it has one, the report's picture where it does not,
 *  with every number the file gives for it beside it. The player only loads when a post is opened. */
function Viewer({ p, onClose, onStep, at, of }: { p: Post; onClose: () => void; onStep: (d: number) => void; at: number; of: number }) {
  const embed = p.url ? embedOf(p.url) : null, c = colorOf(idOfName(p.network));
  const [live, setLive] = useState(true);
  useEffect(() => { setLive(true); }, [p.url]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); else if (e.key === "ArrowRight") onStep(1); else if (e.key === "ArrowLeft") onStep(-1); };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  }, [onClose, onStep]);
  // Drawn at the top of the page, so nothing it sits inside can clip it or move it.
  const mark = useRef<HTMLSpanElement>(null), [host, setHost] = useState<Element | null>(null);
  useEffect(() => { setHost(mark.current?.closest(".lg") || document.body); }, []);
  if (!host) return <span ref={mark} hidden />;
  return createPortal(
    <div className="soc-viewer" role="dialog" aria-modal="true" aria-label="Post" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="soc-vbox" style={{ ["--c" as any]: c }}>
        <div className={"soc-stage" + (embed && live ? " " + embed.shape : "")}>
          {embed && live ? <iframe key={embed.src} src={embed.src} title="The post" loading="lazy" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
            : p.pic ? <img src={picOf(p)} alt="" /> : <span className="soc-noshot"><Icon name="social" size={30} /></span>}
        </div>
        <div className="soc-vside">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2"><i className="soc-dot" /><span className="t-head">{p.network || "Post"}</span></span>
            <span className="flex items-center gap-1">
              {of > 1 && <><button type="button" className="btn sm" aria-label="Previous post" disabled={at <= 0} onClick={() => onStep(-1)}><span style={{ display: "flex", transform: "rotate(180deg)" }}><Icon name="chevron" size={14} /></span></button><button type="button" className="btn sm" aria-label="Next post" disabled={at >= of - 1} onClick={() => onStep(1)}><Icon name="chevron" size={14} /></button></>}
              <button type="button" className="btn sm" aria-label="Close" onClick={onClose} autoFocus>Close</button>
            </span>
          </div>
          <div className="t-foot faint" style={{ marginTop: 10 }}>{p.when}{of > 1 ? ` · post ${at + 1} of ${of}` : ""}</div>
          <p className="soc-vtext">{p.text}</p>
          <div className="soc-vstats">{statsOf(p).map((s, k) => <span key={k}><span className="t-cap">{s[0]}</span><b className="num">{s[1]}</b></span>)}</div>
          <div className="flex gap-2 flex-wrap" style={{ marginTop: "auto", paddingTop: 16 }}>
            {p.url && <a className="btn primary" href={p.url} target="_blank" rel="noreferrer noopener">Open on {p.network || "the network"} <span aria-hidden="true">↗</span></a>}
            {embed && p.pic && <button type="button" className="btn" onClick={() => setLive((v) => !v)}>{live ? "Show the picture" : "Play the post"}</button>}
          </div>
          {!embed && <p className="t-foot faint" style={{ marginTop: 10 }}>{p.url ? "This network does not let a post play inside another app, so the picture is from the report." : "The file has no link for this post."}</p>}
        </div>
      </div>
    </div>,
    host,
  );
}

function Posts({ posts, showNet }: { posts: Post[]; showNet?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const list = all ? posts : posts.slice(0, 8);
  return (
    <>
      <div className="soc-grid">{list.map((p, i) => <PostCard key={i} p={p} rank={i + 1} showNet={showNet} onOpen={() => setOpen(i)} />)}</div>
      {posts.length > 8 && <div style={{ marginTop: 12 }}><button type="button" className="btn" onClick={() => setAll((a) => !a)}>{all ? "Show fewer" : `Show all ${posts.length} posts`}</button></div>}
      {open != null && posts[open] && <Viewer p={posts[open]} at={open} of={posts.length} onClose={() => setOpen(null)} onStep={(d) => setOpen((o) => (o == null ? o : Math.min(posts.length - 1, Math.max(0, o + d))))} />}
    </>
  );
}

export function SocialReport({ d }: { d: any }) {
  const nets: any[] = d.networks, rich = d.rich || {}, totals: Record<string, Stat> | null = d.file?.totals || null;
  const period = d.file?.from && d.file?.to ? `${day(d.file.from)} to ${day(d.file.to)}` : "";
  const [measure, setMeasure] = useState<string>("impressions");
  const [pick, setPick] = useState<string>(nets[0]?.id || "");
  const [stat, setStat] = useState<string>("");
  const [more, setMore] = useState(false);
  const n = nets.find((x) => x.id === pick) || nets[0], r = n ? rich[n.id] || {} : {};
  const KEYS: [string, string][] = [["followers", "Followers"], ["impressions", "Impressions"], ["interactions", "Interactions"], ["posts", "Posts"]];
  const valueOf = (x: any, key: string) => rich[x.id]?.sum?.[key]?.value ?? (key === "followers" ? x.followers : key === "impressions" ? x.reach : key === "interactions" ? rich[x.id]?.interactions : rich[x.id]?.posts) ?? 0;
  const headline: Stat[] = totals ? KEYS.filter(([k]) => totals[k]).map(([k, label]) => ({ ...totals[k], label })) : [];
  const groups: { title: string; items: Stat[] }[] = r.groups?.length ? r.groups : n ? [{ title: "The numbers in the file", items: [{ label: r.reachLabel || "Reach", value: n.reach, pct: n.reachPrev ? ((n.reach - n.reachPrev) / n.reachPrev) * 100 : null }, { label: "Followers", value: n.followers, pct: null }] }] : [];
  const chosen = groups.flatMap((g) => g.items.map((s) => ({ s, where: g.title }))).find((x) => x.where + "|" + x.s.label === stat);
  const count = groups.reduce((a, g) => a + g.items.length, 0);
  // The four numbers of the chosen network, in one line instead of four boxes.
  const strip: Stat[] = n ? KEYS.map(([k, label]) => { const s = r.sum?.[k]; return s ? { ...s, label } : { label, value: valueOf(n, k), pct: null }; }) : [];
  return (
    <>
      {headline.length > 0 && (
        <Section>
          <div className="soc-tiles four">{headline.map((s) => { const key = KEYS.find(([, l]) => l === s.label)![0]; return <Tile key={key} s={s} big on={measure === key} onPick={() => setMeasure(key)} />; })}</div>
          <div className="card pad" style={{ marginTop: 12 }}>
            <div className="flex items-center justify-between flex-wrap gap-2"><span className="t-head">{KEYS.find(([k]) => k === measure)?.[1]} by network</span>{period && <span className="chip">{period}</span>}</div>
            <div style={{ marginTop: 16 }}><HBars format={full} rows={nets.slice().sort((a, b) => valueOf(b, measure) - valueOf(a, measure)).map((x) => { const s = rich[x.id]?.sum?.[measure]; return { label: x.name, value: valueOf(x, measure), color: colorOf(x.id), sub: s?.pct != null ? (s.pct >= 0 ? "+" : "−") + Math.abs(s.pct).toLocaleString("en-US", { maximumFractionDigits: 1 }) + "%" : "" }; })} /></div>
          </div>
        </Section>
      )}

      {d.file?.top?.length > 0 && <Section title="Top posts" i={1} action={<span className="t-foot">Across every network · open one to watch it</span>}><Posts posts={d.file.top} showNet /></Section>}

      {n && (
        <Section title="By network" i={2}>
          <div className="soc-tabs" role="tablist" aria-label="Networks">
            {nets.map((x) => (
              <button type="button" role="tab" key={x.id} className={"soc-tab" + (x.id === n.id ? " on" : "")} style={{ ["--c" as any]: colorOf(x.id) }} aria-selected={x.id === n.id} onClick={() => { setPick(x.id); setStat(""); }}>
                <i className="soc-dot" /><span>{x.name}</span><b className="num">{compact(x.reach)}</b>
              </button>
            ))}
          </div>
          <div className="soc-strip" style={{ ["--c" as any]: colorOf(n.id) }}>
            {strip.map((s) => <span key={s.label}><span className="t-cap">{s.label}</span><b className="t-mid num">{full(s.value)}</b>{s.pct != null && <Pct p={s.pct} />}</span>)}
            <span className="soc-from"><Icon name="files" size={13} />{r.from || d.file?.name}{period ? " · " + period : ""}</span>
          </div>
          {r.top?.length > 0 && <div style={{ marginTop: 18 }}><div className="sec-head"><h2 className="sec-title">{n.name} posts, most viewed first</h2></div><Posts key={n.id} posts={r.top} /></div>}
          {r.lists?.length > 0 && (
            <div style={{ marginTop: 22 }}>
              <div className="sec-head"><h2 className="sec-title">Who follows {n.name}</h2></div>
              <div className="grid-auto">{r.lists.map((l: any) => <div className="card pad" key={l.title}><div className="t-head" style={{ marginBottom: 14 }}>{l.title}</div><HBars format={(v) => v.toLocaleString("en-US", { maximumFractionDigits: 1 }) + "%"} rows={l.rows.slice(0, 8).map((x: [string, number]) => ({ label: x[0], value: x[1], color: colorOf(n.id) }))} /></div>)}</div>
            </div>
          )}
          {count > 0 && (
            <div className="card soc-detail" style={{ ["--c" as any]: colorOf(n.id), marginTop: 22 }}>
              <button type="button" className="row flush" aria-expanded={more} onClick={() => setMore((m) => !m)}>
                <span className="row-main"><span className="row-title">Every {n.name} number in the file</span><span className="row-sub">{count} numbers in {groups.length} {groups.length === 1 ? "group" : "groups"}. Pick any to see what it is and how it moved.</span></span>
                <Icon name="chevron" size={15} className={"chev caret" + (more ? " open" : "")} />
              </button>
              <Fold open={more}>
                <div style={{ padding: "0 18px 18px" }}>
                  {groups.map((g) => (
                    <div key={g.title} style={{ marginTop: 16 }}>
                      <div className="t-cap" style={{ marginBottom: 8 }}>{g.title}</div>
                      <div className="soc-tiles">{g.items.map((s) => <Tile key={s.label} s={s} on={stat === g.title + "|" + s.label} onPick={() => setStat(stat === g.title + "|" + s.label ? "" : g.title + "|" + s.label)} />)}</div>
                      {chosen && chosen.where === g.title && <Why s={chosen.s} where={g.title} period={period} file={r.from || d.file?.name || "the file"} />}
                    </div>
                  ))}
                </div>
              </Fold>
            </div>
          )}
        </Section>
      )}
    </>
  );
}
