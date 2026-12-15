// Clinic comparison on / and /pricing. Value-led rewrite (Matthew, Dec 11-12 2026); the clinic label,
// no-clinic-names rule and about-$95 figure come from Demand Gen's earlier signed copy (sha8 e1addaa1).
// NEEDS Demand Gen and Proof-reader sign-off plus Matthew's yes before merge. Strings are byte-exact.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const defaults = require("../pricing-defaults.js");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const HEADING = "A chamber at home, or the clinic";
const LABEL = "Salt Lake Area Hyperbaric Clinics";
const SUB_CLINIC = "a session on average";
const LI_CLINIC = "About $1,900 a month at 20 sessions, or $2,850 at 30";
// Value-led comparison (Matthew, Dec 11 and Dec 12 2026): unlimited use, own schedule, no driving,
// per-session cost at a realistic 20-30 sessions a month next to the clinic's about $95.
const LEAD =
  'Unlimited use at home, on your own schedule, with no driving. At 20 to 30 sessions a month, a 12-month rental works out to about $<span id="cmpPs30">18</span> to $<span id="cmpPs20">27</span> a session. Salt Lake area clinics average about $95 a session.';
const LI_HOME =
  "<li>Unlimited use, with no per-session fees</li><li>Use it on your own schedule</li><li>No driving: a 1.5 ATA chamber that stays in your home</li>";

// [file, id, exact new string]
const NEW = [];
for (const file of ["index.html", "pricing.html"]) {
  NEW.push([file, "heading", "<h2>" + HEADING + "</h2>"]);
  NEW.push([file, "lead", LEAD]);
  NEW.push([file, "label", `<div class="tag">${LABEL}</div>`]);
  NEW.push([file, "clinic big", '<div class="big">About $95</div>']);
  NEW.push([file, "clinic sub", `<div class="sub">${SUB_CLINIC}</div>`]);
  NEW.push([file, "clinic list", `<li>Drive to the clinic</li><li>Stick to their hours</li><li>Pay per visit</li><li>${LI_CLINIC}</li>`]);
  NEW.push([file, "home big", '<div class="big">$<span id="cmpPs30b">18</span> to $<span id="cmpPs20b">27</span>']);
  NEW.push([file, "home sub", 'at 30 or 20 sessions a month, on a 12-month rental at $<span id="cmpMo">529</span> a month</div>']);
  NEW.push([file, "home list", LI_HOME]);
  NEW.push([file, "home save", '$<span id="cmpMo2">529</span> a month flat, about $<span id="cmpSave20">1,371</span> to $<span id="cmpSave30">2,321</span> a month less than clinic visits at the same pace']);
  NEW.push([file, "1-month note", 'On a 1-month rental ($<span id="cmpP1">729</span>) it is about $<span id="cmpP1Ps30">25</span> to $<span id="cmpP1Ps20">37</span> a session at the same pace.']);
}

const OLD = [
  ["index.html", "about $8"],
  ["index.html", "About $8"],
  ["index.html", "under $9"],
  ["pricing.html", "under $9 a session"],
  ["pricing.html", "$3,800 for 40"],
  ["index.html", "$3,800 for 40"],
  ["pricing.html", 'id="cmpAnnual"'],
  ["index.html", 'id="cmpAnnual"'],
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

test("no twice-a-day or medical wording in the comparison pages", () => {
  for (const file of ["index.html", "pricing.html"]) {
    const html = read(file);
    assert.doesNotMatch(html, /twice a day/i, `${file} twice a day`);
    assert.doesNotMatch(html, /two sessions a day/i, `${file} two sessions a day`);
  }
  const home = read("index.html");
  assert.ok(home.includes("No credit card needed to submit a request. We confirm availability before collecting a deposit."), "index no credit card");
});

test("no em dashes or exclamation marks in the new comparison copy", () => {
  for (const [, , s] of NEW) {
    assert.doesNotMatch(s, /—|!/);
  }
});

// Sanity check (standing rule, Matthew Dec 12 2026): Purebaric must never look more expensive or less
// attractive than the clinic for a regular user. Numbers come from the shared pricing table.
const CLINIC = 95;
const up = Math.ceil;
test("per-session math: 12-month and 1-month rates at 20 and 30 sessions a month, rounded up", () => {
  const p12 = defaults.months[12], p1 = defaults.months[1];
  assert.equal(p12, 529);
  assert.equal(p1, 729);
  assert.equal(up(p12 / 30), 18);
  assert.equal(up(p12 / 20), 27);
  assert.equal(up(p1 / 30), 25);
  assert.equal(up(p1 / 20), 37);
  assert.equal(CLINIC * 20, 1900);
  assert.equal(CLINIC * 30, 2850);
  assert.equal(CLINIC * 20 - p12, 1371);
  assert.equal(CLINIC * 30 - p12, 2321);
});

test("Purebaric is cheaper than the clinic at every shown frequency and term", () => {
  for (const m of [1, 12]) {
    const p = defaults.months[m];
    for (const n of [20, 30]) {
      assert.ok(up(p / n) < CLINIC, `${m}-month at ${n} sessions: ${up(p / n)} must be under ${CLINIC}`);
      assert.ok(p < CLINIC * n, `${m}-month total ${p} must be under clinic ${CLINIC * n}`);
    }
  }
});

test("page fallbacks match the pricing table, and the page script recomputes them from the live table", () => {
  const p12 = defaults.months[12], p1 = defaults.months[1];
  const expect = { cmpMo: p12, cmpMo2: p12, cmpPs30: up(p12 / 30), cmpPs30b: up(p12 / 30), cmpPs20: up(p12 / 20), cmpPs20b: up(p12 / 20),
    cmpSave20: CLINIC * 20 - p12, cmpSave30: CLINIC * 30 - p12, cmpP1: p1, cmpP1Ps30: up(p1 / 30), cmpP1Ps20: up(p1 / 20) };
  for (const file of ["index.html", "pricing.html"]) {
    const html = read(file);
    for (const [id, val] of Object.entries(expect)) {
      const m = html.match(new RegExp('<span id="' + id + '">([^<]*)</span>'));
      assert.ok(m, `${file} missing #${id}`);
      assert.equal(m[1], val.toLocaleString("en-US"), `${file} #${id}`);
    }
    assert.ok(html.includes("function applyClinicMath()"), `${file} applyClinicMath`);
    assert.ok(html.includes("applyClinicMath();"), `${file} calls applyClinicMath`);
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

test("no clinic names appear in any served file", () => {
  const files = servedFiles();
  assert.ok(files.length > 50);
  for (const rel of files) {
    let text = read(rel);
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
  const pEnd = pricing.indexOf("</section>", pStart);
  for (const block of [index.slice(iStart, iEnd), pricing.slice(pStart, pEnd)]) {
    assert.ok(block.length > 400);
    assert.doesNotMatch(block, /<a[\s>]|https?:|www\./i);
  }
});

test("the /pricing clinic footnote is deleted (DG sign-off, Dec 2 12:53 AM MT, option a)", () => {
  const pricing = read("pricing.html");
  assert.doesNotMatch(pricing, /<p class="finep">/);
  assert.doesNotMatch(pricing, /Clinic prices are published/);
  assert.doesNotMatch(pricing, /checked November 2026/);
  assert.doesNotMatch(pricing, /\$129|\$175/);
  // The comparison grid is the last thing in its section: no empty wrapper left behind.
  assert.doesNotMatch(pricing, /<\/div>\s*<div class="[^"]*">\s*<\/div>/);
  assert.match(pricing, /<\/div>\n  <\/div>\n<\/section>/);
});
