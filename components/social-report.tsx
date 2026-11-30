"use client";
// Social numbers that came from a file, shown in full: every network the file holds, every number it gives for each one,
// its posts and its audience. Every number is a button that says what it is, where it came from and how it moved.
import React, { useState } from "react";
import { compact } from "@/lib/format";
import { HBars } from "@/components/charts";
import { Icon, Section } from "@/components/ui";

const COLOR: Record<string, string> = { instagram: "#E1306C", facebook: "#1877F2", tiktok: "#12B5A5", youtube: "#E5372B", linkedin: "#0A66C2", pinterest: "#BD081C", x: "#6B7280", threads: "#6B7280", bluesky: "#1185FE", twitch: "#9146FF", google: "#34A853" };
const colorOf = (id: string) => COLOR[id] || "#B8892B";
const full = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
const day = (t: number | null) => (t ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "");
type Stat = { label: string; value: number; pct: number | null };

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

function Posts({ posts, showNet }: { posts: any[]; showNet?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const list = all ? posts : posts.slice(0, 6);
  return (
    <div className="card group">
      {list.map((p, i) => (
        <div key={i} className="soc-post">
          <button type="button" className="row flush" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
            <span className="soc-rank num">{i + 1}</span>
            <span className="row-main"><span className="row-title" style={{ display: "block" }}>{p.text}</span><span className="row-sub">{showNet && p.network ? p.network + " · " : ""}{p.when}</span></span>
            <span style={{ textAlign: "right", flex: "none" }}><span className="num" style={{ fontWeight: 650, display: "block" }}>{p.views == null ? "·" : full(p.views)}</span><span className="t-foot faint">views</span></span>
            <Icon name="chevron" size={15} className={"chev caret" + (open === i ? " open" : "")} />
          </button>
          {open === i && (
            <div className="soc-stats">
              {(p.stats && p.stats.length ? p.stats : [["Views", p.views == null ? "Not in the file" : full(p.views)], ["Interactions", p.interactions == null ? "Not in the file" : full(p.interactions)]]).map((s: [string, string], k: number) => <span key={k}><span className="t-cap">{s[0]}</span><b className="num">{s[1]}</b></span>)}
              {p.stats && p.interactions != null && !p.stats.some((s: [string, string]) => /interactions/i.test(s[0])) && <span><span className="t-cap">Interactions</span><b className="num">{full(p.interactions)}</b></span>}
            </div>
          )}
        </div>
      ))}
      {posts.length > 6 && <button type="button" className="row flush" onClick={() => setAll((a) => !a)}><span className="row-main"><span className="row-title">{all ? "Show fewer" : `Show all ${posts.length} posts`}</span></span></button>}
    </div>
  );
}

export function SocialReport({ d }: { d: any }) {
  const nets: any[] = d.networks, rich = d.rich || {}, totals: Record<string, Stat> | null = d.file?.totals || null;
  const period = d.file?.from && d.file?.to ? `${day(d.file.from)} to ${day(d.file.to)}` : "";
  const [measure, setMeasure] = useState<string>("impressions");
  const [pick, setPick] = useState<string>(nets[0]?.id || "");
  const [stat, setStat] = useState<string>("");
  const n = nets.find((x) => x.id === pick) || nets[0], r = n ? rich[n.id] || {} : {};
  const KEYS: [string, string][] = [["followers", "Followers"], ["impressions", "Impressions"], ["interactions", "Interactions"], ["posts", "Posts"]];
  const valueOf = (x: any, key: string) => rich[x.id]?.sum?.[key]?.value ?? (key === "followers" ? x.followers : key === "impressions" ? x.reach : key === "interactions" ? rich[x.id]?.interactions : rich[x.id]?.posts) ?? 0;
  const headline: Stat[] = totals ? KEYS.filter(([k]) => totals[k]).map(([k, label]) => ({ ...totals[k], label })) : [];
  const groups: { title: string; items: Stat[] }[] = r.groups?.length ? r.groups : n ? [{ title: "The numbers in the file", items: [{ label: r.reachLabel || "Reach", value: n.reach, pct: n.reachPrev ? ((n.reach - n.reachPrev) / n.reachPrev) * 100 : null }, { label: "Followers", value: n.followers, pct: null }] }] : [];
  const chosen = groups.flatMap((g) => g.items.map((s) => ({ s, where: g.title }))).find((x) => x.where + "|" + x.s.label === stat);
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

      <Section title={`${nets.length} network${nets.length === 1 ? "" : "s"}`} i={1}>
        <div className="soc-nets">
          {nets.map((x) => (
            <button type="button" key={x.id} className={"soc-net" + (x.id === n?.id ? " on" : "")} style={{ ["--c" as any]: colorOf(x.id) }} aria-pressed={x.id === n?.id} onClick={() => { setPick(x.id); setStat(""); }}>
              <span className="flex items-center gap-2"><i className="soc-dot" /><span className="t-head">{x.name}</span></span>
              <span className="t-mid num" style={{ display: "block", marginTop: 12 }}>{compact(x.reach)}</span>
              <span className="t-foot faint">{(rich[x.id]?.reachLabel || "Reach").toLowerCase()}</span>
              <span className="soc-mini"><span><b className="num">{compact(x.followers)}</b> followers</span>{rich[x.id]?.posts != null && <span><b className="num">{rich[x.id].posts}</b> posts</span>}</span>
            </button>
          ))}
        </div>
      </Section>

      {n && (
        <Section i={2}>
          <div className="card pad soc-detail" style={{ ["--c" as any]: colorOf(n.id) }}>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="flex items-center gap-2"><i className="soc-dot" /><h2 className="t-mid">{n.name}</h2></span>
              <span className="chip"><Icon name="files" size={13} />{r.from || d.file?.name}{period ? " · " + period : ""}</span>
            </div>
            {groups.map((g) => (
              <div key={g.title} style={{ marginTop: 20 }}>
                <div className="t-cap" style={{ marginBottom: 8 }}>{g.title}</div>
                <div className="soc-tiles">{g.items.map((s) => <Tile key={s.label} s={s} on={stat === g.title + "|" + s.label} onPick={() => setStat(stat === g.title + "|" + s.label ? "" : g.title + "|" + s.label)} />)}</div>
                {chosen && chosen.where === g.title && <Why s={chosen.s} where={g.title} period={period} file={r.from || d.file?.name || "the file"} />}
              </div>
            ))}
            <p className="t-foot faint" style={{ marginTop: 16 }}>Pick any number to see what it is and how it moved.</p>
          </div>
          {r.top?.length > 0 && <div style={{ marginTop: 16 }}><div className="sec-head"><h2 className="sec-title">{n.name} posts, most viewed first</h2></div><Posts posts={r.top} /></div>}
          {r.lists?.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <div className="sec-head"><h2 className="sec-title">Who follows {n.name}</h2></div>
              <div className="grid-auto">{r.lists.map((l: any) => <div className="card pad" key={l.title}><div className="t-head" style={{ marginBottom: 14 }}>{l.title}</div><HBars format={(v) => v.toLocaleString("en-US", { maximumFractionDigits: 1 }) + "%"} rows={l.rows.slice(0, 8).map((x: [string, number]) => ({ label: x[0], value: x[1], color: colorOf(n.id) }))} /></div>)}</div>
            </div>
          )}
        </Section>
      )}

      {d.file?.top?.length > 0 && <Section title="Top posts across every network" i={3}><Posts posts={d.file.top} showNet /></Section>}
    </>
  );
}
