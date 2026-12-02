// Signed copy edits, Dec 2 2026 (Demand Gen, at the owner's request): the two-sessions-a-day limit
// comes out of the FAQ safety answers, the FAQ self-use answer and the /pricing "No per-session fees"
// bullet, and the sentence "Do not exceed two sessions ... in a single day." comes out of the
// how-often FAQ answer (row 1, confirmed by Demand Gen at 1:05 AM MT).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const count = (s, needle) => s.split(needle).length - 1;

const faq = read("faq.html");
const pricing = read("pricing.html");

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

const SAFE_Q = "Is it safe? What about oxygen toxicity?";
const SAFE_NEW = "Keep sessions to 90 minutes or less, and don't use the chamber with untreated lung disease.";
const SAFE_OLD = "no more than two per day";
const SELF_NEW = "stay within the published limits (60 to 90 minute sessions at 1.3 to 1.5 ATA);";
const SELF_OLD = "no more than two a day";
const PRICE_NEW = "<strong>No per-session fees.</strong> The rental price stays the same however often you use it.</li>";
const PRICE_OLD = "however often you use it, up to two sessions a day";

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
  const Q = "How long is each session, and how often should I use it?";
  const ld = jsonLd(faq).mainEntity.find((q) => q.name === Q).acceptedAnswer.text;
  const visHtml = visibleAnswers(faq).get(Q);
  assert.equal(ld, "Each session runs 60 to 90 minutes, including the time to pressurize. Most people go at least 3 times per week, and daily use is fine.");
  assert.equal(visHtml, "Each session runs <strong>60–90 minutes</strong>, including the time to pressurize. Most people go at least 3 times per week, and daily use is fine.");
  assert.equal(plain(visHtml), ld, "visible text equals the schema text");
  for (const s of [ld, visHtml]) assert.ok(!/do not exceed|single day|two sessions|90 minutes each/i.test(s));
  assert.ok(!faq.includes("Do not exceed two sessions") && !faq.includes("Do not exceed <strong>two sessions</strong>"));
  assert.ok(!/two sessions/i.test(faq), "no 'two sessions' fragment left anywhere in the FAQ page");
});

test("row 2: safety answer drops 'no more than two per day' in the visible answer and the JSON-LD", () => {
  const ld = jsonLd(faq).mainEntity.find((q) => q.name === SAFE_Q).acceptedAnswer.text;
  const visHtml = visibleAnswers(faq).get(SAFE_Q);
  assert.ok(ld.includes(SAFE_NEW), "JSON-LD has the signed sentence");
  assert.ok(visHtml.includes(SAFE_NEW), "visible answer has the signed sentence");
  assert.equal(count(faq, SAFE_NEW), 2, "exactly the visible copy and the JSON-LD copy");
  assert.ok(!ld.includes(SAFE_OLD) && !visHtml.includes(SAFE_OLD));
  assert.ok(!faq.includes(SAFE_OLD), "removed string absent from the whole page");
});

test("row 2: the visible safety answer matches the schema text where the schema covers it", () => {
  const ld = jsonLd(faq).mainEntity.find((q) => q.name === SAFE_Q).acceptedAnswer.text;
  const vis = plain(visibleAnswers(faq).get(SAFE_Q));
  const lead = ld.split(" Always equalize")[0];
  assert.equal(lead, "At mild pressure (1.3 to 1.5 ATA), oxygen toxicity is extremely rare. Keep sessions to 90 minutes or less, and don't use the chamber with untreated lung disease.");
  assert.ok(vis.startsWith(lead), "visible text starts with the schema's text");
  assert.ok(vis.includes("Always equalize your ears as pressure rises, and if you can't, stop and depressurize."));
});

test("row 3: self-use answer drops 'no more than two a day' (visible only, the schema has no such phrase)", () => {
  const vis = visibleAnswers(faq).get("Can I use the chamber by myself?");
  assert.ok(vis.includes(SELF_NEW));
  assert.equal(count(faq, SELF_NEW), 1);
  assert.ok(!faq.includes(SELF_OLD));
  const ld = jsonLd(faq).mainEntity.find((q) => q.name === "Can I use the chamber by myself?").acceptedAnswer.text;
  assert.ok(!/two a day|two per day|two sessions/i.test(ld));
});

test("row 4: /pricing 'No per-session fees' bullet ends at 'however often you use it.'", () => {
  assert.equal(count(pricing, PRICE_NEW), 1);
  assert.ok(!pricing.includes(PRICE_OLD));
  assert.ok(!/up to two sessions a day/i.test(pricing));
});

test("not part of this change: other session-limit wording is left as it was", () => {
  assert.ok(read("index.html").includes("Up to two 1.5 ATA sessions a day with 99.9% oxygen via mask, at home."));
  assert.ok(read("instructions.html").includes("DO NOT exceed 2 sessions"));
});
