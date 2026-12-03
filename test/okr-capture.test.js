// Goals Phase 2 one-tap capture (capabilities.md R27–R29; ships with Phase 1 in one PR, spec.md:49).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const Module = require("module");
const C = require("../netlify/functions/_lib/constellation");
const L = require("../netlify/functions/_lib/leads");
const G = require("../netlify/functions/_lib/goals-capture");
const Exec = require("../netlify/functions/_lib/okr-exec");
const realConfig = require("../netlify/functions/_data/metrics-config.json");
const realAdmin = require("../netlify/functions/_lib/admin");
const S = (id) => Exec.STRINGS[id];

const FN = path.join(__dirname, "..", "netlify", "functions");
const sec = (day, hm = "12:00") => Math.floor(Date.parse(`${day}T${hm}:00-07:00`) / 1000);
const msAt = (day, hm = "12:00") => sec(day, hm) * 1000;
const iso = (day, hm = "12:00") => new Date(msAt(day, hm)).toISOString();
const sub = (id, monthly, over = {}) => ({
  id: "sub_" + id, livemode: true, status: "active", start_date: sec("2026-06-01"), created: sec("2026-06-01"),
  customer: { id: "cus_" + id, email: id + "@example.com", name: "Name " + id },
  items: { data: [{ quantity: 1, price: { unit_amount: monthly * 100, recurring: { interval: "month", interval_count: 1 } } }] },
  ...over,
});
const SUBS = [sub("sam", 529), sub("lisa", 590), sub("mike", 579), sub("cassie", 979), sub("brooke", 529)];
const MACHINES = Array.from({ length: 8 }, (_, i) => ({ id: "m" + i, name: "M" + (i + 1), status: "active" }));
const rental = (id, subId, endDate, over = {}) => ({ id, status: "active", chamberId: "c" + id, stripeSubscriptionId: subId, startDate: "2026-07-06", endDate, renter: { name: "R " + id, email: subId.slice(4) + "@example.com" }, ...over });
function build(over = {}, nowMs = msAt("2026-12-02", "14:41")) {
  const input = {
    period: "week", nowMs, subs: SUBS, stripe: { configured: true }, fetchedAt: { portalMs: nowMs, stripeMs: nowMs },
    machines: MACHINES, rentals: [], config: JSON.parse(JSON.stringify(realConfig)),
    ga: { ok: true, readMs: nowMs, from: "2026-11-30", to: "2026-12-02", adsCostTo: "2026-12-01", formStarts: 0, bookPageViews: 0, exposures: 0, adsCost: {}, has: {}, scroll: {}, device: {} },
    meta: { ok: true, configured: true, readMs: nowMs, total: 0 },
    bookings: [], waitlist: [], customers: [], contacts: [], ...over,
  };
  const report = C.buildReport(input);
  return { input, report, ex: Exec.buildExecutive({ report, input, pricing: null, nowMs, portalOk: true }) };
}

// ───────── R27 channels ─────────
test("T27a: Add lead with channel KSL and a name only saves, and I14 shows 'KSL 1' under Added by you", () => {
  const nowMs = msAt("2026-12-02", "09:00");
  const v = L.validateLead({ name: "Ksl Buyer", type: "home", channel: "ksl" }, { nowMs });
  assert.deepEqual(v.errors, {}, JSON.stringify(v.errors));
  const lead = L.createManualLead(v.value, { nowMs });
  const { ex } = build({ contacts: [lead] });
  assert.ok(ex.rows.I14.breakdown.includes(`${S("S-ADDED")}: ${S("S-CH-KSL")} 1`), ex.rows.I14.breakdown);
});
test("T27a/X: dm is name-only allowed; gbp still needs an email, phone or link", () => {
  assert.deepEqual(L.validateLead({ name: "A", type: "home", channel: "dm" }).errors, {});
  assert.ok(Object.keys(L.validateLead({ name: "A", type: "home", channel: "gbp" }).errors).length > 0);
  assert.deepEqual(L.validateLead({ name: "A", type: "home", channel: "gbp", phone: "801-555-0100" }).errors, {});
});
test("T27b: an old lead on Other stays on Other (no migration)", () => {
  const row = { id: "o1", origin: "manual", channel: "other", status: "active", name: "Old", note: "KSL", firstContactAt: iso("2026-11-01"), createdAt: iso("2026-11-01") };
  assert.equal(L.normalizeLead(row).channel, "other");
});

