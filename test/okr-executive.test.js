// Executive Goals page (OKR overhaul v2). Tests-first from the frozen package
// purebaric-team/product/okr-executive/ (capabilities.md R1–R26, Phase 1 read path; approved by Matthew Dec 2, 6:33 PM MT).
// Test names carry their T-id. "X-" ids are Engineering guards the spec implies but doesn't number.
//
// Contract for the new pure module netlify/functions/_lib/okr-exec.js (does not exist yet, so every test fails):
//   STRINGS                                  { "S-ID": text } — exactly the frozen strings.md table (fixture snapshot)
//   STATUS                                   ok | risk | off | few | nt | nodata
//   deadlineStatus({ actual, target, startVal, startDay, deadlineDay, today, maxPerWeek, free }) → { status, expected }
//   weeklyLeadsStatus({ actual, targetPerWeek, daysCompleted, maxPerDay })                     → { status, expected }
//   mrrStatus({ now, start, avgRate })       → status
//   shareStatus({ num, den, target, low, minN }) → status
//   goalStatus([status…])                    → status (worst; "few" neutral)   summaryLine([goal status…]) → text
//   spendStates({ ga, meta, cfg, today })    → { google, meta, total }, each { state: "amount"|"zero"|"nodata", amount, note }
//   costPerLead({ spend, realLeads })        → { state: "amount"|"no_leads"|"nodata", amount, text }
//   leadsByChannel(input, { from, to })      → { total, groups: { website, booking, waitlist, customer }, added: { <channel>: n }, otherNote }
//   buildExecutive({ report, input, pricing, nowMs }) → { goals[], kr{KR1..KR6}, rows{I1..I20}, spend, cpl, sources, updated, banners[] }
// Every number cell is { value: number|null, text, status }. A failed read is { value: null, text: "No data yet", status: "nodata" }.
// GET /api/admin/metrics keeps one request and adds `executive` to the same payload.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const Module = require("module");
const C = require("../netlify/functions/_lib/constellation");
const realConfig = require("../netlify/functions/_data/metrics-config.json");
const FROZEN_ALL = require("./fixtures/okr-exec-strings.json").strings;
// S-PREVIEW ("Mockup · sample numbers, not live · not built") is the mockup banner only; it never ships (R24: no 'sample').
const FROZEN = Object.fromEntries(Object.entries(FROZEN_ALL).filter(([id]) => id !== "S-PREVIEW"));

const ROOT = path.join(__dirname, "..");
const FN = path.join(ROOT, "netlify", "functions");
const EXEC_PATH = path.join(FN, "_lib", "okr-exec.js");
function X() { return require(EXEC_PATH); } // throws MODULE_NOT_FOUND until built, failing each test on its own
const S = (id) => FROZEN[id];
const NODATA = S("S-ST-NODATA"); // "No data yet"

const cfg = (over = {}) => ({ ...JSON.parse(JSON.stringify(realConfig)), ...over });
const sec = (day, hm = "12:00") => Math.floor(Date.parse(`${day}T${hm}:00-07:00`) / 1000);
const msAt = (day, hm = "12:00") => sec(day, hm) * 1000;
const iso = (day, hm = "12:00") => new Date(msAt(day, hm)).toISOString();
const sub = (id, monthly, over = {}) => ({
  id: "sub_" + id, livemode: true, status: "active", start_date: sec("2026-06-01"), created: sec("2026-06-01"),
  customer: { id: "cus_" + id, email: id + "@example.com", name: "Name " + id },
  items: { data: [{ quantity: 1, price: { unit_amount: monthly * 100, recurring: { interval: "month", interval_count: 1 } } }] },
  ...over,
});
// 5 paying at Nov 24 and today ($3,206 MRR), 1 paused, 1 comp, 2 canceled before the window, 1 test-mode.
const SUBS = [
  sub("sam", 529), sub("lisa", 590), sub("mike", 579), sub("cassie", 979),
  sub("brooke", 529, { start_date: sec("2026-10-20", "19:20"), created: sec("2026-10-20", "19:20") }),
  sub("carlos", 120, { status: "paused" }),
  sub("robert", 0),
  sub("monica", 729, { status: "canceled", canceled_at: sec("2026-11-13"), ended_at: sec("2026-11-13") }),
  sub("charity", 549, { status: "canceled", canceled_at: sec("2026-11-23", "15:36"), ended_at: sec("2026-11-23", "15:36") }),
  sub("testmode", 999, { livemode: false }),
];
const NOW = msAt("2026-12-02", "14:41"); // Wed Dec 2, 2026, 2:41 PM MT; week = Mon Nov 30 – Sun Dec 6
const MACHINES = Array.from({ length: 8 }, (_, i) => ({ id: "m" + i, name: "M" + (i + 1), status: "active" }));
// This week: 1 website contact form, 1 hand-added Marketplace (name only), 1 Not a real lead, 1 TEST booking.
const leadsThisWeek = () => ({
  bookings: [
    { id: "b1", status: "new", bookingMode: "request", firstName: "TEST", lastName: "Muse", email: "muse@example.com", createdAt: iso("2026-12-01", "09:00") },
  ],
  waitlist: [],
  customers: [],
  contacts: [
    { id: "k1", origin: "form", channel: "email", status: "active", name: "Web Person", email: "web@example.com", phone: "801-555-0101", firstContactAt: iso("2026-12-01", "10:00"), createdAt: iso("2026-12-01", "10:00") },
    { id: "k2", origin: "manual", channel: "marketplace", status: "active", name: "Market Place", firstContactAt: iso("2026-12-01", "11:00"), createdAt: iso("2026-12-01", "11:00") },
    { id: "k3", origin: "manual", channel: "other", status: "not_real", name: "Spam Bot", email: "spam@example.com", firstContactAt: iso("2026-12-01", "12:00"), createdAt: iso("2026-12-01", "12:00") },
  ],
});
const liveGa = (over = {}) => ({
  ok: true, readMs: NOW, from: "2026-11-30", to: "2026-12-02", adsCostTo: "2026-12-01",
  formStarts: 9, bookPageViews: 64, exposures: 3, adsCost: {}, has: { percent: true, page_path: true, device: true, variant: false },
  scroll: { 25: 5, 50: 3, 75: 2, 90: 1 }, device: { mobile: 6, desktop: 3 },
  ...over,
});
const metaOk = (total = 0) => ({ ok: true, configured: true, readMs: NOW, total });
const linked = (confirmed = true) => cfg({ googleAdsLink: { confirmed, checkedOn: "2026-12-02" } });

