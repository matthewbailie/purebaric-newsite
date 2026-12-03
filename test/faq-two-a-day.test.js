// Signed copy edits, Dec 2 2026 (Demand Gen, at the owner's request; table sha8 df4bfb80):
//   rows 1-4 (earlier, 1:00 AM MT): two-a-day wording out of the FAQ and the /pricing bullet.
//   A1-A4, B1-B7, C1-C2 (6:3x PM MT): "two a day" and oxygen-risk wording out of /instructions,
//   the home page step 3 and the FAQ; FAQ delivery radius says 2.5 hours.
// The 90-minute session line stays. Waivers are intentionally untouched (past signed copies
// are rebuilt from the current waiver text).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const count = (s, needle) => s.split(needle).length - 1;

const faq = read("faq.html");
const pricing = read("pricing.html");
const instructions = read("instructions.html");
const index = read("index.html");

function jsonLd(html) {
  const m = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)<\/script>/);
  assert.ok(m, "FAQ JSON-LD block present");
  return JSON.parse(m[1]);
}
function visibleAnswers(html) {
  const out = new Map();
  const re = /<summary>([\s\S]*?)<\/summary>\s*<div class="a">([\s\S]*?)<\/div>\s*<\/details>/g;
  let m;
  while ((m = re.exec(html))) out.set(m[1].trim(), m[2]);
  return out;
}
// Visible HTML -> plain text, with the visible en dash ranges written as the schema writes them.
const plain = (h) => h.replace(/<[^>]+>/g, "").replace(/(\d)–(\d)/g, "$1 to $2").replace(/\s+/g, " ").trim();
const ldAnswer = (q) => jsonLd(faq).mainEntity.find((e) => e.name === q).acceptedAnswer.text;

function customerHtml() {
  const out = [];
  (function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const rel = path.relative(root, full);
      if (rel.startsWith("node_modules") || rel.startsWith("_internal") || rel.startsWith("design-previews") || rel.startsWith("build") || rel.startsWith(".")) continue;
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (name.endsWith(".html") && name !== "admin.html") out.push(rel);
    }
  })(root);
  return out;
}

const SAFE_Q = "Is it safe?";
const SAFE_NEW = "Keep sessions to 90 minutes or less, and don't use the chamber with untreated lung disease.";
const SELF_Q = "Can I use the chamber by myself?";
const HOW_Q = "How long is each session, and how often should I use it?";

test("FAQ JSON-LD parses as a FAQPage and every question has a visible twin", () => {
  const ld = jsonLd(faq);
  assert.equal(ld["@type"], "FAQPage");
  assert.ok(ld.mainEntity.length >= 10);
  const vis = visibleAnswers(faq);
  for (const q of ld.mainEntity) {
    assert.equal(q["@type"], "Question");
    assert.ok(q.acceptedAnswer.text.length > 20, q.name);
    assert.ok(vis.has(q.name), `visible FAQ has "${q.name}"`);
  }
});

test("row 1: the how-often answer ends at 'daily use is fine.' in the visible answer and the JSON-LD", () => {
  const ld = ldAnswer(HOW_Q);
  const visHtml = visibleAnswers(faq).get(HOW_Q);
  assert.equal(ld, "Each session runs 60 to 90 minutes, including the time to pressurize. Most people go at least 3 times per week, and daily use is fine.");
  assert.equal(visHtml, "Each session runs <strong>60–90 minutes</strong>, including the time to pressurize. Most people go at least 3 times per week, and daily use is fine.");
  assert.equal(plain(visHtml), ld, "visible text equals the schema text");
  for (const s of [ld, visHtml]) assert.ok(!/do not exceed|single day|two sessions|90 minutes each/i.test(s));
});

test("B1-B4: the safety question is 'Is it safe?' and its answer has no oxygen-toxicity or two-a-day text, visible and JSON-LD", () => {
  const ld = ldAnswer(SAFE_Q);
  const visHtml = visibleAnswers(faq).get(SAFE_Q);
  assert.ok(ld.startsWith(SAFE_NEW), "JSON-LD answer starts with the 90-minute line");
  assert.ok(visHtml.startsWith(SAFE_NEW), "visible answer starts with the 90-minute line");
  assert.equal(count(faq, SAFE_NEW), 2, "exactly the visible copy and the JSON-LD copy");
  assert.ok(!faq.includes("What about oxygen toxicity"), "old question title gone (visible and JSON-LD)");
  assert.ok(!/oxygen toxicity|no more than two/i.test(ld + visHtml));
  assert.ok(!faq.includes("no more than two per day"));
});

test("B1-B4: the visible safety answer matches the schema text where the schema covers it", () => {
  const ld = ldAnswer(SAFE_Q);
  const vis = plain(visibleAnswers(faq).get(SAFE_Q));
  const lead = ld.split(" In an emergency")[0];
  assert.equal(lead, "Keep sessions to 90 minutes or less, and don't use the chamber with untreated lung disease. Always equalize your ears as pressure rises, and if you can't, stop and depressurize.");
  assert.ok(vis.startsWith(lead), "visible text starts with the schema's text");
});

