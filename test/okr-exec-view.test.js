// Goals page client (admin-okr-exec.js, admin-goals-capture.js): strings-only, every state renders, routes,
// removed items gone, no price literals, and the browser strings copy matches the frozen snapshot. No browser needed;
// the 390/1280/320 screenshots come from the local fixture (PR body).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const C = require("../netlify/functions/_lib/constellation");
const X = require("../netlify/functions/_lib/okr-exec");
const realConfig = require("../netlify/functions/_data/metrics-config.json");
const { strings } = require("../netlify/functions/_data/okr-exec-strings.json");

global.self = global;
delete require.cache[require.resolve("../admin-okr-exec-strings.js")];
require("../admin-okr-exec-strings.js");
const G = require("../admin-okr-exec.js");
const P2 = require("../admin-goals-capture.js");

const sec = (day, hm = "12:00") => Math.floor(Date.parse(`${day}T${hm}:00-07:00`) / 1000);
const NOW = sec("2026-12-02", "14:41") * 1000;
function payload(over = {}) {
  const { invoices = null, pricing: pricingOver, ...inputOver } = over;
  const input = { period: "week", nowMs: NOW, subs: [], stripe: { configured: true }, fetchedAt: { portalMs: NOW, stripeMs: NOW }, machines: [], rentals: [],
    config: JSON.parse(JSON.stringify(realConfig)), ga: { ok: true, readMs: NOW, from: "2026-11-30", to: "2026-12-02", adsCostTo: "2026-12-01", adsCost: {}, has: {}, scroll: {}, device: {} },
    meta: { ok: true, configured: true, readMs: NOW, total: 0 }, bookings: [], waitlist: [], customers: [], contacts: [], ...inputOver };
  const pricing = pricingOver !== undefined ? pricingOver : { months: { 12: 1, 4: 2 }, business: { 3: 3 } };
  return X.buildExecutive({ report: C.buildReport(input), input, pricing, nowMs: NOW, portalOk: true, invoices });
}
function inv(amt, status, day, subId) {
  return { livemode: true, status, amount_paid: status === "paid" ? amt * 100 : 0, amount_due: amt * 100, amount_remaining: status === "paid" ? 0 : amt * 100,
    subscription: subId, created: sec(day), attempt_count: 1, status_transitions: { paid_at: status === "paid" ? sec(day) : null, finalized_at: sec(day) } };
}
function overviewVal(html, id) {
  const m = html.match(new RegExp('data-id="' + id + '"[\\s\\S]*?<span class="v">([^<]*)</span>'));
  return m ? m[1] : null;
}
const RATE_BITS = (() => {
  const rs = payload().drills.keep.rates;
  return Array.isArray(rs) ? rs.flatMap((r) => [r.label, r.text, r.row]) : [];
})();
const textOf = (html) => html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, "\n").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .split("\n").map((s) => s.trim()).filter(Boolean);

test("X-strings: admin-okr-exec-strings.js is the frozen snapshot (run scripts/gen-goals-strings.js after a re-snapshot)", () => {
  assert.deepEqual({ ...global.PurebaricGoalsStrings }, strings);
  assert.ok(!("S-PREVIEW" in strings), "the mockup banner never ships");
});

test("X-routes: #okrs, #okrs/<fill|keep|leads|costs>[/<id>] parse; anything else is the overview", () => {
  assert.deepEqual(G.parseHash("#okrs"), { drill: null, item: null });
  assert.deepEqual(G.parseHash("#okrs/keep/i11"), { drill: "keep", item: "I11" });
  assert.deepEqual(G.parseHash("#okrs/costs"), { drill: "costs", item: null });
  assert.deepEqual(G.parseHash("#okrs/nope"), { drill: null, item: null });
  assert.equal(G.hashFor({ drill: "leads", item: "I17" }), "#okrs/leads/i17");
  assert.equal(G.weekLabel(NOW), "Week of Nov 30 – Dec 6");
});