function build(over = {}, { pricing = null, nowMs = NOW } = {}) {
  const input = {
    period: "week", nowMs, subs: SUBS, stripe: { configured: true }, fetchedAt: { portalMs: nowMs, stripeMs: nowMs },
    machines: MACHINES, rentals: [], config: linked(true), ga: liveGa(), meta: metaOk(0),
    ...leadsThisWeek(), ...over,
  };
  const report = C.buildReport(input);
  const ex = X().buildExecutive({ report, input, pricing, nowMs, portalOk: over.portalOk !== false });
  return { report, input, ex };
}
// Every number cell anywhere in the payload.
function cells(obj, out = []) {
  if (obj && typeof obj === "object") {
    if ("value" in obj && "text" in obj) out.push(obj);
    for (const v of Object.values(obj)) cells(v, out);
  }
  return out;
}

// ───────── R3 status rules (reference src/pace.py) ─────────
const KR2 = (actual, today) => X().deadlineStatus({ actual, target: 2, startVal: 0, startDay: "2026-11-24", deadlineDay: "2026-12-24", today, maxPerWeek: 1 });
test("T3a: KR2 0 of 2 on Dec 2 is At risk (expected 0.53), never On track", () => {
  const r = KR2(0, "2026-12-02");
  assert.equal(r.status, "risk");
  assert.ok(Math.abs(r.expected - 0.533) < 0.01);
});
test("T3b: KR2 1 start on Dec 2 is On track", () => assert.equal(KR2(1, "2026-12-02").status, "ok"));
test("T3c: KR2 1 start on Dec 9 is On track (equal to expected counts)", () => assert.equal(KR2(1, "2026-12-09").status, "ok"));
test("T3d: KR2 0 starts on Dec 10 is At risk (needed exactly 1 a week = max)", () => assert.equal(KR2(0, "2026-12-10").status, "risk"));
test("T3e: KR2 0 starts on Dec 11 is Off track (needed 1.08 a week)", () => assert.equal(KR2(0, "2026-12-11").status, "off"));
test("T3f: KR1 paying 4 of 6 with 1 free chamber is Off track", () => {
  assert.equal(X().deadlineStatus({ actual: 4, target: 6, startVal: 4, startDay: "2026-11-24", deadlineDay: "2026-12-24", today: "2026-12-02", maxPerWeek: 1, free: 1 }).status, "off");
});
const KR5 = (actual, daysCompleted, maxPerDay = 1) => X().weeklyLeadsStatus({ actual, targetPerWeek: 3, daysCompleted, maxPerDay }).status;
test("T3g: KR5 Monday 12:05 AM with 0 leads is On track (Monday morning is never red)", () => assert.equal(KR5(0, 0), "ok"));
test("T3h: KR5 Sunday with 1 lead is Off track", () => assert.equal(KR5(1, 6), "off"));
test("T3i: KR5 Wednesday with 2 leads is On track", () => assert.equal(KR5(2, 2), "ok"));
test("T3m: KR5 Thursday with 1 lead is At risk", () => assert.equal(KR5(1, 3), "risk"));
test("T3j: KR6 shares 6/8, 5/8, 3/8, 5/7 → On track, At risk, Off track, Too few to judge", () => {
  const s = (num, den) => X().shareStatus({ num, den, target: 0.75, low: 0.5, minN: 8 });
  assert.deepEqual([s(6, 8), s(5, 8), s(3, 8), s(5, 7)], ["ok", "risk", "off", "few"]);
});
test("T3k: goal header is the worst key result, Too few is neutral; summary counts goals", () => {
  const x = X();
  assert.equal(x.goalStatus(["risk", "ok"]), "risk");
  assert.equal(x.goalStatus(["ok", "few"]), "ok");
  assert.equal(x.goalStatus(["few", "few"]), "few");
  assert.equal(x.goalStatus(["ok", "nodata"]), "nodata");
  const line = x.summaryLine(["risk", "risk", "ok"]);
  assert.ok(line.startsWith(S("S-SUMMARY").replace("{n}", "3")), line);
  assert.ok(line.includes(S("S-SUM-OK").replace("{n}", "1")) && line.includes(S("S-SUM-RISK").replace("{n}", "2")), line);
});
test("T3l: the realistic max comes from the executive config block, not code", () => {
  const c = cfg();
  assert.ok(c.executive && c.executive.leadsPerDayMax === 1, "metrics-config.json needs executive.leadsPerDayMax = 1");
  assert.equal(KR5(1, 6, 2), "risk");
});
test("X-publishedRates: each default row stores a pricing key (for example months.3 or business), never a position", () => {
  const rows = cfg().executive.publishedRates;
  assert.ok(Array.isArray(rows) && rows.length, "metrics-config executive.publishedRates is required");
  for (const r of rows) {
    assert.equal(typeof r.key, "string", "each row needs a pricing key");
    assert.ok(/^(months|business)(\.[0-9]+)?$/.test(r.key), r.key);
    assert.ok(!("source" in r) && !("length" in r), "lookup is by key, not source/length");
  }
});
test("T4b/T2a: KR1 expected by today on Dec 2 from 5 at Nov 24 is 5.27, At risk with 3 free chambers", () => {
  const r = X().deadlineStatus({ actual: 5, target: 6, startVal: 5, startDay: "2026-11-24", deadlineDay: "2026-12-24", today: "2026-12-02", maxPerWeek: 1, free: 3 });
  assert.equal(Math.round(r.expected * 100) / 100, 5.27);
  assert.equal(r.status, "risk");
});
test("T6a–T6c: KR4 income Down $50 is At risk; down ≥ average rate is Off track; unchanged is On track", () => {
  const x = X();
  assert.equal(x.mrrStatus({ now: 3150, start: 3200, avgRate: 630 }), "risk");
  assert.equal(x.mrrStatus({ now: 2570, start: 3200, avgRate: 630 }), "off");
  assert.equal(x.mrrStatus({ now: 3200, start: 3200, avgRate: 630 }), "ok");
});

