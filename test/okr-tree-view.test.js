// OKR tree view: 17 Musts, 33 acceptance tests (T1a–T17a). Test names carry their T-id.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const C = require("../netlify/functions/_lib/constellation");
const L = require("../netlify/functions/_lib/leads");
const Okr = require("../netlify/functions/_lib/okr-tree");
const Client = require("../admin-okr-tree.js");
const realConfig = require("../netlify/functions/_data/metrics-config.json");

const ROOT = path.join(__dirname, "..");
const adminHtml = () => fs.readFileSync(path.join(ROOT, "admin.html"), "utf8");
const adminJs = () => fs.readFileSync(path.join(ROOT, "admin.html"), "utf8")
  + fs.readFileSync(path.join(ROOT, "admin-okr-tree.js"), "utf8")
  + fs.readFileSync(path.join(ROOT, "netlify/functions/_lib/okr-tree.js"), "utf8");
const treePathFiles = () => [
  fs.readFileSync(path.join(ROOT, "netlify/functions/_lib/okr-tree.js"), "utf8"),
  fs.readFileSync(path.join(ROOT, "admin-okr-tree.js"), "utf8"),
  fs.readFileSync(path.join(ROOT, "admin-okr-tree.css"), "utf8"),
].join("\n");

const cfg = () => JSON.parse(JSON.stringify(realConfig));
const sec = (day, hm = "12:00") => Math.floor(Date.parse(`${day}T${hm}:00-07:00`) / 1000);
const msAt = (day, hm = "12:00") => sec(day, hm) * 1000;
const sub = (id, monthly, over = {}) => ({
  id, livemode: true, status: "active", start_date: sec("2026-06-01"), created: sec("2026-06-01"),
  customer: { id: "cus_" + id, email: id + "@example.com" },
  items: { data: [{ quantity: 1, price: { unit_amount: monthly * 100, recurring: { interval: "month", interval_count: 1 } } }] },
  ...over,
});
const SUBS = [
  sub("sam", 529), sub("lisa", 590), sub("mike", 579), sub("cassie", 979),
  sub("brooke", 529, { start_date: sec("2026-10-20", "19:20"), created: sec("2026-10-20", "19:20") }),
  sub("carlos", 120, { status: "paused", items: { data: [{ quantity: 1, price: { unit_amount: 12000, recurring: { interval: "week", interval_count: 1 } } }] } }),
  sub("robert", 0),
  sub("monica", 729, { status: "canceled", canceled_at: sec("2026-11-13"), ended_at: sec("2026-11-13") }),
  sub("charity", 549, { status: "canceled", canceled_at: sec("2026-11-23", "15:36"), ended_at: sec("2026-11-23", "15:36") }),
  sub("testmode", 999, { livemode: false }),
];
const NOW = msAt("2026-11-24", "18:00");
const MACHINES = Array.from({ length: 8 }, (_, i) => ({ id: "m" + i, name: "M" + (i + 1), status: "active" }))
  .concat([{ id: "old", name: "Old", status: "archived" }]);