// ───────── R28 check-ins ─────────
test("T28a: a rental ending Jan 6 with a check-in dated Dec 6 counts as on time (Dec 6 ≤ Jan 6 − 30 = Dec 7)", () => {
  const r = rental("r1", "sub_sam", "2027-01-06", { checkIns: [{ id: "x", at: "2026-12-06", how: "text", by: "Owner" }] });
  const { ex } = build({ rentals: [r] }, msAt("2026-12-08", "10:00"));
  assert.equal(ex.rows.I8.text, "1 of 1");
  assert.equal(ex.rows.I8.status, "ok");
});
test("T28a/X: no check-in by the due date is Off track; KR3 leaves Not tracked yet once any check-in exists", () => {
  const late = rental("r1", "sub_sam", "2027-01-06");
  const other = rental("r2", "sub_lisa", "2027-01-25", { checkIns: [{ id: "y", at: "2026-12-07", how: "call" }] });
  const { ex } = build({ rentals: [late, other] }, msAt("2026-12-08", "10:00"));
  assert.equal(ex.rows.I8.status, "off");
  assert.equal(ex.kr.KR3.status, "off");
});
test("T28b: a back-dated check-in 61 days ago is refused with 'Pick a date in the last 60 days.'", () => {
  const nowMs = msAt("2026-12-02", "14:00");
  const r = G.applyCheckIn(rental("r1", "sub_sam", "2027-01-06"), { how: "text", at: "2026-10-02" }, { nowMs });
  assert.equal(r.error, "date");
  assert.equal(S("S-P2-DATEERR"), "Pick a date in the last 60 days.");
  assert.ok(!G.applyCheckIn(rental("r1", "sub_sam", "2027-01-06"), { how: "text", at: "2026-10-03" }, { nowMs }).error, "60 days back is allowed");
  assert.equal(G.applyCheckIn(rental("r1", "sub_sam", "2027-01-06"), { how: "text", at: "2026-12-03" }, { nowMs }).error, "date", "never in the future");
});
test("T28c: answer Renewing takes that rental's rate out of the I11 at-risk total", () => {
  const nowMs = msAt("2026-12-08", "10:00");
  const base = build({ rentals: [rental("r1", "sub_cassie", "2027-01-06"), rental("r2", "sub_sam", "2027-01-20")] }, nowMs).ex.rows.I11.value;
  const ren = build({ rentals: [rental("r1", "sub_cassie", "2027-01-06", { renewal: { answer: "renewing", at: iso("2026-12-07"), by: "Owner" } }), rental("r2", "sub_sam", "2027-01-20")] }, nowMs).ex.rows.I11.value;
  assert.equal(base, 979 + 529);
  assert.equal(ren, 529);
});
test("X-R28: no answer 14 days after a check-in counts as a sign of leaving (I10); undo removes the check-in", () => {
  const nowMs = msAt("2026-12-20", "10:00");
  const r = rental("r1", "sub_sam", "2027-01-30", { checkIns: [{ id: "z", at: "2026-12-05", how: "email" }] });
  assert.equal(build({ rentals: [r] }, nowMs).ex.rows.I10.value, 1);
  const u = G.undoCheckIn(r, "z");
  assert.equal(u.rental.checkIns.length, 0);
  assert.equal(u.rental.audit.at(-1).text, "Check-in undone");
});