// ───────── R9 spend: a number, a real $0, or No data yet ─────────
const TODAY = "2026-12-02";
test("T9a: Meta read OK with no ad rows is a real $0, no warning", () => {
  const s = X().spendStates({ ga: liveGa({ adsCost: { "pb-search": 12 } }), meta: metaOk(0), cfg: linked(true), today: TODAY });
  assert.equal(s.meta.state, "zero");
  assert.equal(s.meta.amount, 0);
  assert.ok(!s.meta.note);
});
test("T9b: Meta error, timeout or rejected token is No data yet with the reason, never $0", () => {
  for (const meta of [{ ok: false, configured: true, reason: "Meta spend could not be read: timeout" }, { ok: false, configured: true, reason: "Invalid OAuth access token" }]) {
    const s = X().spendStates({ ga: liveGa(), meta, cfg: linked(true), today: TODAY });
    assert.equal(s.meta.state, "nodata");
    assert.equal(s.meta.amount, null);
    assert.equal(s.meta.note, S("S-META-ERR"));
  }
});
test("X-9b2: Meta not connected is No data yet, never $0", () => {
  const s = X().spendStates({ ga: liveGa(), meta: { ok: false, configured: false, reason: "Meta isn't connected." }, cfg: linked(true), today: TODAY });
  assert.equal(s.meta.state, "nodata");
  assert.equal(s.total.state, "nodata");
});
test("T9c: Google empty, link confirmed, range ends yesterday MT is a real $0", () => {
  const s = X().spendStates({ ga: liveGa({ adsCost: {}, adsCostTo: "2026-12-01" }), meta: metaOk(0), cfg: linked(true), today: TODAY });
  assert.equal(s.google.state, "zero");
  assert.equal(s.google.amount, 0);
});
test("T9d: Google empty, link not confirmed (or no googleAdsLink key) is No data yet", () => {
  for (const c of [linked(false), cfg()]) {
    const s = X().spendStates({ ga: liveGa({ adsCost: {} }), meta: metaOk(0), cfg: c, today: TODAY });
    assert.equal(s.google.state, "nodata");
    assert.equal(s.google.note, S("S-G-LINK"));
  }
});
test("T9e: Google empty for a today-only range is No data yet with 'isn't in yet for today'", () => {
  const ga = { ok: true, readMs: NOW, from: TODAY, to: TODAY, adsCostTo: "2026-12-01", formStarts: 0, bookPageViews: 0 }; // no cost report: costTo < from
  const s = X().spendStates({ ga, meta: metaOk(0), cfg: linked(true), today: TODAY });
  assert.equal(s.google.state, "nodata");
  assert.equal(s.google.note, S("S-G-TODAY"));
});
test("T9f: Google read error is No data yet and the total is No data yet", () => {
  const s = X().spendStates({ ga: { ok: false, reason: "Google Analytics could not be read: 503" }, meta: metaOk(0), cfg: linked(true), today: TODAY });
  assert.equal(s.google.state, "nodata");
  assert.equal(s.total.state, "nodata");
  assert.equal(s.total.amount, null);
});
test("T9g: both read OK with $0 → Paid ad spend $0, On track (never red)", () => {
  const s = X().spendStates({ ga: liveGa({ adsCost: {} }), meta: metaOk(0), cfg: linked(true), today: TODAY });
  assert.equal(s.total.state, "zero");
  assert.equal(s.total.amount, 0);
  assert.equal(s.total.status, "ok");
});
test("X-9h: any paid spend above $0 is At risk (target $0, Matthew Nov 28)", () => {
  const s = X().spendStates({ ga: liveGa({ adsCost: { "pb-search": 40 } }), meta: metaOk(80), cfg: linked(true), today: TODAY });
  assert.equal(s.total.state, "amount");
  assert.equal(s.total.amount, 120);
  assert.equal(s.total.status, "risk");
});

// ───────── R10 cost per lead ─────────
const spendOf = (state, amount) => ({ total: { state, amount } });
test("T10a: $120 spend and 4 real leads → $30", () => {
  const c = X().costPerLead({ spend: spendOf("amount", 120), realLeads: 4 });
  assert.equal(c.state, "amount"); assert.equal(c.amount, 30); assert.equal(c.text, "$30");
});
test("T10b: real $0 spend and 0 real leads → 'No leads yet'", () => {
  const c = X().costPerLead({ spend: spendOf("zero", 0), realLeads: 0 });
  assert.equal(c.state, "no_leads"); assert.equal(c.text, S("S-NO-LEADS"));
});
test("T10c: real $0 spend and 2 real leads → $0", () => {
  const c = X().costPerLead({ spend: spendOf("zero", 0), realLeads: 2 });
  assert.equal(c.text, "$0");
});
test("T10d: spend No data yet → CPL No data yet (even with leads)", () => {
  const c = X().costPerLead({ spend: spendOf("nodata", null), realLeads: 3 });
  assert.equal(c.state, "nodata"); assert.equal(c.text, NODATA);
});
test("X-10e: never prints total spend as the CPL ($120 spend, 0 leads is not '$120')", () => {
  const c = X().costPerLead({ spend: spendOf("amount", 120), realLeads: 0 });
  assert.equal(c.text, S("S-NO-LEADS"));
  assert.notEqual(c.amount, 120);
});
test("X-10f: real leads unknown (portal failed) → CPL No data yet, not a division by 0", () => {
  const c = X().costPerLead({ spend: spendOf("zero", 0), realLeads: null });
  assert.equal(c.text, NODATA);
});

