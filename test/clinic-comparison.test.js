// Clinic comparison on / and /pricing, from Demand Gen's signed copy
// (copy/homepage-clinic-fix-2026-12-02.md, sha8 e1addaa1, Final Dec 2 12:53 AM MT).
// Scope: homepage and /pricing comparison only. Strings are byte-exact.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const defaults = require("../pricing-defaults.js");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const LEAD =
  "Salt Lake area clinics charge about $95 a session on average. That's around $1,900 for 20 sessions or $3,800 for 40. Renting a chamber from us is $729 for one month, and it stays in your home the whole time.";
const HEADING = "A chamber at home, or the clinic";
const LABEL = "Salt Lake Area Hyperbaric Clinics";
const SUB_CLINIC = "a session on average";
const LI_CLINIC = "About $1,900 for 20 sessions, or $3,800 for 40";
const SUB_HOME = "on a 1-month rental. It's $529 a month on a 12-month term.";
const UNDER9 = ", or under $9 a session if you use it twice a day";
const LI_HOME_A = "<li>1.5 ATA chamber in your home</li><li>Use it on your own schedule</li><li>No per-session fees</li>";
const LI_ANNUAL = 'A 12-month rental is $<span id="cmpAnnual">6,348</span> total' + UNDER9 + "</li>";

// [file, id, exact new string]
const NEW = [
  ["index.html", "row 1", `<h2>${HEADING}</h2>`],
  ["index.html", "row 2", `<p class="lead">${LEAD}</p>`],
  ["index.html", "row 3", `<div class="tag">${LABEL}</div>`],
  ["index.html", "row 4", '<div class="big">About $95</div>'],
  ["index.html", "row 5", `<div class="sub">${SUB_CLINIC}</div>`],
  ["index.html", "row 6", `<li>Drive to the clinic</li><li>Stick to their hours</li><li>Pay per visit</li><li>${LI_CLINIC}</li>`],
  ["index.html", "row 7", '<div class="big">$729<small style="font-size:14px;color:var(--muted);font-weight:500"> a month</small></div>'],
  ["index.html", "row 8", `<div class="sub">${SUB_HOME}</div>`],
  ["index.html", "row 9", LI_HOME_A + "<li>" + LI_ANNUAL],
  ["pricing.html", "row 16", `<h2>${HEADING}</h2>`],
  ["pricing.html", "row 17", `<p>${LEAD}</p>`],
  ["pricing.html", "row 18", `<div class="tag">${LABEL}</div>`],
  ["pricing.html", "row 19", '<div class="big">About $95</div>'],
  ["pricing.html", "row 20", `<div class="sub">${SUB_CLINIC}</div>`],
  ["pricing.html", "row 21", `<li>${LI_CLINIC}</li>`],
  ["pricing.html", "row 22", '<div class="big">$729<small> a month</small></div>'],
  ["pricing.html", "row 23", `<div class="sub">${SUB_HOME}</div>`],
  ["pricing.html", "row 24", LI_HOME_A + "<li>" + LI_ANNUAL],
];

const OLD = [
  ["index.html", "Huge savings and convenience"],
  ["index.html", "A month at home costs less than six clinic sessions."],
  ["index.html", "Salt Lake-area hyperbaric clinic"],
  ["index.html", "$129–$175"],
  ["index.html", "published prices we checked in Nov 2026"],
  ["index.html", "40 sessions: $5,160–$7,000"],
  ["index.html", 'id="cmpSession"'],
  ["index.html", "Use it every day, up to two sessions"],
  ["index.html", "Session whenever you want"],
  ["index.html", "1-year rental: $"],
  ["pricing.html", "A year at home costs about the same as 40 clinic sessions"],
  ["pricing.html", "Typical Utah hyperbaric clinic"],
  ["pricing.html", "$129–$175"],
  ["pricing.html", "$129 to $175"],
  ["pricing.html", "per one-hour session"],
  ["pricing.html", "40 sessions: $5,160 to $7,000"],
  ["pricing.html", 'id="cmpSession"'],
  ["pricing.html", "Up to two sessions a day, about 730 a year"],
  ["pricing.html", "Session whenever you want"],
  ["pricing.html", "12-month rental: $"],
];

test("signed clinic-comparison strings are present exactly once, byte for byte", () => {
  for (const [file, id, s] of NEW) {
    const n = read(file).split(s).length - 1;
    assert.equal(n, 1, `${file} ${id}: expected 1 occurrence, got ${n}: ${s.slice(0, 80)}`);
  }
});

test("old comparison strings are gone from / and /pricing", () => {
  for (const [file, s] of OLD) {
    assert.ok(!read(file).includes(s), `${file} still has: ${s}`);
  }
});