test("row 3 and A4: self-use answer has no two-a-day or 'frequency limits' text (visible 60-90 minute limits; schema pressure and session-length limits)", () => {
  const vis = visibleAnswers(faq).get(SELF_Q);
  assert.ok(vis.includes("stay within the published limits (60 to 90 minute sessions at 1.3 to 1.5 ATA);"));
  assert.equal(count(faq, "stay within the published limits (60 to 90 minute sessions at 1.3 to 1.5 ATA);"), 1);
  const ld = ldAnswer(SELF_Q);
  assert.ok(ld.includes("Stay within the published pressure and session-length limits;"));
  assert.ok(!/frequency limits|two a day|two per day|two sessions/i.test(ld + vis));
});

test("C1-C2: the FAQ delivery answer says a 2.5-hour delivery radius, visible and JSON-LD, and no 2-hour figure remains", () => {
  const Q = "What areas do you deliver to?";
  const ld = ldAnswer(Q);
  const vis = plain(visibleAnswers(faq).get(Q));
  assert.ok(ld.includes("roughly a 2.5-hour delivery radius."));
  assert.ok(vis.includes("roughly a 2.5-hour delivery radius."));
  assert.equal(count(faq, "roughly a 2.5-hour delivery radius."), 2);
  assert.ok(!/\b2-hour\b|two-hour|2 hours|two hours/i.test(faq));
  assert.ok(read("index.html").includes("roughly a 2.5-hour radius around Salt Lake City"));
  assert.ok(read("service-area.html").includes("roughly a 2.5-hour radius"));
});

test("row 4: /pricing 'No per-session fees' bullet ends at 'however often you use it.'", () => {
  assert.equal(count(pricing, "<strong>No per-session fees.</strong> The rental price stays the same however often you use it.</li>"), 1);
  assert.ok(!/up to two sessions a day/i.test(pricing));
});

test("A3: home page step 3 reads '1.5 ATA sessions with 99.9% oxygen via mask, at home.'", () => {
  assert.ok(index.includes("<b>Use it daily</b><span>1.5 ATA sessions with 99.9% oxygen via mask, at home. We provide support and pick up the chamber at the end of your rental.</span>"));
  assert.ok(!/up to two 1\.5 ATA sessions/i.test(index));
});

test("A1-A2, B5-B7: instructions has no session-limit block and no oxygen-toxicity section, and the TOC matches the headings", () => {
  assert.ok(!/Maximum use per person per day|DO NOT exceed 2 sessions|more than 2 sessions per day|Oxygen Toxicity|Signs of Oxygen|oxygen toxicity/i.test(instructions));
  assert.ok(instructions.includes("<li><strong>Each session:</strong> 60–90 minutes (including pressurization)</li>"));
  assert.ok(instructions.includes("<li><strong>Recommended frequency: At least</strong> 3 times per week. Daily is permissible.</li>"));
  const toc = [...instructions.matchAll(/<li><a href="#(section-\d+)">([^<]*)<\/a><\/li>/g)].map((m) => [m[1], m[2]]);
  const heads = [...instructions.matchAll(/<h2 id="(section-\d+)">([^<]*)<\/h2>/g)].map((m) => [m[1], m[2]]);
  assert.equal(heads.length, 14, "14 numbered sections");
  assert.deepEqual(toc, heads, "TOC entries equal the headings, in order");
  heads.forEach(([id, text], i) => {
    assert.equal(id, `section-${i + 1}`);
    assert.ok(text.startsWith(`${i + 1}. `), `${id} is numbered ${i + 1}`);
  });
  assert.deepEqual(heads.slice(12).map((h) => h[1]), ["13. Maintenance &amp; Care", "14. Troubleshooting"]);
  for (const m of instructions.matchAll(/href="#(section-\d+)"/g)) assert.ok(instructions.includes(`id="${m[1]}"`), `${m[1]} anchor exists`);
});

test("customer pages: no 'two sessions', 'twice a day', '2 sessions per day' or oxygen-toxicity wording; no 'up to two' session cap", () => {
  const bad = [/two sessions/i, /twice a day/i, /2 sessions per day/i, /oxygen toxicity/i, /more than 2 sessions/i, /DO NOT exceed 2 sessions/i, /no more than two/i, /up to two (1\.5 ATA )?sessions/i];
  const pages = customerHtml();
  assert.ok(pages.length > 20 && pages.includes("faq.html") && pages.includes("instructions.html") && pages.includes("index.html"));
  for (const f of pages) {
    const html = read(f);
    for (const re of bad) assert.doesNotMatch(html, re, `${f} matches ${re}`);
  }
});

test("the 90-minute session line is still present", () => {
  assert.equal(count(faq, SAFE_NEW), 2);
  assert.ok(faq.includes("Each session runs <strong>60–90 minutes</strong>"));
  assert.ok(instructions.includes("<li><strong>Each session:</strong> 60–90 minutes (including pressurization)</li>"));
  assert.ok(instructions.includes("<h3>Remain inside 60–90 minutes.</h3>"));
});

test("waivers are intentionally unchanged: no two-a-day or oxygen-toxicity text, fire and contraindication lines still there", () => {
  const files = ["netlify/functions/_lib/waiver.js", "netlify/functions/_data/business_waiver_utah.json", "netlify/functions/_data/business_waiver_tennessee.json"];
  for (const f of files) assert.doesNotMatch(read(f), /two sessions|twice a day|2 sessions|oxygen toxicity/i, f);
  assert.ok(read(files[0]).includes("Fire hazard if oxygen safety rules are not followed"));
  assert.ok(read(files[1]).includes("pressure or oxygen exposure"));
});