// ───────── R7 / R17 leads: one shared count, by channel ─────────
test("T7a: KR5 equals the shared weeklyRealLeadCount and the report's real_leads row for the same week", () => {
  const { report, input, ex } = build();
  const shared = C.weeklyRealLeadCount(input, { from: "2026-11-30", to: "2026-12-02" });
  const row = report.rows.find((r) => r.id === "real_leads");
  assert.equal(ex.kr.KR5.value, shared);
  assert.equal(row.value, shared);
  assert.equal(shared, 2);
});
test("T7b: a Not a real lead entry and a TEST booking are not counted", () => {
  const { ex } = build();
  assert.equal(ex.kr.KR5.value, 2); // k1 web form + k2 Marketplace only
});
test("T17a: web-form + hand-added Marketplace → 2 this week, 'Website form 1 · Added by you: Marketplace 1'", () => {
  const { input } = build();
  const g = X().leadsByChannel(input, { from: "2026-11-30", to: "2026-12-02" });
  assert.equal(g.total, 2);
  assert.equal(g.groups.website, 1);
  assert.deepEqual(g.added, { marketplace: 1 });
  const { ex } = build();
  assert.match(ex.kr.KR5.breakdown, /Website form 1/);
  assert.ok(ex.kr.KR5.breakdown.includes(`${S("S-ADDED")}: Marketplace 1`), ex.kr.KR5.breakdown);
  assert.equal(ex.kr.KR5.label, S("S-KR5-L"));
});
// T17b's precondition ("before R27") no longer holds: Phase 1 and 2 ship in one PR (spec.md:49, Dec 2, 6:45 PM MT).
// With R27 shipped, an old Other lead stays on Other (T27b) and the for-now note is gone.
test("T17b/T27b: a hand-added Other lead noted 'KSL' stays under Other; with R27 shipped the for-now note is gone", () => {
  const extra = { id: "k9", origin: "manual", channel: "other", status: "active", name: "Ksl Buyer", note: "KSL", firstContactAt: iso("2026-12-02", "08:00"), createdAt: iso("2026-12-02", "08:00") };
  const { input } = build({ contacts: [...leadsThisWeek().contacts, extra] });
  const g = X().leadsByChannel(input, { from: "2026-11-30", to: "2026-12-02" });
  assert.equal(g.added.other, 1);
  assert.ok(!("ksl" in g.added));
  assert.equal(g.otherNote, null);
});
test("T17c/X-cover: coverage line is stated and nothing claims an all-channel total", () => {
  const { ex } = build();
  assert.equal(ex.kr.KR5.coverShort, S("S-COVER-SHORT"));
  assert.equal(ex.kr.KR5.cover, S("S-COVER"));
  const text = JSON.stringify(ex).toLowerCase();
  assert.ok(!text.includes("all channels") && !text.includes("total leads from every channel"));
});