const STATES = () => {
  const data = payload();
  return {
    populated: G.html({ data }), open: G.html({ data, openRows: new Set(["O1", "O2", "O3"]) }), explain: G.html({ data, pop: "O1" }),
    loading: G.html({ state: "loading", nowMs: NOW }), error: G.html({ state: "error", nowMs: NOW }),
    partial: G.html({ data: payload({ stripe: { configured: true, error: "x" } }) }),
    fill: G.html({ data, view: { drill: "fill", item: "I5" } }), keep: G.html({ data, view: { drill: "keep", item: "I11" } }),
    leads: G.html({ data, view: { drill: "leads", item: "I17" } }), costs: G.html({ data, view: { drill: "costs" } }),
  };
};
test("R20/R24 X-strings-only: every visible text in every state is a frozen string (placeholders filled) or a number", () => {
  const texts = Object.values(strings).flatMap((t) => t.split("|"));
  const pats = texts.map((t) => new RegExp("^" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\{[^}]+\\\}/g, ".+") + "$"));
  const known = (t) => {
    if (/^[\s·‹›✓!○–—?✕:+−$0-9,.%()/a-z-]*$/.test(t) || ["i", "▾", "▴"].includes(t)) return true;
    if (texts.includes(t) || pats.some((p) => p.test(t))) return true;
    if (RATE_BITS.includes(t)) return true;
    const parts = t.split(/ · |: /).filter(Boolean);
    if (parts.length > 1) return parts.every(known);
    return /^Goal \d$/.test(t); // eyebrow = S-D-GOAL + number
  };
  for (const [state, html] of Object.entries(STATES())) {
    const unknown = textOf(html).filter((t) => !known(t));
    assert.deepEqual(unknown, [], state);
  }
});
test("R24/R26: no banned words, no removed items, no price literals in the Goals client", () => {
  const all = Object.values(STATES()).join("\n");
  assert.doesNotMatch(all, /\b(sample|treat\w*|cure\w*|disease|FDA|medical|heal\w*|therap\w*)\b/i);
  for (const gone of ["How our tests are doing", "Supporting number", "Keep from dropping", "more ›", "Sources ›"]) assert.ok(!all.includes(gone), gone);
  for (const f of ["admin-okr-exec.js", "admin-okr-exec.css", "admin-goals-capture.js"]) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.doesNotMatch(src, /\$(?:529|549|559|579|590|729|929|979)\b/, f);
  }
});
test("R20: loading, error and partial states", () => {
  const s = STATES();
  const t = (h) => textOf(h).join("\n");
  assert.match(s.loading, /class="skel"/); assert.match(t(s.loading), /Loading your goals…/);
  assert.match(t(s.error), /Couldn't load your goals\./); assert.match(s.error, /data-retry="1"/); assert.match(t(s.error), /Week of Nov 30 – Dec 6/);
  assert.match(t(s.partial), /Couldn't read Stripe\./);
});
test("R1/R22: three goal cards with an (i) button, rows behind 'What to watch', status word next to every icon", () => {
  const s = STATES().populated;
  assert.equal((s.match(/<section class="goal/g) || []).length, 3);
  assert.equal((s.match(/class="info"/g) || []).length, 3);
  assert.equal((s.match(/class="rows-btn"/g) || []).length, 3);
  const dots = (s.match(/class="dot d-/g) || []).length;
  assert.equal((s.match(/<span class="sr">/g) || []).length >= dots, true);
  assert.match(STATES().explain, /role="dialog"/);
});
test("R19: drills show the definition list and an Open in link per item; costs drill shows both sources", () => {
  const s = STATES();
  assert.match(s.keep, /<details open data-id="I11"/);
  assert.match(s.keep, /What it means/); assert.match(s.keep, /Open in Rentals/);
  assert.match(textOf(s.costs).join("\n"), /Google Ads link not confirmed yet\./);
  assert.match(textOf(s.leads).join("\n"), /Google Analytics can run a few hours behind\./);
});
test("R28/R29 client: renewals list, check-in sheet strings, 60-day date rule, do-not-contact rows have no buttons", () => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver" }).format(new Date());
  const add = (n) => { const d = new Date(today + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const rentals = [{ id: "r1", status: "active", chamberId: "c1", endDate: add(30) }, { id: "r2", status: "active", chamberId: "c1", endDate: add(90) }, { id: "r3", status: "completed", endDate: add(10) }];
  assert.deepEqual(P2.renewalsComing(rentals).map((r) => r.id), ["r1"]);
  const h = P2.renewalsHtml(rentals, { chambers: [{ id: "c1", name: "Chamber C" }], openId: "r1" });
  for (const id of ["S-P2-RENTALS", "S-P2-CHECKIN", "S-P2-HOW", "S-P2-DATE", "S-P2-NOTE", "S-P2-SAVE", "S-P2-CANCEL", "S-P2-INPERSON", "S-P2-ANSWER", "S-P2-REN", "S-P2-NOTREN", "S-P2-NOANS", "S-P2-NONE", "S-P2-DATEERR"]) assert.ok(h.includes(strings[id].replace(/'/g, "&#39;")), id);
  assert.equal(P2.validDay(add(-60)), true); assert.equal(P2.validDay(add(-61)), false); assert.equal(P2.validDay(add(1)), false);
  const past = P2.pastHtml([
    { manualId: "a", name: "A", rentals: [{ status: "completed", endDate: add(-20) }] },
    { manualId: "b", name: "B", doNotContact: true, rentals: [{ status: "completed", endDate: add(-10) }] },
    { manualId: "c", name: "C", rentals: [{ status: "active", endDate: add(40) }] },
  ]);
  assert.equal((past.match(/data-wb="sent"/g) || []).length, 1, "only A gets buttons; B is do-not-contact; C is still renting");
  assert.ok(past.includes(strings["S-P2-PAST"]));
});
test("X-admin: admin.html mounts Goals and the capture lists, loads the new files, and the sub-tab is named Goals", () => {
  const html = fs.readFileSync(path.join(ROOT, "admin.html"), "utf8");
  for (const f of ["/admin-okr-exec.css", "/admin-okr-exec-strings.js", "/admin-okr-exec.js", "/admin-goals-capture.js"]) assert.ok(html.includes(f), f);
  assert.ok(!html.includes("admin-okr-tree"), "old tree client is gone");
  assert.match(html, /id="goalsMount"/); assert.match(html, /id="goalsRenewals"/); assert.match(html, /id="goalsPast"/);
  assert.match(html, /data-sub="okrs" onclick="showAnalyticsSub\('okrs'\)">Goals<\/button>/);
  assert.match(html, /_goals = data\.executive/);
});
test("T1c: an old bookmarked #okrs/<old id> opens the overview without errors", () => {
  for (const h of ["#okrs/o1", "#okrs/kr1", "#okrs/real_leads"]) assert.deepEqual(G.parseHash(h), { drill: null, item: null });
  assert.match(G.html({ data: payload(), view: G.parseHash("#okrs/o1") }), /<section class="goal/);
});
test("T1d: no helper sentence shows on the overview until an (i) is opened", () => {
  const s = STATES();
  const pop = textOf(s.explain).join("\n");
  for (const id of ["S-REPLY-NOTE", "S-KR1-D", "S-DEF-1", "S-KR1-RULE"]) assert.ok(!textOf(s.populated).join("\n").includes(strings[id]), id);
  assert.ok(pop.includes(strings["S-KR1-D"]));
});
test("T20b: the endpoint fails → error state with no goal numbers and a Try again button", () => {
  const s = STATES().error;
  assert.doesNotMatch(s, /<section class="goal/);
  assert.doesNotMatch(s, /class="costs"/);
  assert.match(s, /data-retry="1"/);
});
test("T19a/T19b: a row links to its drill with the item open; the drill's back link returns to #okrs", () => {
  const s = STATES();
  assert.match(s.populated, /href="#okrs\/fill\/i5"/);
  assert.match(s.fill, /<details open data-id="I5" id="gx-i5"/);
  assert.match(s.fill, /class="back" href="#okrs"/);
  assert.equal(strings["S-BACK"], "‹ All goals");
  // T19b: ‹ All goals restores the overview scrollY saved when leaving (390: y373 must not land at y142).
  const win = { scrollY: 373, calls: [], scrollTo(x, y) { this.calls.push([x, y]); this.scrollY = y; } };
  G.saveOverviewScroll(win);
  win.scrollY = 142;
  G.restoreOverviewScroll(win);
  assert.deepEqual(win.calls, [[0, 373]]);
  assert.equal(win.scrollY, 373);
});

test("T17a/D9: the O3 card shows 'Added by you' under the rows; the empty state (no hand-added lead) hides the line", () => {
  const mk = (channel) => ({ id: "k-" + channel, origin: "manual", channel, status: "active", name: "N " + channel, firstContactAt: "2026-12-01T17:00:00.000Z", createdAt: "2026-12-01T17:00:00.000Z" });
  const web = { id: "k-web", origin: "form", channel: "email", status: "active", name: "Web", email: "w@example.com", firstContactAt: "2026-12-01T17:00:00.000Z", createdAt: "2026-12-01T17:00:00.000Z" };
  const html = G.html({ data: payload({ contacts: [web, mk("marketplace")] }), openRows: new Set(["O3"]) });
  assert.match(html, new RegExp(strings["S-ADDED"] + ": Marketplace 1"));
  assert.match(html, /class="small added"/);
  const empty = G.html({ data: payload({ contacts: [web], bookings: [], waitlist: [] }), openRows: new Set(["O3"]) });
  assert.doesNotMatch(empty, new RegExp(strings["S-ADDED"]));
  assert.doesNotMatch(empty, /class="small added"/);
  assert.ok(empty.includes(strings["S-COVER-SHORT"]));
});
test("T27a: a KSL lead (and a DM lead) show by name under Added by you on the O3 card", () => {
  const mk = (channel) => ({ id: "k-" + channel, origin: "manual", channel, status: "active", name: "N " + channel, firstContactAt: "2026-12-01T17:00:00.000Z", createdAt: "2026-12-01T17:00:00.000Z" });
  const html = G.html({ data: payload({ contacts: [mk("ksl"), mk("dm")] }), openRows: new Set(["O3"]) });
  assert.match(html, new RegExp(strings["S-ADDED"] + ": " + strings["S-CH-KSL"] + " 1 · " + strings["S-CH-DM"] + " 1"));
});
test("T19a: 'Open in Leads' on I5 is marked to open the Leads tab filtered to due", () => {
  const s = STATES().fill;
  assert.match(s, /data-open="Leads"[^>]*data-for="I5"[^>]*data-lead-due="1"/);
});
test("I13 overview row shows the failed count, not cash collected; a failed invoice read still says No data yet, never 0", () => {
  const zero = G.html({ data: payload({ invoices: { ok: true, list: [inv(1110, "paid", "2026-12-01", "sub_a")] } }), openRows: new Set(["O2"]) });
  assert.equal(overviewVal(zero, "I13"), "0");
  assert.doesNotMatch(zero, /data-id="I13"[\s\S]{0,400}?\$1,110/);
  const one = G.html({ data: payload({ invoices: { ok: true, list: [inv(1110, "paid", "2026-12-01", "sub_a"), inv(590, "open", "2026-12-01", "sub_b")] } }), openRows: new Set(["O2"]) });
  assert.equal(overviewVal(one, "I13"), "1");
  const drill = G.html({ data: payload({ invoices: { ok: true, list: [inv(1110, "paid", "2026-12-01", "sub_a")] } }), view: { drill: "keep", item: "I13" } });
  assert.match(drill, /id="gx-i13"[\s\S]*?<span class="v">\$1,110 · 0 failed<\/span>/);
  const none = G.html({ data: payload({ invoices: { ok: false } }), openRows: new Set(["O2"]) });
  assert.equal(overviewVal(none, "I13"), strings["S-ST-NODATA"]);
  assert.equal(strings["S-ST-NODATA"], "No data yet");
  assert.notEqual(overviewVal(none, "I13"), "0");
});
test("T18a: the Goals page has no inputs (check-ins are logged on Rentals)", () => {
  const rentals = [{ id: "r1", status: "active", stripeSubscriptionId: "sub_x", endDate: "2027-01-06" }];
  const html = Object.values(STATES()).join("\n") + G.html({ data: payload({ rentals }), openRows: new Set(["O2"]) });
  assert.doesNotMatch(html, /<(input|textarea|select)\b/i);
});
test("T25: published rates use S-RATE-ROW; a failed pricing read shows S-RATES-ERR; the drill note is labeled", () => {
  const keep = STATES().keep;
  assert.match(keep, /Home · 12 months/);
  assert.match(keep, /\$1 a month/);
  const none = G.html({ data: payload({ pricing: null }), view: { drill: "keep", item: "I11" } });
  assert.ok(none.includes(strings["S-RATES-ERR"]));
  assert.ok(keep.includes(strings["S-DRILL-NOTE"]));
});
