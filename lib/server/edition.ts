// Which edition of the dashboard this copy is. Everyone gets "standard". The "simple" edition keeps every page,
// but Overview becomes one calm screen, and Needs you and Website become buttons that open the real apps.
// The answer is one word in edition.json at the top of the folder, so a branch can differ from main in that file alone.
import fs from "node:fs";
import path from "node:path";

export type Edition = "standard" | "simple";

export function edition(root = process.cwd(), env: string | undefined = process.env.AID_EDITION): Edition {
  if (env === "simple" || env === "standard") return env;
  try { return JSON.parse(fs.readFileSync(path.join(root, "edition.json"), "utf8")).edition === "simple" ? "simple" : "standard"; } catch { return "standard"; }
}

/** The video site this edition's Reviews button opens, when edition.json names one. It wins over the connected site's own address. */
export function editionSite(root = process.cwd()): string {
  try { const u = String(JSON.parse(fs.readFileSync(path.join(root, "edition.json"), "utf8")).reviews || ""); return /^https:\/\//i.test(u) ? u : ""; } catch { return ""; }
}

/** The apps the simple edition opens. With the connected Google account known, Google opens in that account. */
export function appLinks(email = "", reviews = "") {
  const who = email ? "?authuser=" + encodeURIComponent(email) : "";
  return {
    gmail: `https://mail.google.com/mail/${who || "u/0/"}#inbox`,
    linear: "https://linear.app/",
    console: "https://search.google.com/search-console" + who,
    reviews: /^https?:\/\//i.test(reviews) ? reviews : "",
  };
}