// ───────── R29 win-back ─────────
test("T29a: Invited back on 2 past renters, 1 replied → 'Invited 2 · Replied 1 · Rented again 0'", () => {
  const customers = [
    { id: "c1", email: "monica@example.com", winBack: { sentAt: iso("2026-12-02", "09:00"), repliedAt: iso("2026-12-02", "11:00") } },
    { id: "c2", email: "charity@example.com", winBack: { sentAt: iso("2026-12-02", "09:30") } },
  ];
  const { ex } = build({ customers });
  assert.equal(ex.rows.I3.text, "Invited 2 · Replied 1 · Rented again 0");
});
test("T29a/X: Rented again is derived from a new rental for the same email after the invite", () => {
  const c = { id: "c1", email: "monica@example.com", winBack: { sentAt: iso("2026-12-02", "09:00") } };
  assert.equal(G.rentedAgainAt(c, { rentals: [{ status: "scheduled", startDate: "2026-12-05", renter: { email: "Monica@example.com" } }] }), "2026-12-05");
  assert.equal(G.rentedAgainAt(c, { rentals: [{ status: "completed", startDate: "2026-06-05", renter: { email: "monica@example.com" } }] }), null);
});
test("T29b: a do-not-contact past renter gets no win-back (server refuses; client hides the buttons)", () => {
  const c = { id: "c1", email: "dnc@example.com", tags: ["Do not contact"] };
  assert.equal(G.customerDoNotContact(c), true);
  assert.equal(G.customerDoNotContact({ email: "x@example.com" }, { suppressed: [{ id: "x@example.com" }] }), true);
  assert.equal(G.customerDoNotContact({ email: "y@example.com" }, { contacts: [{ email: "Y@example.com", doNotContact: true }] }), true);
  assert.equal(G.applyWinBack(c, "sent", { doNotContact: true }).error, "do_not_contact");
});
test("T29c: Invited back does not change the real-lead count (KR5)", () => {
  const before = build({ customers: [{ id: "c1", email: "monica@example.com", tags: [] }] }).ex.kr.KR5.value;
  const after = build({ customers: [{ id: "c1", email: "monica@example.com", tags: [], winBack: { sentAt: iso("2026-12-02", "09:00") } }] }).ex.kr.KR5.value;
  assert.equal(after, before);
});