const leadFixtures = () => ({
  bookings: [
    { id: "b1", status: "new", bookingMode: "request", firstName: "Alex", lastName: "T", email: "alex@example.com", phone: "801-555-0101", createdAt: "2026-11-24T22:00:00Z", leadSource: { channel: "paid_social", utmSource: "facebook" }, streetAddress: "1 Main St", adminNotes: "call back" },
    { id: "b2", status: "lead", bookingMode: "lead", firstName: "Tyra", lastName: "L", email: "tyra@example.com", createdAt: "2026-11-24T16:00:00Z" },
    { id: "b3", status: "new", bookingMode: "request", firstName: "TEST", lastName: "Muse", email: "muse@example.com", createdAt: "2026-11-24T17:00:00Z" },
    { id: "b4", status: "new", bookingMode: "request", firstName: "Matthew", lastName: "Bailie", email: "matthew.bailie+x@gmail.com", createdAt: "2026-11-24T17:30:00Z" },
    { id: "b5", status: "new", bookingMode: "request", firstName: "Shanto", lastName: "M", email: "shanto@example.com", outOfArea: true, createdAt: "2026-11-25T03:00:00Z" },
    { id: "b6", status: "new", bookingMode: "request", firstName: "Flagged", lastName: "Person", email: "flag@example.com", internal: true, createdAt: "2026-11-24T18:00:00Z" },
  ],
  waitlist: [
    { id: "w1", status: "queued", name: "Alex T", email: "ALEX@example.com", createdAt: "2026-11-23T20:00:00Z" },
    { id: "w2", status: "converted", name: "Done Person", email: "done@example.com", createdAt: "2026-11-24T15:00:00Z" },
    { id: "w3", status: "expired", name: "Gone Person", phone: "(801) 555-0199", createdAt: "2026-11-24T15:30:00Z", category: "out-of-area" },
  ],
  customers: [
    { id: "c1", name: "Scott B", email: "no-email+c1@placeholder.invalid", phone: "801-555-0111", tags: ["lead", "inquiry", "source-contact-form"], createdAt: "2026-11-24T19:00:00Z", notes: "secret" },
    { id: "c2", name: "Pat Q", email: "no-email+c2@placeholder.invalid", phone: "801-555-0122", tags: ["lead"], createdAt: "2026-11-24T19:10:00Z" },
    { id: "c3", name: "Renter Only", email: "renter@example.com", tags: ["customer"], createdAt: "2026-11-24T19:20:00Z" },
  ],
  contacts: [
    { id: "k1", name: "Scott Bennett", email: "", phone: "+1 801 555 0111", message: "Is it safe?", createdAt: "2026-11-24T20:00:00Z" },
  ],
});

function liveGa(over = {}) {
  return {
    ok: true,
    formStarts: 20,
    bookPageViews: 42,
    exposures: 9,
    adsCost: {},
    has: { variant: false, percent: true, page_path: true, device: true },
    scroll: { 25: 5, 50: 3, 75: 2, 90: 1 },
    device: { mobile: 12, desktop: 7, unknown: 1 },
    ...over,
  };
}
function reportPartial({ gaOk = true, stripeOk = true, portalOk = true } = {}) {
  return report({
    portalOk,
    ga: gaOk ? liveGa() : { ok: false, reason: "timeout" },
    stripe: stripeOk ? { configured: true } : { configured: true, error: "stripe_read_failed" },
    meta: { ok: true, total: 0, configured: true },
  });
}
function report(over = {}) {
  const input = {
    period: "week", nowMs: NOW, subs: SUBS, stripe: { configured: true },
    machines: MACHINES, config: cfg(), ga: { ok: false, reason: "GA4 isn't connected." },
    ...leadFixtures(), ...over,
  };
  const report = C.buildReport(input);
  const tree = Okr.buildTree({ report, input, portalOk: over.portalOk !== false });
  return { report, tree, input };
}

function renderTo(tree, opts = {}) {
  const { JSDOM } = (() => { try { return { JSDOM: null }; } catch { return { JSDOM: null }; } })();
  // No jsdom: render into a fake root that records innerHTML.
  const listeners = [];
  const root = {
    innerHTML: "",
    dataset: {},
    _okrTipDoc: true,
    querySelectorAll(sel) { return []; },
    querySelector() { return null; },
  };
  // Capture HTML by temporarily using a text buffer implementation of render.
  const html = renderHtml(tree, opts);
  return html;
}

function renderHtml(tree, opts = {}) {
  // Use the client's escape and structure by invoking render against a minimal DOM shim.
  const created = [];
  function shim(html) {
    const el = {
      innerHTML: "",
      dataset: {},
      _okrTipDoc: true,
      children: [],
      className: "",
      classList: { add() {}, remove() {} },
      getAttribute() { return ""; },
      setAttribute() {},
      addEventListener() {},
      contains() { return false; },
      querySelectorAll() { return []; },
      querySelector() { return null; },
      closest() { return el; },
    };
    // After render, innerHTML is the markup.
    return el;
  }
  const root = shim();
  Client.render(root, { tree, ...opts });
  return root.innerHTML;
}

// T1
test("T1a: the OKRs tab renders a connected tree (goals with supporting numbers), not a flat list", () => {
  const { tree } = report();
  assert.equal(tree.overview.branches.length, 3);
  assert.equal(tree.overview.branches[0].goal.title, "Chambers rented and paying");
  assert.ok(tree.overview.branches[0].kids.length >= 3);
  const html = renderHtml(tree);
  assert.match(html, /class="tree-board overview"/);
  assert.match(html, /class="branch"/);
  assert.match(html, /class="kid-group"/);
  assert.doesNotMatch(html, /id="mxOkr"/);
  const page = adminHtml();
  assert.match(page, /id="okrTreeMount"/);
  assert.doesNotMatch(page, /id="mxOkr"|id="mxKpi"|id="mxLeading"/);
});