// ───────── buildExecutive: happy path and states ─────────
test("Happy path: three goals; O1 big 5 'of 6', At risk; 'Need 1 more · 22 days left'; header updated time", () => {
  const { ex } = build();
  assert.deepEqual(ex.goals.map((g) => g.id), ["O1", "O2", "O3"]);
  const o1 = ex.goals[0];
  assert.equal(o1.big.value, 5);
  assert.equal(o1.status, "risk");
  assert.equal(o1.gap, S("S-GAP-NEED").replace("{n}", "1").replace("{d}", "22"));
  assert.equal(ex.kr.KR2.status, "risk");
  assert.equal(ex.kr.KR5.status, "ok"); // 2 leads, Wednesday (2 days completed) ≥ 0.86
});
test("T21a: header reads 'Updated 2:41 PM MT'", () => {
  const { ex } = build();
  assert.equal(ex.updated, S("S-UPDATED").replace("{time}", "2:41 PM"));
});
test("T11a: on Dec 2 MT the spend freshness reads 'Google Ads cost through Dec 1'", () => {
  const { ex } = build();
  assert.equal(ex.spend.googleFresh, S("S-G-FRESH").replace("{date}", "Dec 1"));
});
test("T12a: GA form starts 9 and /book views 64 are wired (no 'Not tracked yet')", () => {
  const { ex } = build();
  assert.equal(ex.rows.I16.value, 9);
  assert.equal(ex.rows.I15.value, 64);
  assert.notEqual(ex.rows.I16.status, "nt");
  assert.notEqual(ex.rows.I15.status, "nt");
});
test("T12b: GA fails → I15, I16, I18 'No data yet'; portal numbers still show", () => {
  const { ex } = build({ ga: { ok: false, reason: "Google Analytics could not be read: 500" } });
  for (const id of ["I15", "I16", "I18"]) {
    assert.equal(ex.rows[id].value, null, id);
    assert.equal(ex.rows[id].text, NODATA, id);
  }
  assert.equal(ex.kr.KR5.value, 2);
  assert.ok(ex.banners.some((b) => b.includes("Google Analytics")), JSON.stringify(ex.banners));
});
test("T20a: Stripe fails → banner names Stripe; O1 and O2 cards and rows read No data yet, never 0; leads still show", () => {
  const { ex } = build({ subs: [], stripe: { configured: true, error: "stripe_read_failed" } });
  assert.ok(ex.banners.includes(S("S-PART").replaceAll("{source}", "Stripe")), JSON.stringify(ex.banners));
  for (const g of ex.goals.slice(0, 2)) {
    assert.equal(g.status, "nodata", g.id);
    assert.equal(g.big.value, null, g.id);
    assert.equal(g.big.text, NODATA, g.id);
  }
  for (const id of ["KR1", "KR2", "KR4"]) assert.equal(ex.kr[id].value, null, id);
  assert.equal(ex.kr.KR5.value, 2);
});
test("X-20a2: Stripe not configured is No data yet, never 0 paying", () => {
  const { ex } = build({ subs: [], stripe: { configured: false } });
  assert.equal(ex.kr.KR1.value, null);
  assert.equal(ex.kr.KR1.text, NODATA);
});
test("X-20d: portal read failed → lead numbers and KR5 No data yet (never 0); CPL No data yet", () => {
  const { ex } = build({ portalOk: false, bookings: [], waitlist: [], customers: [], contacts: [], machines: [], rentals: [] });
  assert.equal(ex.kr.KR5.value, null);
  assert.equal(ex.kr.KR5.text, NODATA);
  assert.equal(ex.cpl.text, NODATA);
  assert.equal(ex.goals[2].status, "nodata");
});
test("T20c: Monday 12:05 AM MT with no leads → KR5 0 with 'No leads yet this week.' and CPL 'No leads yet'", () => {
  const mon = msAt("2026-12-07", "00:05");
  const { ex } = build({ ...{ bookings: [], waitlist: [], customers: [], contacts: [] }, ga: liveGa({ from: "2026-12-07", to: "2026-12-07", adsCostTo: "2026-12-06", adsCost: undefined }) }, { nowMs: mon });
  assert.equal(ex.kr.KR5.value, 0);
  assert.equal(ex.kr.KR5.empty, S("S-EMPTY-LEADS"));
  assert.equal(ex.kr.KR5.status, "ok");
  assert.equal(ex.cpl.text, S("S-NO-LEADS"));
});
test("X-empty: a new period with nothing yet shows real zeros with their empty lines, never blanks", () => {
  const { ex } = build({ bookings: [], waitlist: [], customers: [], contacts: [] });
  assert.equal(ex.kr.KR5.value, 0);
  assert.equal(typeof ex.kr.KR5.text, "string");
  assert.ok(ex.kr.KR5.text.length > 0);
});
test("X-nofake: every cell whose source failed is null + 'No data yet' — no fake $0 or 0% anywhere", () => {
  const { ex } = build({ subs: [], stripe: { configured: true, error: "x" }, ga: { ok: false, reason: "x" }, meta: { ok: false, configured: true, reason: "x" } });
  for (const c of cells(ex)) {
    if (c.status === "nodata") {
      assert.equal(c.value, null);
      assert.equal(c.text, NODATA);
    }
    if (c.value == null) assert.ok(!/^\$?0%?$/.test(String(c.text).trim()), `fake zero: ${JSON.stringify(c)}`);
  }
  assert.equal(ex.spend.total.state, "nodata");
});
test("T5b: before R28, KR3 is Not tracked yet with the reason; count and $ still show", () => {
  const rentals = [{ id: "r1", status: "active", stripeSubscriptionId: "sub_sam", endDate: "2027-01-06" }];
  const { ex } = build({ rentals });
  assert.equal(ex.kr.KR3.status, "nt");
  assert.equal(ex.kr.KR3.note, S("S-KR3-N"));
  assert.ok(ex.kr.KR3.value != null);
});
test("T5a: 3 linked rentals end in January and one Stripe sub's product name implies January but its rental ends in March → KR3 counts 3, not 4", () => {
  const march = sub("pat", 499, { items: { data: [{ quantity: 1, price: { unit_amount: 49900, nickname: "January 12-month home", product: { name: "January 12-month home" }, recurring: { interval: "month", interval_count: 1 } } }] } });
  const rentals = [
    { id: "r1", status: "active", stripeSubscriptionId: "sub_sam", endDate: "2027-01-06" },
    { id: "r2", status: "active", stripeSubscriptionId: "sub_lisa", endDate: "2027-01-19" },
    { id: "r3", status: "active", stripeSubscriptionId: "sub_mike", endDate: "2027-01-25" },
    { id: "r4", status: "active", stripeSubscriptionId: "sub_pat", endDate: "2027-03-15" },
  ];
  const { ex } = build({ subs: SUBS.concat([march]), rentals });
  assert.equal(ex.kr.KR3.count, 3);
  assert.equal(ex.kr.KR3.value, 1698);
  assert.equal(ex.kr.KR3.text, "$1,698");
});
test("T8a: 2 of 2 known source → '2 of 2', Too few to judge, 'Proposed: 75% by Dec 15'", () => {
  const contacts = leadsThisWeek().contacts.map((c) => (c.status === "active" ? { ...c, leadSource: { channel: "organic" } } : c));
  const { ex } = build({ contacts });
  assert.equal(ex.kr.KR6.text, "2 of 2");
  assert.equal(ex.kr.KR6.status, "few");
  assert.match(ex.kr.KR6.goal, /75% by Dec 15/);
});
test("T18a: R28 shipped and no check-in logged yet → I8 counts January check-ins due so far against 'Every check-in due date met'", () => {
  const rentals = [
    { id: "r1", status: "active", stripeSubscriptionId: "sub_sam", endDate: "2027-01-06" },
    { id: "r2", status: "active", stripeSubscriptionId: "sub_lisa", endDate: "2027-01-19" },
    { id: "r3", status: "active", stripeSubscriptionId: "sub_mike", endDate: "2027-01-25" },
  ];
  const { ex } = build({ rentals });
  assert.notEqual(ex.rows.I8.status, "nt");
  assert.match(ex.rows.I8.text, /^\d+ of \d+$/);
  assert.equal(ex.rows.I8.target, S("S-I8-ON"));
  assert.equal(S("S-I8-ON"), "Every check-in due date met");
  // Jan 6 check-in is due Dec 7, within 7 days of Dec 2, none logged → 0 of 1, At risk
  assert.equal(ex.rows.I8.text, "0 of 1");
  assert.equal(ex.rows.I8.status, "risk");
});
test("T18b: 'No goal yet' appears nowhere", () => {
  const { ex } = build();
  assert.ok(!JSON.stringify(ex).includes("No goal yet"));
});
test("T25b: /api/pricing failed → 'Published rates: No data yet'", () => {
  const { ex } = build({}, { pricing: null });
  assert.equal(ex.drills.keep.rates, S("S-RATES-ERR"));
});
test("T25b/X: a missing or non-positive rate is skipped, never shown as $0; rows use S-RATE-ROW", () => {
  const pricing = { months: { 12: 529, 4: 0 }, business: { 3: 929 } }; // 4-month missing/zero is not a fake $0
  const { ex } = build({}, { pricing });
  const rows = ex.drills.keep.rates;
  assert.ok(Array.isArray(rows));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].row, "Home · 12 months · $529 a month");
  assert.equal(rows[1].row, "Business · 3 months · $929 a month");
  assert.ok(!JSON.stringify(rows).includes("$0"));
  const { ex: empty } = build({}, { pricing: { months: {}, business: {} } });
  assert.equal(empty.drills.keep.rates, S("S-RATES-ERR"));
});
test("T25c: a correct pricing key pairs with the price at that key, not the row's position, name or term", () => {
  const pricing = { months: { 12: 529, 4: 579, 3: 659 }, business: { 3: 929, 12: 783 } };
  const config = cfg();
  // Name and term say 12-month Home, but the key is months.4 — the 4-month price must win.
  config.executive.publishedRates = [
    { "plan name": "Home · 12 months", key: "months.4", term: "a month" },
    { "plan name": "Business", key: "business.3", term: "a month" },
  ];
  const { ex } = build({ config }, { pricing });
  const rows = ex.drills.keep.rates;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].row, "Home · 12 months · $579 a month");
  assert.equal(rows[1].row, "Business · $929 a month");
  assert.notEqual(rows[0].text, "$529 a month");
});
test("T25c/X: an unknown, empty, or non-positive key is skipped, never shown as $0", () => {
  const pricing = { months: { 12: 529, 4: 0 }, business: { 3: 929 } };
  const config = cfg();
  config.executive.publishedRates = [
    { "plan name": "Home · 12 months", key: "months.12", term: "a month" },
    { "plan name": "Missing length", key: "months.99", term: "a month" },
    { "plan name": "Zero price", key: "months.4", term: "a month" },
    { "plan name": "Unknown map", key: "retail.12", term: "a month" },
    { "plan name": "Object not a price", key: "business", term: "a month" },
    { "plan name": "No key", term: "a month" },
    { "plan name": "Empty key", key: "", term: "a month" },
  ];
  const { ex } = build({ config }, { pricing });
  const rows = ex.drills.keep.rates;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].row, "Home · 12 months · $529 a month");
  assert.ok(!JSON.stringify(rows).includes("$0"));
});
test("T23a: payload holds no name, email, phone or Stripe id", () => {
  const { ex } = build();
  const text = JSON.stringify(ex);
  for (const bad of ["Web Person", "web@example.com", "801-555-0101", "Market Place", "sub_sam", "cus_sam", "sam@example.com"]) assert.ok(!text.includes(bad), bad);
});