// ───────── PATCH routes (stubbed storage, no Blobs) ─────────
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
const authed = { ...realAdmin, requireAuth: async () => null, adminEmail: async () => "owner@example.com" };
const realStorage = require("../netlify/functions/_lib/storage");
test("X-R28 route: PATCH /api/admin/rentals/:id with checkIn appends it with an audit entry; a 61-day date is 400", async () => {
  const today = G.mtDay(Date.now());
  const d = (n) => { const x = new Date(today + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  let saved = null;
  const r1 = rental("r1", "sub_sam", d(40));
  const storage = { ...realStorage, getRental: async () => r1, updateRental: async (id, patch) => (saved = { ...r1, ...patch }) };
  const { handler } = loadWith("admin-rentals.js", { "_lib/storage": storage, "_lib/admin": authed });
  const call = (body) => handler({ httpMethod: "PATCH", path: "/api/admin/rentals/r1", headers: { "content-type": "application/json" }, body: JSON.stringify(body), queryStringParameters: {} }, {});
  const ok = await call({ checkIn: { how: "call", at: d(-3), note: "left a message" }, renewal: { answer: "no_answer" } });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(saved.checkIns.length, 1);
  assert.equal(saved.checkIns[0].by, "owner@example.com");
  assert.equal(saved.renewal.answer, "no_answer");
  assert.ok(saved.audit.length >= 2);
  const bad = await call({ checkIn: { how: "call", at: d(-61) } });
  assert.equal(bad.statusCode, 400);
  assert.equal(JSON.parse(bad.body).message, "Pick a date in the last 60 days.");
});
test("X-R29 route: PATCH /api/admin/customers/:id winBack saves sentAt; do-not-contact is 409; Leads are never written", async () => {
  let saved = null, leadWrites = 0;
  const cust = { id: "c1", email: "monica@example.com", tags: [] };
  const dnc = { id: "c2", email: "dnc@example.com", tags: ["do-not-contact"] };
  const storage = { ...realStorage, listManualCustomers: async () => [cust, dnc], listPromoSuppressions: async () => [], listContactMessages: async () => [],
    updateManualCustomer: async (id, patch) => (saved = { ...cust, ...patch }), putContactRecord: async () => { leadWrites++; } };
  const { handler } = loadWith("admin-customers.js", { "_lib/storage": storage, "_lib/admin": authed });
  const call = (id, body) => handler({ httpMethod: "PATCH", path: "/api/admin/customers/" + id, headers: { "content-type": "application/json" }, body: JSON.stringify(body), queryStringParameters: {} }, {});
  const ok = await call("c1", { winBack: { step: "sent" } });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.ok(saved.winBack.sentAt);
  assert.equal((await call("c2", { winBack: { step: "sent" } })).statusCode, 409);
  assert.equal(leadWrites, 0);
});

// ───────── Leads by Campaign uses the Leads-tab channel and the shared spend rules (Goals gap list, Dec 2) ─────────
const CL = require("../netlify/functions/_lib/campaign-leads");
test("X-channel: a hand-added Leads-tab lead is grouped by its channel field (KSL, Messenger, call), not the footnote", () => {
  const nowMs = msAt("2026-12-02", "14:00");
  const contacts = [
    { id: "m1", origin: "manual", channel: "ksl", status: "active", name: "Ksl Person", firstContactAt: iso("2026-12-01"), createdAt: iso("2026-12-01") },
    { id: "m2", origin: "manual", channel: "call", status: "active", name: "Call Person", phone: "801-555-0100", firstContactAt: iso("2026-12-01"), createdAt: iso("2026-12-01") },
    { id: "m3", origin: "manual", channel: "other", status: "active", name: "Other Person", email: "o@example.com", firstContactAt: iso("2026-12-01"), createdAt: iso("2026-12-01") },
  ];
  const r = CL.buildCampaignReport({ bookings: [], waitlist: [], customers: [], contacts, campaigns: [], subs: [], stripe: { configured: false }, nowMs, from: "2026-11-25", to: "2026-12-02", config: JSON.parse(JSON.stringify(realConfig)) });
  const labels = r.groups.map((g) => g.label);
  assert.ok(labels.includes("KSL, no campaign"), labels.join(" | "));
  assert.ok(labels.includes("Phone or text, no campaign"), labels.join(" | "));
});
test("X-spend: Leads by Campaign — an OK Meta read with no row for the campaign is a live $0; Google stays No data yet until the link is confirmed", () => {
  const nowMs = msAt("2026-12-02", "14:00");
  const rows = [
    { id: "g", name: "G", utmCampaign: "g", platform: "Google Ads", start: "2026-11-01", adsCampaignName: "Utah Search", spend: [], createdAt: iso("2026-11-01") },
    { id: "m", name: "M", utmCampaign: "m", platform: "Meta", channel: "Paid", start: "2026-11-01", adsCampaignName: "H-13", spend: [], createdAt: iso("2026-11-01") },
  ];
  const lead = { id: "b1", createdAt: iso("2026-11-20"), status: "new", firstName: "Ana", lastName: "Ruiz", email: "ana@example.com", utmCampaign: "g", leadSource: { utmCampaign: "g" } };
  const lead2 = { ...lead, id: "b2", email: "bo@example.com", firstName: "Bo", utmCampaign: "m", leadSource: { utmCampaign: "m" } };
  const run = (confirmed) => {
    const config = JSON.parse(JSON.stringify(realConfig)); config.googleAdsLink = { confirmed, checkedOn: "2026-12-02" };
    return CL.buildCampaignReport({ bookings: [lead, lead2], waitlist: [], customers: [], contacts: [], campaigns: rows, subs: [], stripe: { configured: false }, nowMs, from: "2026-11-01", to: "2026-12-01", config,
      liveSpend: { google: { ok: true, byCampaign: {}, costTo: "2026-12-01" }, meta: { ok: true, byCampaign: {} } } }).groups;
  };
  const off = run(false);
  assert.equal(off.find((g) => g.campaignId === "m").spendDisplay, "$0.00 (live from Meta)");
  assert.equal(off.find((g) => g.campaignId === "g").spendDisplay, "No data yet");
  assert.equal(run(true).find((g) => g.campaignId === "g").spendDisplay, "$0.00 (live from Google Ads)");
});

test("X-toast: They replied uses S-P2-WB-REPLY-SAVED; S-P2-WB-REPLY stays the button label", () => {
  const fs = require("fs");
  const path = require("path");
  const src = fs.readFileSync(path.join(__dirname, "../admin-goals-capture.js"), "utf8");
  assert.match(src, /S\('S-P2-WB-REPLY-SAVED'\)/);
  assert.match(src, /S\('S-P2-WB-REPLY'\)/);
  const toastLine = src.split("\n").find((l) => l.includes("S-P2-WB-REPLY-SAVED"));
  assert.ok(toastLine && toastLine.includes("toast"));
  const btnLine = src.split("\n").find((l) => l.includes("S-P2-WB-REPLY'") && !l.includes("SAVED"));
  assert.ok(btnLine && btnLine.includes("S-P2-WB-REPLY"));
  assert.ok(!btnLine.includes("toast("));
});