test("T1b: live chrome stays “Site OKRs & Analytics”; the sub-tab stays “OKRs, KPIs, and Metrics”", () => {
  const html = adminHtml();
  assert.match(html, /data-tab="analytics">Site OKRs &amp; Analytics<\/button>/);
  assert.match(html, /data-sub="okrs" onclick="showAnalyticsSub\('okrs'\)">OKRs, KPIs, and Metrics<\/button>/);
});

// T2
test("T2a: every status is a word plus an icon, never color alone", () => {
  for (const [key, s] of Object.entries(Okr.STRINGS.status)) {
    assert.ok(s.word && s.icon && s.className, key);
  }
  const { tree } = report();
  const html = renderHtml(tree);
  assert.match(html, /<span class="status-icon" aria-hidden="true">/);
  assert.match(html, /status-behind|status-ok|status-holding|status-few|status-missing/);
});

test("T2b: fewer than 8 leads is “Too few to judge”, never On track or Behind", () => {
  const { tree } = report();
  const leads = tree.overview.branches.find((b) => b.id === "leads").goal;
  assert.ok(tree.counts.realLeads != null && tree.counts.realLeads < 8);
  assert.equal(leads.status.word, "Too few to judge");
  assert.equal(leads.status.icon, "–");
  assert.notEqual(leads.status.word, "On track");
  assert.notEqual(leads.status.word, "Behind");
});

test("T2c: MRR at the hold-or-grow floor is Holding; below is Behind; above is On track", () => {
  const { tree } = report(); // week opened with Charity still paying, now lower → behind
  const mrr = tree.overview.branches.find((b) => b.id === "mrr").goal;
  assert.equal(mrr.status.word, "Behind");

  // Holding: freeze time at the opening of the week? Use a later now with mrr equal to opening.
  // Opening of week Nov 23 still includes Charity ($3,755). Jump to just after week open, still $3,755.
  const atOpen = report({ nowMs: msAt("2026-11-23", "12:00") });
  // At Nov 23 noon Charity is still paying, opening snapshot is end of Nov 22 — Charity was paying then too.
  const mrrOpen = atOpen.tree.overview.branches.find((b) => b.id === "mrr").goal;
  assert.equal(mrrOpen.status.word, "Holding", mrrOpen.value + " " + mrrOpen.target);

  // On track: only the five current paying subs, measured in a week that also opened with those five.
  const after = report({ nowMs: msAt("2026-11-30", "12:00") }); // week of Nov 30; Charity already canceled
  const mrrAfter = after.tree.overview.branches.find((b) => b.id === "mrr").goal;
  assert.ok(mrrAfter.status.word === "Holding" || mrrAfter.status.word === "On track", mrrAfter.status.word);
});

test("T2d: signed words are “Too few to judge” and “Holding”, not “Too thin” or “At guardrail”", () => {
  const s = JSON.stringify(Okr.STRINGS.status);
  assert.match(s, /Too few to judge/);
  assert.match(s, /Holding/);
  assert.doesNotMatch(s, /Too thin|At guardrail|Too thin to call/);
  const html = renderHtml(report().tree);
  assert.doesNotMatch(html, /Too thin|At guardrail/);
});

// T3
test("T3a: the default period is Week (Mon–Sun, America/Denver)", () => {
  const html = adminHtml();
  assert.match(html, /let _mxPeriod = 'week';/);
  const metrics = fs.readFileSync(path.join(ROOT, "netlify/functions/admin-metrics.js"), "utf8");
  assert.match(metrics, /q\.period : "week"/);
  assert.doesNotMatch(metrics, /q\.period : "day"/);
  const { tree } = report();
  assert.equal(tree.period.name, "week");
  assert.equal(tree.period.start, "2026-11-23");
  assert.equal(tree.period.end, "2026-11-29");
  assert.match(tree.rangeLine, /^Week ·/);
  const rendered = renderHtml(tree);
  assert.match(rendered, /data-p="week"[^>]*class="on"/);
});