// ───────── Source scans (R24, R25) ─────────
test("T24a (strings): okr-exec STRINGS is exactly the frozen strings.md table, minus the mockup-only S-PREVIEW", () => {
  assert.deepEqual(X().STRINGS, FROZEN);
});
test("T24a (banned words): no 'sample', medical, disease, treatment or FDA words in the strings", () => {
  const text = Object.values(FROZEN).join("\n");
  assert.ok(!/\b(sample|medical|disease|treat(s|ment|ing)?|cure|heal|fda|therapy)\b/i.test(text), text.match(/\b(sample|medical|disease|treat\w*|cure|heal|fda|therapy)\b/i));
});
test("T25a: no price literals in the dashboard code", () => {
  const src = fs.readFileSync(EXEC_PATH, "utf8");
  for (const p of ["529", "549", "559", "579", "590", "729", "929"]) assert.ok(!new RegExp(`\\b${p}\\b`).test(src), p);
});
test("T26a: removed items are gone from the strings and code", () => {
  const src = fs.readFileSync(EXEC_PATH, "utf8") + Object.values(X().STRINGS).join("\n");
  for (const gone of ["How our tests are doing", "Supporting number", "Keep from dropping", "Sources ›"]) assert.ok(!src.includes(gone), gone);
});

// ───────── Handler: one request, admin-only ─────────
function loadWith(file, stubs) {
  const resolved = {};
  for (const [rel, impl] of Object.entries(stubs)) resolved[path.join(FN, rel + ".js")] = impl;
  const orig = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (parent && parent.filename) {
      let full = path.resolve(path.dirname(parent.filename), req);
      if (!full.endsWith(".js") && !full.endsWith(".json")) full += ".js";
      if (resolved[full]) return resolved[full];
    }
    return orig.call(this, req, parent, ...rest);
  };
  try { const f = path.join(FN, file); delete require.cache[f]; return require(f); } finally { Module._load = orig; }
}
const realAdmin = require("../netlify/functions/_lib/admin");
const memStorage = () => {
  const d = leadsThisWeek();
  return {
    listBookings: async () => d.bookings, listWaitlist: async () => d.waitlist, listManualCustomers: async () => d.customers,
    listContactMessages: async () => d.contacts, listMachines: async () => MACHINES, listRentals: async () => [],
    getStripeConfig: async () => null, getCampaignList: async () => [], getStaticMetrics: async () => ({ values: {} }),
  };
};
test("X-auth: GET /api/admin/metrics without auth is 401 and returns no executive data", async () => {
  const { handler } = loadWith("admin-metrics.js", { "_lib/storage": memStorage() });
  const res = await handler({ httpMethod: "GET", headers: {}, queryStringParameters: { period: "week" } }, {});
  assert.equal(res.statusCode, 401);
  assert.ok(!String(res.body || "").includes("executive"));
});
test("T23b: POST /api/admin/metrics is 405", async () => {
  const { handler } = loadWith("admin-metrics.js", { "_lib/storage": memStorage(), "_lib/admin": { ...realAdmin, requireAuth: async () => null } });
  const res = await handler({ httpMethod: "POST", headers: {}, body: "{}" }, {});
  assert.equal(res.statusCode, 405);
  X(); // the Goals build must exist for this suite to pass
});
test("X-one-request: the same GET returns `executive`; Stripe unset → No data yet, leads still counted", async () => {
  const { handler } = loadWith("admin-metrics.js", { "_lib/storage": memStorage(), "_lib/admin": { ...realAdmin, requireAuth: async () => null } });
  const res = await handler({ httpMethod: "GET", headers: {}, queryStringParameters: { period: "week" } }, {});
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.ok(body.executive, "payload needs `executive`");
  assert.equal(body.executive.kr.KR1.text, NODATA);
  assert.equal(body.executive.sources.stripe, "nodata");
  assert.equal(typeof body.executive.kr.KR5.value, "number");
});

