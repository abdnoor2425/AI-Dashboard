// The edition switch: everyone gets the standard dashboard unless edition.json says "simple".
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appLinks, edition, editionSite } from "../lib/server/edition.ts";
import { pick } from "../scripts/update.mjs";

test("the dashboard is the standard one unless the folder says simple", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aid-edition-"));
  assert.equal(edition(dir, undefined), "standard", "no file");
  fs.writeFileSync(path.join(dir, "edition.json"), "not json");
  assert.equal(edition(dir, undefined), "standard", "a broken file");
  fs.writeFileSync(path.join(dir, "edition.json"), JSON.stringify({ edition: "something else" }));
  assert.equal(edition(dir, undefined), "standard", "an unknown word");
  fs.writeFileSync(path.join(dir, "edition.json"), JSON.stringify({ edition: "simple" }));
  assert.equal(edition(dir, undefined), "simple");
  assert.equal(edition(dir, "standard"), "standard", "the environment wins");
  assert.equal(edition(dir, "nonsense"), "simple", "an unknown environment word is ignored");
});

test("the simple edition's buttons open Gmail, Linear and Search Console in the connected account", () => {
  const plain = appLinks();
  assert.equal(plain.gmail, "https://mail.google.com/mail/u/0/#inbox");
  assert.equal(plain.linear, "https://linear.app/");
  assert.equal(plain.console, "https://search.google.com/search-console");
  assert.equal(plain.reviews, "");
  const mine = appLinks("dana+work@example.com", "https://videos.example.com");
  assert.equal(mine.gmail, "https://mail.google.com/mail/?authuser=dana%2Bwork%40example.com#inbox");
  assert.equal(mine.console, "https://search.google.com/search-console?authuser=dana%2Bwork%40example.com");
  assert.equal(mine.reviews, "https://videos.example.com");
  assert.equal(appLinks("", "javascript:alert(1)").reviews, "", "only web links are passed on");
});

test("the screens that the switch changes exist, and stay off without it", () => {
  const read = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "..", f), "utf8");
  const simple = read("ui/js/57-simple.js");
  assert.match(simple, /const SIMPLE=BOOT\.edition==='simple'/);
  for (const word of ["Open Gmail", "Open Linear", "Open Search Console", "Open the video site"]) assert.ok(simple.includes(word), word);
  assert.match(read("ui/js/20-overview.js"), /if\(SIMPLE&&!sxFull\)\{sxOverview\(\);return\}/);
  assert.match(read("ui/shell.html"), /id="p-simple"/);
});

test("the update command only accepts a plain branch name", () => {
  assert.equal(pick("", "main"), "main", "with nothing asked, the copy stays on its own edition");
  assert.equal(pick("sam", "main"), "sam");
  assert.equal(pick("claude/some-branch", "main"), "claude/some-branch");
  for (const bad of ["--upload-pack=x", "a b", "../x", "x;y", "$(x)"]) assert.equal(pick(bad, "main"), "", bad);
});

test("an edition can name the video site its Reviews button opens", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aid-edition-"));
  assert.equal(editionSite(dir), "", "no file");
  fs.writeFileSync(path.join(dir, "edition.json"), JSON.stringify({ edition: "simple", reviews: "https://videos.example.com/" }));
  assert.equal(editionSite(dir), "https://videos.example.com/");
  fs.writeFileSync(path.join(dir, "edition.json"), JSON.stringify({ edition: "simple", reviews: "javascript:alert(1)" }));
  assert.equal(editionSite(dir), "", "only a secure web link is used");
});