test("key strings: label, about $95, $1,900 for 20, $3,800 for 40, lead ending, 12-month line", () => {
  for (const file of ["index.html", "pricing.html"]) {
    const html = read(file);
    assert.ok(html.includes(LABEL), `${file} label`);
    assert.ok(html.includes("about $95 a session"), `${file} about $95`);
    assert.ok(html.includes("$1,900 for 20 sessions"), `${file} $1,900`);
    assert.ok(html.includes("$3,800 for 40"), `${file} $3,800`);
    assert.ok(html.includes("$729 for one month, and it stays in your home the whole time."), `${file} lead ending`);
    assert.ok(html.includes("or under $9 a session if you use it twice a day"), `${file} 12-month line`);
    assert.doesNotMatch(html, /up to twice a day/i);
  }
  assert.match(read("index.html"), /stays in your home the whole time\.<\/p>/);
});

test("no em dashes or exclamation marks in the new comparison copy", () => {
  for (const [, , s] of NEW) {
    assert.doesNotMatch(s, /—|!/);
  }
});

test("$729, $529 and the $6,348 year match the shared pricing table", () => {
  assert.equal(defaults.months[1], 729);
  assert.equal(defaults.months[12], 529);
  assert.equal(defaults.months[12] * 12, 6348);
  // $529 / 60 days and $6,348 / 730 sessions are both under $9.
  assert.ok(defaults.months[12] / 60 < 9);
  assert.ok((defaults.months[12] * 12) / 730 < 9);
  for (const file of ["index.html", "pricing.html"]) {
    assert.ok(read(file).includes('<span id="cmpAnnual">6,348</span>'), `${file} fallback year total`);
  }
});

test("the floored per-session figure is no longer written into the page", () => {
  assert.doesNotMatch(read("index.html"), /cmpSession/);
  assert.doesNotMatch(read("pricing.html"), /cmpSession/);
  assert.doesNotMatch(read("index.html"), /sess=Math\.floor/);
  assert.doesNotMatch(read("pricing.html"), /sess=Math\.floor/);
});

// ---- no clinic names or links ----
const CLINIC_NAMES = [
  /Foothill Wellness/i, /Lymphatic/i, /TruHealth/i, /Movement Clinic/i, /Stronglife/i, /Kuul/i,
  /CHILLR/i, /Reclaim Hyperbarics/i, /VITALIS/i, /Designer Oxygen/i, /MD Hyperbaric/i,
  /Provo Health/i, /Athlecare/i, /Deliberate Wellness/i, /Restore Hyper/i,
];

function servedFiles() {
  const out = [];
  (function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const rel = path.relative(root, full);
      if (rel.startsWith("node_modules") || rel.startsWith("_internal") || rel.startsWith("design-previews") || rel.startsWith("netlify") || rel.startsWith("test") || rel.startsWith("scripts") || rel.startsWith(".")) continue;
      const st = fs.statSync(full);
      if (st.isDirectory()) walk(full);
      else if (/\.(html|js|css|xml|txt|json|webmanifest)$/.test(name)) out.push(rel);
    }
  })(root);
  return out;
}

// pricing.html row 25 (footnote) was NOT applied: Demand Gen's row 25 text names clinics.
// The existing footnote still names two clinics, so it is cut out of the scan below and
// tracked by the todo test after it. Remove the cut once a clinic-name-free footnote is signed.
const FOOTNOTE = /<p class="finep">Clinic prices are published one-hour session prices[\s\S]*?<\/p>/;

test("no clinic names appear in any served file (pricing footnote tracked separately)", () => {
  const files = servedFiles();
  assert.ok(files.length > 50);
  for (const rel of files) {
    let text = read(rel);
    if (rel === "pricing.html") text = text.replace(FOOTNOTE, "");
    for (const re of CLINIC_NAMES) {
      assert.doesNotMatch(text, re, `${rel} names a clinic: ${re}`);
    }
  }
});

test("no links inside the clinic comparison blocks on / and /pricing", () => {
  const index = read("index.html");
  const iStart = index.indexOf(`<h2>${HEADING}</h2>`);
  const iEnd = index.indexOf("</section>", iStart);
  const pricing = read("pricing.html");
  const pStart = pricing.indexOf(`<h2>${HEADING}</h2>`);
  const pEnd = pricing.indexOf('<p class="finep">', pStart);
  for (const block of [index.slice(iStart, iEnd), pricing.slice(pStart, pEnd)]) {
    assert.ok(block.length > 400);
    assert.doesNotMatch(block, /<a[\s>]|https?:|www\./i);
  }
});

test("pricing footnote names no clinics", { todo: "row 25 not applied: signed row 25 text names clinics; needs a clinic-name-free footnote from Demand Gen" }, () => {
  const m = read("pricing.html").match(FOOTNOTE);
  assert.ok(!m, "old footnote (names Foothill Wellness and SLC Lymphatic Care) is still present");
});