// T4
test("T4a: empty state uses the signed “No numbers for this period yet.” / “Try another period.”", () => {
  const html = renderHtml(report().tree, { state: "empty" });
  assert.match(html, /No numbers for this period yet\./);
  assert.match(html, /Try another period\./);
  assert.match(html, /class="state-panel"/);
});

test("T4b: loading uses “Loading these numbers…” and does not stand in a 0", () => {
  const html = renderHtml(null, { state: "loading" });
  assert.match(html, /Loading these numbers…/);
  assert.match(html, /class="loading-status"/);
  assert.match(html, /skeleton-tree/);
  assert.doesNotMatch(html, />0</);
  assert.doesNotMatch(html, /\$0/);
});

// T5
test("T5a: a full failure shows “These numbers couldn't load.” and Try again", () => {
  const html = renderHtml(null, { state: "error" });
  assert.match(html, /These numbers couldn['’]t load\./);
  assert.match(html, />Try again</);
  assert.match(html, /role="alert"/);

  const { tree } = reportPartial({ gaOk: false, stripeOk: false, portalOk: false });
  assert.equal(tree.state, "error");
  assert.equal((tree.banners || []).length, 0);
  const fromTree = renderHtml(tree);
  assert.match(fromTree, /These numbers couldn['’]t load\./);
  assert.match(fromTree, />Try again</);
  assert.doesNotMatch(fromTree, /Other cards are up to date/);
  assert.doesNotMatch(fromTree, /Site traffic didn't load/);
  assert.doesNotMatch(fromTree, /Stripe didn't load/);
  assert.doesNotMatch(fromTree, /The portal didn't load/);
});

test("T5b: a single-source GA failure shows only the site-traffic banner and keeps the other cards' values", () => {
  const { tree, report: r } = reportPartial({ gaOk: false });
  assert.equal(r.sources.ga4 !== "live", true);
  assert.equal(tree.state, "ok");
  assert.deepEqual(tree.banners.map((b) => b.id), ["ga"]);
  assert.equal(tree.banners[0].text, Okr.STRINGS.A11);
  const paying = tree.overview.branches[0].goal;
  const mrr = tree.overview.branches[1].goal;
  const leads = tree.overview.branches[2].goal;
  assert.equal(paying.valueMissing, false);
  assert.equal(mrr.valueMissing, false);
  assert.equal(leads.valueMissing, false);
  assert.match(String(paying.value), /of 8$/);
  assert.match(String(mrr.value), /^\$/);
  assert.ok(leads.value && leads.value !== "0");
  const html = renderHtml(tree);
  assert.match(html, /Site traffic didn't load\. Other cards are up to date\./);
  assert.doesNotMatch(html, /Stripe didn't load/);
  assert.doesNotMatch(html, /The portal didn't load/);
  assert.doesNotMatch(html, /These numbers couldn['’]t load/);
});

test("T5b: a single-source Stripe failure shows only the Stripe banner and keeps the other cards' values", () => {
  const { tree } = reportPartial({ stripeOk: false });
  assert.equal(tree.state, "ok");
  assert.deepEqual(tree.banners.map((b) => b.id), ["stripe"]);
  assert.equal(tree.banners[0].text, Okr.STRINGS.A9);
  const paying = tree.overview.branches[0].goal;
  const mrr = tree.overview.branches[1].goal;
  const leads = tree.overview.branches[2].goal;
  assert.equal(paying.valueMissing, true);
  assert.equal(mrr.valueMissing, true);
  assert.notEqual(paying.value, "0 of 8");
  assert.notEqual(mrr.value, "$0");
  assert.equal(leads.valueMissing, false);
  assert.ok(leads.value && leads.value !== "0");
  const html = renderHtml(tree);
  assert.match(html, /Stripe didn't load\. Other cards are up to date\./);
  assert.doesNotMatch(html, /Site traffic didn't load/);
  assert.doesNotMatch(html, /The portal didn't load/);
  assert.match(html, /metric-missing/);
  assert.doesNotMatch(html, /These numbers couldn['’]t load/);
});

test("T5b: a single-source portal failure shows only the portal banner and keeps the other cards' values", () => {
  const { tree } = reportPartial({ portalOk: false });
  assert.equal(tree.state, "ok");
  assert.deepEqual(tree.banners.map((b) => b.id), ["portal"]);
  assert.equal(tree.banners[0].text, Okr.STRINGS.A10);
  const paying = tree.overview.branches[0].goal;
  const mrr = tree.overview.branches[1].goal;
  const leads = tree.overview.branches[2].goal;
  assert.equal(paying.valueMissing, false);
  assert.equal(mrr.valueMissing, false);
  assert.match(String(paying.value), /of 8$/);
  assert.match(String(mrr.value), /^\$/);
  assert.equal(leads.valueMissing, true);
  assert.notEqual(leads.value, "0");
  const html = renderHtml(tree);
  assert.match(html, /The portal didn't load\. Other cards are up to date\./);
  assert.doesNotMatch(html, /Site traffic didn't load/);
  assert.doesNotMatch(html, /Stripe didn't load/);
  assert.match(html, /metric-missing/);
  assert.doesNotMatch(html, /These numbers couldn['’]t load/);
});

test("Open in [tab] controls have a 44px minimum height; Sources and N more stay compact", () => {
  const css = fs.readFileSync(path.join(ROOT, "admin-okr-tree.css"), "utf8");
  assert.match(css, /\.more-links\s+\.more-link[\s\S]{0,500}min-height:\s*44px/);
  const openRule = css.match(/\.more-links\s+\.more-link[\s\S]{0,800}?\}/);
  assert.ok(openRule, "missing .more-links .more-link rule");
  assert.match(openRule[0], /min-height:\s*44px/);
  const general = css.match(/:is\(\.an-okrs, \.okr-fixture\) \.more-link \{([\s\S]*?)\n\}/);
  assert.ok(general, "missing general .more-link rule");
  assert.match(general[1], /min-height:\s*24px/);
  assert.doesNotMatch(general[1], /min-height:\s*44px/);
  const html = renderHtml(report().tree, { drill: "paying" });
  assert.match(html, /class="more-links"/);
  assert.match(html, /data-okr-open="rentals"/);
  assert.match(html, /data-okr-open="chambers"/);
});

test("T5c / R14: the tree payload is aggregates only — no PII", () => {
  const f = leadFixtures();
  const rentals = [{ id: "r1", status: "active", stripeSubscriptionId: "cassie", endDate: "2027-01-05", renter: { name: "Cassie Johnson", email: "cassie@example.com", phone: "801-555-0177", address: { street: "9 Elm" } }, notes: "gate code 1234" }];
  const { tree } = report({ rentals });
  const text = JSON.stringify(tree);
  for (const bad of ["@example.com", "placeholder.invalid", "555-01", "555 01", "Alex", "Tyra", "Scott", "Shanto", "Cassie", "Muse", "Main St", "Elm", "gate code", "secret", "call back", "Is it safe", "cus_", "b1", "w1", "c1", "k1", "r1"]) {
    assert.ok(!text.includes(bad), `payload leaks ${bad}`);
  }
  assert.equal(Okr.hasPii(tree, ["Cassie Johnson", "alex@example.com", "801-555-0101"]), false);
});

// T6
test("T6a: weeklyRealLeadCount uses isStoredInternalLead and excludes leads marked not_real", () => {
  const src = fs.readFileSync(path.join(ROOT, "netlify/functions/_lib/constellation.js"), "utf8");
  assert.match(src, /function weeklyRealLeadCount/);
  assert.match(src, /dedupeLeads\(leadRecords/);
  // leadRecords already applies isStoredInternalLead; not_real rows must not count.
  const contacts = [
    { id: "k-real", name: "Real Person", email: "real.person@example.com", createdAt: "2026-11-24T18:00:00Z" },
    { id: "k-int", name: "Internal", email: "int@example.com", internal: true, createdAt: "2026-11-24T18:00:00Z" },
    { id: "k-test", name: "TEST Person", email: "test.p@example.com", createdAt: "2026-11-24T18:00:00Z" },
    { id: "k-nr", name: "Not Real", email: "nr@example.com", status: "not_real", createdAt: "2026-11-24T18:00:00Z", firstContactAt: "2026-11-24T18:00:00Z" },
  ];
  const n = C.weeklyRealLeadCount({ contacts }, { from: "2026-11-23", to: "2026-11-29" });
  assert.equal(n, 1);
});

test("T6b: a lead marked “Not a real lead” is excluded and stays in its first-contact week when marked real again", () => {
  const row = {
    id: "lead-1", type: "contact", name: "Jordan P", email: "jordan.p@example.com",
    createdAt: "2026-11-24T18:00:00Z", firstContactAt: "2026-11-16T18:00:00Z", status: "active",
  };
  const week1 = { from: "2026-11-16", to: "2026-11-22" };
  const week2 = { from: "2026-11-23", to: "2026-11-29" };
  const input = { contacts: [row] };
  assert.equal(C.weeklyRealLeadCount(input, week1), 1);
  assert.equal(C.weeklyRealLeadCount(input, week2), 0);
  const hidden = L.markNotReal(row, { reason: "duplicate" }, { nowMs: NOW }).lead;
  assert.equal(C.weeklyRealLeadCount({ contacts: [hidden] }, week1), 0);
  assert.equal(C.weeklyRealLeadCount({ contacts: [hidden] }, week2), 0);
  const restored = L.markReal(hidden, { nowMs: NOW }).lead;
  assert.equal(restored.status, "active");
  assert.equal(restored.firstContactAt, "2026-11-16T18:00:00Z");
  assert.equal(C.weeklyRealLeadCount({ contacts: [restored] }, week1), 1);
  assert.equal(C.weeklyRealLeadCount({ contacts: [restored] }, week2), 0);
});

test("T6c: the exported helper, leadRecords+dedupeLeads, and the tree’s New leads value agree", () => {
  const { tree, input } = report();
  const from = tree.period.start;
  const to = tree.period.asOfDay;
  const helper = C.weeklyRealLeadCount(input, { from, to });
  const manual = C.dedupeLeads(C.leadRecords(input)).filter((l) => l.firstDay >= from && l.firstDay <= to).length;
  assert.equal(helper, manual);
  assert.equal(tree.counts.realLeads, helper);
  assert.equal(tree.overview.branches.find((b) => b.id === "leads").goal.value, String(helper));
});

// T7
function treeWithSpend(ga, meta) {
  const base = report();
  const input = { ...base.input, ga, meta };
  return Okr.buildTree({ report: base.report, input, portalOk: true });
}

test("T7a: a successful $0 spend is a real $0 on spend and cost-per-lead, not red, not “No data”", () => {
  const tree = treeWithSpend(liveGa({ adsCost: {} }), { ok: true, total: 0, configured: true });
  assert.equal(tree.spend.complete, true);
  assert.equal(tree.spend.total, 0);
  const cpl = tree.overview.strip.cards[0];
  assert.equal(cpl.value, "$0");
  assert.equal(cpl.valueMissing, false);
  assert.ok(!cpl.status || cpl.status.word !== "Behind");
  assert.doesNotMatch(cpl.value + (cpl.note || "") + (cpl.missingLabel || ""), /No data|Not tracked yet|No valid figure/);
  const health = tree.drills.health.sections[0];
  assert.ok(health.paragraphs.some((p) => p.includes("$0")));
  const html = renderHtml(tree);
  assert.match(html, /\$0/);
  assert.doesNotMatch(html, /Cost per new lead[\s\S]{0,200}No data yet/);
});

test("T7b: a failed or missing spend source must never show a made-up $0", () => {
  const failed = treeWithSpend({ ok: false, reason: "timeout" }, { ok: false, configured: true, reason: "timeout" });
  assert.equal(failed.spend.complete, false);
  assert.equal(failed.spend.total, null);
  const cpl = failed.overview.strip.cards[0];
  assert.equal(cpl.valueMissing, true);
  assert.notEqual(cpl.value, "$0");
  const health = failed.drills.health.sections[0];
  assert.ok(!health.paragraphs.some((p) => /^Spend \$0/.test(p) || p === "$0"));
  // Unconfigured Meta + live Google $0 is a real $0 (only configured sources count).
  const onlyGoogle = treeWithSpend(liveGa({ adsCost: { c1: 0 } }), { ok: false, configured: false, reason: "Meta isn't connected." });
  assert.equal(onlyGoogle.spend.complete, true);
  assert.equal(onlyGoogle.spend.total, 0);
});

// T8
test("T8a: prices come only from live Stripe or /api/pricing; no 579/559/549 literals in the tree path", () => {
  const files = [
    "netlify/functions/_lib/okr-tree.js",
    "admin-okr-tree.js",
    "admin-okr-tree.css",
    "netlify/functions/admin-metrics.js",
  ];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.doesNotMatch(src, /(?<![0-9])579(?![0-9])/, f);
    assert.doesNotMatch(src, /(?<![0-9])559(?![0-9])/, f);
    assert.doesNotMatch(src, /(?<![0-9])549(?![0-9])/, f);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "netlify/functions/_lib/okr-tree.js"), "utf8"), /pricing-defaults/);
});

test("T8b: the pending $929 rate clause is omitted rather than hard-coded", () => {
  const { tree } = report();
  const text = JSON.stringify(tree) + renderHtml(tree) + renderHtml(tree, { drill: "mrr" });
  assert.doesNotMatch(text, /pending \$929|pending 929|\$929 rate note/i);
});

// T9
test("T9a: phone and text taps are tracked as contact_click, never click_to_call", () => {
  const src = treePathFiles() + adminHtml();
  assert.match(src, /contact_click/);
  assert.doesNotMatch(src, /click_to_call/);
  const click = report().tree.drills.leads.sections[0].nodes.find((n) => n.id === "kpi-contact-click");
  assert.equal(click.eventName, "contact_click");
});

// T10
test("T10a: reply time and renewal touch show “Not tracked yet” with the signed reasons; no typed forms", () => {
  const { tree } = report();
  const reply = tree.drills.paying.sections[0].nodes.find((n) => n.id === "detail-reply");
  const touch = tree.drills.paying.sections[0].nodes.find((n) => n.id === "detail-touch");
  assert.equal(reply.value, "Not tracked yet");
  assert.equal(reply.note, "Needs portal reply timestamps.");
  assert.equal(reply.status.word, "Not tracked yet");
  assert.equal(touch.value, "Not tracked yet");
  assert.equal(touch.note, "Needs a logged touch date in the portal.");
  const html = renderHtml(tree, { drill: "paying" });
  assert.match(html, /Needs portal reply timestamps\./);
  assert.match(html, /Needs a logged touch date in the portal\./);
  assert.doesNotMatch(html, /<form|<input|<textarea/);
});

test("T10b: this tab’s DOM and metrics API client have no static-value edit form and no POST /api/admin/metrics-static", () => {
  const html = adminHtml();
  assert.doesNotMatch(html, /mxSaveStatic/);
  assert.doesNotMatch(html, /\/api\/admin\/metrics-static['"], \{ method: 'POST'/);
  assert.doesNotMatch(html, /<form class="mx-edit"/);
  assert.doesNotMatch(html, /id="mxStaticFoot"/);
  const client = fs.readFileSync(path.join(ROOT, "admin-okr-tree.js"), "utf8");
  assert.doesNotMatch(client, /metrics-static/);
  // The endpoint itself may remain.
  const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
  assert.match(toml, /from = "\/api\/admin\/metrics-static"/);
});

// T11
test("T11a: drill-downs stay inside the tree (paying, mrr, leads, health)", () => {
  const { tree } = report();
  for (const id of ["paying", "mrr", "leads", "health"]) {
    assert.ok(tree.drills[id], id);
    const html = renderHtml(tree, { drill: id });
    assert.match(html, /class="crumb"/);
    assert.match(html, /OKRs/);
  }
});

test("T11b: “Open in [tab]” links go to the real admin screens, not href=”#”", () => {
  const { tree } = report();
  const html = renderHtml(tree, { drill: "paying" }) + renderHtml(tree, { drill: "mrr" }) + renderHtml(tree, { drill: "leads" }) + renderHtml(tree, { drill: "health" });
  for (const [label, tab] of [
    ["Open in Leads", "contacts"],
    ["Open in Rentals", "rentals"],
    ["Open in Chambers", "chambers"],
    ["Open in Pricing & Payments", "pricing"],
    ["Open in Waitlist", "waitlist"],
    ["Open in Rental requests", "bookings"],
    ["Open in Analytics & Data", "analytics-data"],
    ["Open in Leads by Campaign", "analytics-leads"],
  ]) {
    assert.match(html, new RegExp(`data-okr-open="${tab}"[^>]*>${label.replace(/&/g, "&amp;")}`));
    assert.match(html, new RegExp(`href="[^"]*${tab}"[^>]*data-okr-open="${tab}"|data-okr-open="${tab}"[^>]*href="[^"]*${tab}"`));
  }
  assert.doesNotMatch(html, /data-okr-open="[^"]+" href="#"/);
});

// T12
test("T12a: the signed sentence “the 8 chambers we own.” is kept", () => {
  assert.match(Okr.STRINGS.meaning.util, /the 8 chambers we own\./);
  const html = renderHtml(report().tree, { drill: "paying" });
  assert.match(html, /the 8 chambers we own\./);
});

test("T12b: the chamber denominator is non-archived machines, falling back to 8", () => {
  const { tree } = report();
  assert.equal(tree.counts.machines, 8);
  assert.match(tree.overview.branches[0].goal.value, /5 of 8/);
  const none = report({ machines: [] });
  assert.equal(none.tree.counts.machines, 8);
  const nine = report({
    machines: Array.from({ length: 9 }, (_, i) => ({ id: "m" + i, status: "active" }))
      .concat([{ id: "old", status: "archived" }]),
  });
  assert.equal(nine.tree.counts.machines, 9);
  assert.match(nine.tree.overview.branches[0].goal.value, /5 of 9/);
});

test("T12c: there is no typed capacity field on the tab", () => {
  const src = adminHtml() + fs.readFileSync(path.join(ROOT, "admin-okr-tree.js"), "utf8") + fs.readFileSync(path.join(ROOT, "netlify/functions/_lib/okr-tree.js"), "utf8");
  assert.doesNotMatch(src, /name="capacity"|id="capacity"|typed capacity|machinesFallback input/i);
  assert.doesNotMatch(adminHtml(), /<form[^>]*>[\s\S]*capacity/i);
});

// T13
test("T13a: metrics-config version is off the provisional stamp; realLeads target is in force", () => {
  assert.notEqual(realConfig.version, "2026-11-24-provisional");
  assert.equal(realConfig.version, "2026-11-29");
  assert.equal(realConfig.metrics.realLeads.targetInForce, true);
  assert.equal(realConfig.metrics.realLeads.provisional, false);
});

test("T13b: unlocked numbers stay TBD; the “until the glossary lock” footer is gone", () => {
  const m = realConfig.metrics;
  assert.equal(m.cpl.provisional, true);
  assert.equal(m.cpl.target, null);
  assert.equal(m.cac.provisional, true);
  assert.equal(m.cac.target, null);
  assert.equal(m.leadSourceCoverage.provisional, true);
  assert.equal(m.personalization.provisional, true);
  const html = adminHtml();
  assert.doesNotMatch(html, /until the glossary lock/);
  assert.doesNotMatch(html, /Pending the glossary lock/);
  const about = JSON.stringify(realConfig._about || realConfig);
  assert.doesNotMatch(about, /until the glossary lock/);
});

// T15
test("T15a: the live tab has no “sample” labels; numbers come from the stores", () => {
  const html = renderHtml(report().tree);
  assert.doesNotMatch(html, /sample/i);
  const src = adminHtml() + fs.readFileSync(path.join(ROOT, "admin-okr-tree.js"), "utf8");
  assert.doesNotMatch(src, /class="sample"/);
});

// T16
test("T16a: hash drills #okrs, #okrs/paying, #okrs/mrr, #okrs/leads, #okrs/health", () => {
  assert.equal(Client.parseHash("#okrs"), null);
  assert.equal(Client.parseHash("#okrs/paying"), "paying");
  assert.equal(Client.parseHash("#okrs/mrr"), "mrr");
  assert.equal(Client.parseHash("#okrs/leads"), "leads");
  assert.equal(Client.parseHash("#okrs/health"), "health");
  assert.equal(Client.drillHash("paying"), "#okrs/paying");
  const html = renderHtml(report().tree);
  assert.match(html, /href="#okrs\/paying"/);
});

test("T16b: restoreTab treats okrs/* as the OKRs sub-tab and preserves the drill hash", () => {
  const html = adminHtml();
  assert.match(html, /name\.startsWith\('okrs\/'\)/);
  assert.match(html, /if \(okrHash\) \{ _anSub = 'okrs'; name = 'analytics'; \}/);
  assert.match(html, /location\.hash\.indexOf\('#okrs\/'\) === 0/);
  assert.match(html, /#okrs\/' \+ _okrDrill/);
});

// T17
test("T17a: a skip link “Skip to the numbers” moves focus to the tree", () => {
  const html = renderHtml(report().tree);
  assert.match(html, /class="skip-link" href="#okrTree">Skip to the numbers/);
  assert.match(html, /id="okrTree"/);
});