// ───────── Remaining capabilities.md tests (added with the build) ─────────
const GAO = require("../netlify/functions/_lib/ga-okr");
const ccCfg = () => { const c = linked(true); c.contactClickFields = { confirmed: true, checkedOn: "2026-12-02" }; return c; };
test("T2b: paying ≥ 6 → O1 bar full, gap line 'Goal reached', On track", () => {
  const { ex } = build({ subs: [...SUBS, sub("new1", 529, { start_date: sec("2026-11-28"), created: sec("2026-11-28") })] });
  assert.equal(ex.kr.KR1.value, 6);
  assert.equal(ex.goals[0].bar.pct, 100);
  assert.equal(ex.kr.KR1.gap, S("S-GAP-DONE"));
  assert.equal(ex.kr.KR1.status, "ok");
});
test("T4a: 5 paying subs and 1 paused → KR1 '5'", () => {
  const { ex } = build();
  assert.equal(ex.kr.KR1.text, "5");
});
test("T6b: start $3,200, now $2,570, average rate $630 → KR4 Off track", () => {
  assert.equal(X().mrrStatus({ now: 2570, start: 3200, avgRate: 630 }), "off");
});
test("T13a/T13b: I17 counts homepage taps by source (TEST left out); a /book tap shows only in the drill by page", () => {
  const resp = { contactClicks: { rows: [
    { dimensionValues: [{ value: "/" }, { value: "hero" }, { value: "0" }], metricValues: [{ value: "2" }] },
    { dimensionValues: [{ value: "/" }, { value: "footer" }, { value: "0" }], metricValues: [{ value: "1" }] },
    { dimensionValues: [{ value: "/" }, { value: "hero" }, { value: "1" }], metricValues: [{ value: "1" }] },
    { dimensionValues: [{ value: "/book" }, { value: "header" }, { value: "0" }], metricValues: [{ value: "1" }] },
  ] } };
  const mapped = GAO.mapOkrReports(resp, { page_path: true, source: true, test_traffic: true });
  const { ex } = build({ config: ccCfg(), ga: liveGa({ contactClicks: mapped.contactClicks }) });
  assert.equal(ex.rows.I17.text, "3 · hero 2 · footer 1");
  assert.equal(ex.rows.I17.byPage["/book"], 1);
});
test("T13c/T18c: 0 homepage taps by Friday 6 PM MT → At risk; target is the provisional one", () => {
  const fri = msAt("2026-12-04", "18:30");
  const { ex } = build({ config: ccCfg(), ga: liveGa({ contactClicks: { home: {}, byPage: {} } }) }, { nowMs: fri });
  assert.equal(ex.rows.I17.status, "risk");
  assert.equal(ex.rows.I17.target, S("S-I17-TS"));
  assert.match(S("S-I17-TS"), /provisional/);
});
test("T14a/T14b: a lead from Sat 5:30 PM MT with no touch is not waiting at Mon 8:20 AM (50 business min) but is at Mon 9:10 AM", () => {
  const lead = { id: "w1", origin: "form", channel: "email", status: "active", name: "Wait Person", email: "wait@example.com", firstContactAt: iso("2026-12-05", "17:30"), createdAt: iso("2026-12-05", "17:30") };
  const input = { ...leadsThisWeek(), contacts: [lead], bookings: [] };
  assert.equal(X().waitingForReply(input, msAt("2026-12-07", "08:20")), 0);
  assert.equal(X().waitingForReply(input, msAt("2026-12-07", "09:10")), 1);
  const { ex } = build({ contacts: [lead], bookings: [] }, { nowMs: msAt("2026-12-07", "09:10") });
  assert.equal(ex.rows.I4.status, "risk");
});
test("T14a/X: a booking or waitlist lead leaves I4 when its status moves on, or when it is marked contacted or notified", () => {
  const booking = { id: "b_w", status: "new", bookingMode: "request", firstName: "Book", lastName: "Wait", email: "bw@example.com", createdAt: iso("2026-11-20", "10:00") };
  const wl = { id: "w_w", status: "queued", createdAt: iso("2026-11-20", "10:00") };
  const now = msAt("2026-12-02", "14:41");
  assert.equal(X().waitingForReply({ contacts: [], bookings: [booking], waitlist: [wl] }, now), 2);
  assert.equal(X().waitingForReply({ contacts: [], bookings: [{ ...booking, contactedAt: iso("2026-11-20", "12:00") }], waitlist: [wl] }, now), 1);
  assert.equal(X().waitingForReply({ contacts: [], bookings: [{ ...booking, status: "scheduled" }], waitlist: [wl] }, now), 1);
  assert.equal(X().waitingForReply({ contacts: [], bookings: [booking], waitlist: [{ ...wl, notifiedAt: iso("2026-11-21", "09:00") }] }, now), 1);
  assert.equal(X().waitingForReply({ contacts: [], bookings: [booking], waitlist: [{ ...wl, status: "converted" }] }, now), 1);
  const listed = { id: "c_w", origin: "form", channel: "email", status: "active", name: "Listed", email: "listed@example.com", firstContactAt: iso("2026-11-20", "10:00"), createdAt: iso("2026-11-20", "10:00"), touches: [{ at: iso("2026-11-20", "11:00"), how: "email" }] };
  assert.equal(X().waitingForReply({ contacts: [listed], bookings: [], waitlist: [] }, now), 0);
});
test("T15c: no chamber freed while someone waited → I2 shows the empty line and no status", () => {
  const { ex } = build();
  assert.equal(ex.rows.I2.text, S("S-I2-E"));
  assert.equal(ex.rows.I2.status, null);
});
test("T16a: a sub with cancel_at_period_end → I10 = 1, At risk", () => {
  const subs = SUBS.map((s) => (s.id === "sub_sam" ? { ...s, cancel_at_period_end: true } : s));
  const { ex } = build({ subs });
  assert.equal(ex.rows.I10.value, 1);
  assert.equal(ex.rows.I10.status, "risk");
});
function buildInv(invoices) {
  const input = { period: "week", nowMs: NOW, subs: SUBS, stripe: { configured: true }, fetchedAt: { portalMs: NOW, stripeMs: NOW }, machines: MACHINES, rentals: [], config: linked(true), ga: liveGa(), meta: metaOk(0), ...leadsThisWeek() };
  return X().buildExecutive({ report: C.buildReport(input), input, nowMs: NOW, portalOk: true, invoices });
}
test("T16b: invoices paid this month $529 and $579, one failed → I13 '$1,108 · 1 failed', At risk", () => {
  const inv = (amt, status, day, subId) => ({ livemode: true, status, amount_paid: status === "paid" ? amt * 100 : 0, amount_due: amt * 100, amount_remaining: status === "paid" ? 0 : amt * 100,
    subscription: subId, created: sec(day), attempt_count: 1, status_transitions: { paid_at: status === "paid" ? sec(day) : null, finalized_at: sec(day) } });
  const ex = buildInv({ ok: true, list: [inv(529, "paid", "2026-12-01", "sub_sam"), inv(579, "paid", "2026-12-02", "sub_mike"), inv(590, "open", "2026-12-01", "sub_lisa")] });
  assert.equal(ex.rows.I13.text, "$1,108 · 1 failed");
  assert.equal(ex.rows.I13.status, "risk");
});
test("T16c: the invoice read fails → I13 No data yet; I10 keeps the Stripe part and says 'Failed payments not read.'", () => {
  const ex = buildInv({ ok: false });
  assert.equal(ex.rows.I13.text, NODATA);
  assert.equal(typeof ex.rows.I10.value, "number");
  assert.equal(ex.rows.I10.note, S("S-I13-ERR"));
  assert.equal(S("S-I13-ERR"), "Failed payments not read.");
});
test("T14c: I5 is the same number as the Leads badge (2 due → '2')", () => {
  const Ld = require("../netlify/functions/_lib/leads");
  const mk = (id, f) => ({ id, origin: "manual", channel: "call", status: "active", name: "Due " + id, phone: "8015550100", followUpOn: f, firstContactAt: iso("2026-11-20", "10:00"), createdAt: iso("2026-11-20", "10:00") });
  const contacts = [mk("d1", "2026-12-01"), mk("d2", "2026-12-02"), mk("d3", "2026-12-20")];
  const badge = Ld.dueCount(contacts.map(Ld.normalizeLead).filter(Boolean), "2026-12-02");
  assert.equal(badge, 2);
  const { ex } = build({ contacts });
  assert.equal(ex.rows.I5.text, "2");
  assert.equal(ex.rows.I5.status, "risk");
});
test("T15a: 8 chambers, 5 paying all of Mon and Tue, read on Wed → I1 = 6, At risk", () => {
  const paying = [sub("a", 529), sub("b", 590), sub("c", 579), sub("d", 979), sub("e", 529)];
  const machines = Array.from({ length: 8 }, (_, i) => ({ id: "m" + i, name: "M" + (i + 1), status: "active" }));
  const { ex } = build({ subs: paying, machines });
  assert.equal(ex.rows.I1.value, 6);
  assert.equal(ex.rows.I1.text, "6");
  assert.equal(ex.rows.I1.status, "risk");
});
test("T15b: a rental cancelled Dec 1 3 PM MT, waitlist active, hold set Dec 2 10 AM MT on that chamber → I2 '1 of 1', On track", () => {
  const rentals = [{ id: "r_c", status: "cancelled", cancelledAt: iso("2026-12-01", "15:00"), chamberId: "ch3", startDate: "2026-11-01", endDate: "2027-01-31" }];
  const waitlist = [{ id: "w_1", status: "hold", createdAt: iso("2026-11-20", "09:00"), notifiedAt: iso("2026-12-02", "10:00"), notifiedChamberId: "ch3" }];
  const { ex } = build({ rentals, waitlist });
  assert.equal(ex.rows.I2.text, "1 of 1");
  assert.equal(ex.rows.I2.status, "ok");
});
