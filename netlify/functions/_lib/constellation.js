// The admin Metrics tab: constellation OKRs, KPIs and leading metrics, rolled up by America/Denver
// calendar period (spec: /workspace/purebaric-team/pdm/spec-admin-metrics-tab.md). Pure: the handler
// (admin-metrics.js) reads Stripe and the portal stores and passes plain arrays in, so every rule here is
// unit-tested with fixtures (test/constellation.test.js).
//
// Rules worth knowing before changing anything:
//  - Paying rentals and MRR come from Stripe only: livemode, a non-zero rate (a $0 or 100%-forever
//    subscription is a comp), not paused (status "paused" or pause_collection set) and not canceled.
//    This deliberately does NOT reuse stripe-billing.js's LIVE set (it includes "paused") or the Home
//    tab's portal-derived MRR (dashboard-metrics.js).
//  - Real leads = completed bookings + waitlist signups + Customers tagged "lead" + contact-form rows,
//    TEST/internal excluded, one person = one lead (real email, else phone; placeholder addresses are
//    never a key), first-touch date wins. A waitlist removal never subtracts.
//  - Targets, baselines and thresholds live in _data/metrics-config.json. Provisional rows carry no
//    status call until the glossary lock confirms them.
//  - The payload is aggregates only: counts, dollars, dates and labels. No names, emails, phones,
//    addresses, messages, notes or record ids leave this module.

const { isStoredInternalLead } = require("./internal-lead");
const { isPlaceholderEmail } = require("./placeholder-email");
const { subscriptionAmount } = require("./stripe-billing");
const S = require("./static-metrics");
const P = require("./pace");
const { platformOf } = require("./campaign-platform");

const DAY_MS = 86400000;
const PERIODS = ["day", "week", "month", "quarter", "year"];

// ───────── America/Denver calendar ─────────
const MT_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
function mtParts(ms) {
  const p = Object.fromEntries(MT_PARTS.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}
// The MT calendar day (YYYY-MM-DD) of an epoch-ms instant.
function mtDayOfMs(ms) {
  const p = mtParts(ms);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}
// Epoch ms of 00:00 MT on a calendar day (DST-safe).
function mtMidnightMs(day) {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d);
  let guess = wall + 7 * 3600000;
  for (let i = 0; i < 2; i += 1) {
    const p = mtParts(guess);
    const asWall = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
    guess += wall - asWall;
  }
  return guess;
}
const utcDay = (day) => { const [y, m, d] = day.split("-").map(Number); return Date.UTC(y, m - 1, d); };
const fmtDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day, n) => fmtDay(utcDay(day) + n * DAY_MS);
const daysBetween = (a, b) => Math.round((utcDay(b) - utcDay(a)) / DAY_MS);

// Calendar period containing `day` (Mon–Sun weeks, calendar months/quarters/years), plus how much of it
// has elapsed as of `today` (both MT calendar days).
function periodBounds(period, day, today) {
  const p = PERIODS.includes(period) ? period : "day";
  const [y, m] = day.split("-").map(Number);
  let start, end;
  if (p === "day") { start = end = day; }
  else if (p === "week") {
    const dow = (new Date(utcDay(day)).getUTCDay() + 6) % 7; // Monday = 0
    start = addDays(day, -dow); end = addDays(start, 6);
  } else if (p === "month") {
    start = fmtDay(Date.UTC(y, m - 1, 1)); end = fmtDay(Date.UTC(y, m, 0));
  } else if (p === "quarter") {
    const q0 = Math.floor((m - 1) / 3) * 3;
    start = fmtDay(Date.UTC(y, q0, 1)); end = fmtDay(Date.UTC(y, q0 + 3, 0));
  } else {
    start = `${y}-01-01`; end = `${y}-12-31`;
  }
  const days = daysBetween(start, end) + 1;
  let elapsed;
  if (today < start) elapsed = 0;
  else if (today > end) elapsed = days;
  else elapsed = daysBetween(start, today) + 1;
  return { period: p, start, end, days, elapsed, complete: today > end, future: today < start };
}

// The instant the period's point-in-time values are read at: the end of the period, or for the current
// period the end of the last complete MT minute.
function asOfMs(bounds, nowMs) {
  const endMs = mtMidnightMs(addDays(bounds.end, 1)) - 1000;
  const lastMinute = Math.floor(nowMs / 60000) * 60000 - 1000;
  return Math.min(endMs, lastMinute);
}

// ───────── Stripe ─────────
function monthlyRate(sub) {
  const amount = subscriptionAmount(sub);
  const item = ((sub.items && sub.items.data) || [])[0] || {};
  const rec = (item.price && item.price.recurring) || item.plan || {};
  const n = Number(rec.interval_count) || 1;
  const per = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 }[rec.interval || "month"] || 1;
  return Math.round((amount * per / n) * 100) / 100;
}
const isPausedNow = (sub) => sub.status === "paused" || !!sub.pause_collection;
const isComp = (sub) => subscriptionAmount(sub) <= 0;

// Was this subscription a paying rental at instant `ms`? History is rebuilt from start/end dates; the
// pause state and price are only known as they are now (Stripe keeps no history of either here).
function payingAt(sub, ms, cfg) {
  if (!sub) return false;
  if (cfg.requireLivemode && sub.livemode !== true) return false;
  if (["incomplete", "incomplete_expired"].includes(sub.status)) return false;
  if (isComp(sub) || isPausedNow(sub)) return false;
  const startMs = (sub.start_date || sub.created || 0) * 1000;
  if (!startMs || startMs > ms) return false;
  if (sub.trial_end && sub.trial_end * 1000 > ms) return false;
  const endedSec = sub.ended_at || (sub.status === "canceled" ? sub.canceled_at : null);
  if (endedSec) return endedSec * 1000 > ms;
  return (cfg.payingStatuses || ["active"]).includes(sub.status);
}

function stripeSnapshot(subs, ms, cfg) {
  const paying = (subs || []).filter((s) => payingAt(s, ms, cfg));
  const mrr = Math.round(paying.reduce((t, s) => t + monthlyRate(s), 0) * 100) / 100;
  return { count: paying.length, mrr, ids: new Set(paying.map((s) => s.id)) };
}

// New paid starts: subscriptions that became paying with a start in [fromDay, toDay] (MT) and were
// paying on their first day (so a later comp or a never-paid incomplete does not count).
function newPaidStarts(subs, fromDay, toDay, cfg) {
  return (subs || []).filter((s) => {
    const startSec = s.start_date || s.created;
    if (!startSec) return false;
    const d = mtDayOfMs(startSec * 1000);
    if (d < fromDay || d > toDay) return false;
    if (cfg.requireLivemode && s.livemode !== true) return false;
    if (["incomplete", "incomplete_expired"].includes(s.status) || isComp(s)) return false;
    return true;
  }).length;
}

// ───────── Portal leads ─────────
const normEmail = (e) => String(e || "").trim().toLowerCase();
const phoneKey = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length >= 7 ? d.slice(-10) : ""; };
function personKey(rec) {
  const e = normEmail(rec.email);
  if (e && e.includes("@") && !isPlaceholderEmail(e)) return "e:" + e;
  const ph = phoneKey(rec.phone);
  if (ph) return "p:" + ph;
  return "id:" + (rec.kind || "") + ":" + (rec.id || Math.random());
}
function isInternal(rec) {
  // Explicit stored flag wins (true or false). Name/email rule only when the flag is absent (T17g).
  return isStoredInternalLead(rec);
}
const hasTag = (c, t) => Array.isArray(c.tags) && c.tags.some((x) => String(x).trim().toLowerCase() === t);
const isPartialBooking = (b) => b.status === "lead" || b.bookingMode === "lead";
const hasLeadSource = (r) => !!(r.leadSource && typeof r.leadSource === "object" && Object.values(r.leadSource).some(Boolean));

// Every record that counts toward a real lead, normalized. Internal/TEST rows are dropped here unless
// keepInternal is set (then each carries isInternal). `raw` is the stored record, for server-side grouping
// only (_lib/campaign-leads.js); it never goes into a report payload.
function leadRecords({ bookings = [], waitlist = [], customers = [], contacts = [] }, { keepInternal = false } = {}) {
  const out = [];
  for (const b of bookings) {
    if (isPartialBooking(b)) continue;
    out.push({ kind: "booking", id: b.id, at: b.createdAt, email: b.email, phone: b.phone, name: [b.firstName, b.lastName].filter(Boolean).join(" "), firstName: b.firstName, lastName: b.lastName, internal: b.internal, outOfArea: !!b.outOfArea, sourced: hasLeadSource(b), raw: b });
  }
  for (const w of waitlist) out.push({ kind: "waitlist", id: w.id, at: w.createdAt, email: w.email, phone: w.phone, name: w.name, internal: w.internal, outOfArea: w.category === "out-of-area", sourced: hasLeadSource(w), raw: w });
  for (const c of customers) {
    if (!hasTag(c, "lead")) continue;
    out.push({ kind: "customer", id: c.id, at: c.createdAt, email: c.email, phone: c.phone, name: c.name, internal: c.internal, outOfArea: hasTag(c, "out-of-area"), sourced: hasLeadSource(c) || (c.tags || []).some((t) => /^source-/i.test(String(t))), raw: c });
  }
  // Leads (R25): a lead counts in the week of its first contact (edits never move it); Not real never counts.
  for (const m of contacts) {
    if (!m || m.status === "not_real") continue;
    out.push({ kind: "contact", id: m.id, at: m.firstContactAt || m.createdAt, email: m.email, phone: m.phone, name: m.name, internal: m.internal, outOfArea: false, sourced: hasLeadSource(m), raw: m });
  }
  const dated = out.filter((r) => r.at);
  if (keepInternal) return dated.map((r) => ({ ...r, isInternal: isInternal(r) }));
  return dated.filter((r) => !isInternal(r));
}

// One person = one lead. First touch (earliest record) wins; out-of-area if any record says so.
function dedupeLeads(records) {
  const byKey = new Map();
  for (const r of records) {
    const k = personKey(r);
    const cur = byKey.get(k);
    if (!cur) { byKey.set(k, { key: k, firstAt: r.at, outOfArea: r.outOfArea, firstSourced: r.sourced }); continue; }
    if (r.outOfArea) cur.outOfArea = true;
    if (r.at < cur.firstAt) { cur.firstAt = r.at; cur.firstSourced = r.sourced; }
  }
  return [...byKey.values()].map((l) => ({ ...l, firstDay: mtDayOfMs(Date.parse(l.firstAt)) }));
}

// Earliest non-comp (livemode when required) subscription start per Stripe customer email, in epoch ms.
function firstPaidStartByEmail(subs, cfg) {
  const out = new Map();
  for (const s of subs || []) {
    if ((cfg.requireLivemode && s.livemode !== true) || isComp(s)) continue;
    const e = normEmail(s.customer && typeof s.customer === "object" ? s.customer.email : "");
    if (!e) continue;
    const ms = (s.start_date || s.created) * 1000;
    if (!out.has(e) || ms < out.get(e)) out.set(e, ms);
  }
  return out;
}
// Lead → rental: the lead's email started a paying subscription from a day before first touch to
// leadToRentalDays (30) after it. Matched on the server only.
function reachedRental(lead, startsByEmail, cfg) {
  if (!lead.key.startsWith("e:")) return false;
  const ms = startsByEmail.get(lead.key.slice(2));
  const first = Date.parse(lead.firstAt);
  return ms != null && ms >= first - DAY_MS && ms <= first + (cfg.leadToRentalDays || 30) * DAY_MS;
}

const inPeriod = (day, b) => day >= b.start && day <= b.end;
const dayOf = (iso) => mtDayOfMs(Date.parse(iso));

// ───────── Status calls ─────────
// Stock with a deadline: on track at/above target, or when the remaining MT days can still close the gap
// at no more than `perWeek` new paid starts a week (and, for rentals, there is a free machine for each).
const STATUS_LABEL = { on_track: "On track", at_risk: "At risk", off_track: "Off track", not_tracked: "Not tracked yet", behind: "Behind", too_thin: "Too thin to call", not_connected: "Not connected", no_data: "No data", provisional: "Provisional" };

// "Nov 25, 2026, 10:52 AM MT": when the numbers were read, shown on every panel so nobody takes them for live.
const MT_STAMP = new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
function formatMt(ms) { return `${MT_STAMP.format(new Date(ms))} MT`; }
// The time the data behind the report was read: the earlier of the portal and Stripe reads (a panel is only as
// fresh as its oldest source), falling back to the time the report was computed.
function lastUpdated({ nowMs, portalMs, stripeMs }) {
  const times = [portalMs, stripeMs].filter((t) => Number.isFinite(t));
  const at = times.length ? Math.min(...times) : nowMs;
  return {
    at: new Date(at).toISOString(),
    label: `Last updated ${formatMt(at)}`,
    portalAt: Number.isFinite(portalMs) ? new Date(portalMs).toISOString() : null,
    stripeAt: Number.isFinite(stripeMs) ? new Date(stripeMs).toISOString() : null,
    computedAt: new Date(nowMs).toISOString(),
  };
}

const money = (n) => (n == null ? null : Math.round(n * 100) / 100);
const usd = (n) => "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ───────── Spend (CPL, CAC) ─────────
// Hand-entered days from the campaign list for one platform ("Google Ads" or "Meta"), inside from..to.
function manualSpend(campaigns, platform, from, to) {
  let amount = 0, days = 0; const times = [];
  for (const r of campaigns || []) {
    if (platformOf(r) !== platform || r.spendSource !== "manual") continue;
    for (const e of r.spend || []) if (e.day >= from && e.day <= to) { amount += Number(e.amount) || 0; days += 1; if (e.enteredAt) times.push(e.enteredAt); }
  }
  return { amount: money(amount), days, live: false, lastUpdatedAt: S.latest(times) };
}
// A live cost is present when the API returned campaign rows (the sum may be $0) or a
// positive bare total. An empty object, a missing value or a bare 0 is not a cost row.
function liveCost(value) {
  if (value == null) return { present: false };
  if (typeof value === "object") {
    if (!Object.keys(value).length) return { present: false };
    const n = Object.values(value).reduce((t, x) => t + (Number(x) || 0), 0);
    return { present: true, amount: money(Number.isFinite(n) ? n : 0) };
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return { present: false };
  return { present: true, amount: money(n) };
}
function unknownSpend(reason) { return { amount: null, live: false, days: 0, unknown: true, lastUpdatedAt: null, reason: reason || "error" }; }
function liveSpend(amount, zero) { return { amount, live: true, days: 0, unknown: false, lastUpdatedAt: null, zero: !!zero }; }
const yesterdayOf = (day) => addDays(day, -1);
// Spend rules (Goals spec R9; DECISIONS 2026-12-02, reverses the 2026-11-27 "empty is never $0" rule for Meta):
// GOOGLE (GA4 advertiserAdCost): rows → their sum. An empty result is a real $0 only when the Ads link is
//   confirmed (metrics-config.json googleAdsLink.confirmed) AND the last day read is yesterday MT or earlier;
//   otherwise "No data yet" (reason "link" or "today"). Errors are "No data yet" (reason "error").
// META (Marketing API Insights): a successful read is its total, and a successful read with no ad rows is a
//   real $0. Errors, timeouts, token problems and "not connected" are "No data yet".
function googleSpend(ga, campaigns, from, to, opts = {}) {
  if (ga == null) return { ...manualSpend(campaigns, "Google Ads", from, to), unknown: false };
  if (!ga.ok) return unknownSpend("error");
  if (ga.adsCostTo && ga.adsCostTo < from) return unknownSpend("today");
  const cost = liveCost(ga.adsCost);
  if (cost.present) return liveSpend(cost.amount, cost.amount === 0);
  if (ga.adsCost == null || typeof ga.adsCost !== "object") return unknownSpend(opts.linkConfirmed ? "error" : "link");
  if (!opts.linkConfirmed) return unknownSpend("link");
  const today = opts.today || to;
  if (!ga.adsCostTo || ga.adsCostTo > yesterdayOf(today)) return unknownSpend("today");
  return liveSpend(0, true);
}
function metaSpend(meta, campaigns, from, to) {
  if (meta == null) return { ...manualSpend(campaigns, "Meta", from, to), unknown: false };
  if (!meta.ok) return unknownSpend(meta.configured === false ? "not_connected" : "error");
  const cost = liveCost(meta.byCampaign != null ? meta.byCampaign : meta.total);
  if (cost.present) return liveSpend(cost.amount, cost.amount === 0);
  return liveSpend(0, true); // a successful read with no ad rows is a real $0
}
// The total shows only when both sources have a number or a real $0; any unknown makes it unknown.
// When no live source is attempted (ga/meta null), existing hand-entered spend is unchanged.
function periodSpend({ ga, meta, campaigns, from, to, linkConfirmed = false, today = null }) {
  const google = googleSpend(ga, campaigns, from, to, { linkConfirmed, today: today || to });
  const fb = metaSpend(meta, campaigns, from, to);
  const hand = (p) => !p.live && !p.unknown;
  return { google, meta: fb, total: google.unknown || fb.unknown ? null : money((google.amount || 0) + (fb.amount || 0)),
    static: hand(google) || hand(fb),
    lastUpdatedAt: S.latest(hand(google) ? google.lastUpdatedAt : null, hand(fb) ? fb.lastUpdatedAt : null) };
}
function spendLine(spend, ga, meta) {
  const part = (name, p, liveFrom) => p.unknown ? `${name} (no data yet)`
    : `${name} ${usd(p.amount)} ${p.live ? `(live from ${liveFrom})` : (p.days ? `(entered by hand for ${p.days === 1 ? "1 day" : p.days + " days"})` : "(no spend entered yet)")}`;
  const why = [];
  if (!spend.google.live) why.push(spend.google.reason === "link" ? "Google Ads link not confirmed yet." : spend.google.reason === "today" ? "Google Ads cost isn't in yet for today." : ga && ga.ok ? "Google Ads cost isn't available in GA4." : "Google Ads cost needs Google Analytics.");
  if (!spend.meta.live) why.push(meta && meta.configured ? "Meta could not be read." : "Meta isn't connected.");
  const parts = `${part("Google", spend.google, "Google Ads")} + ${part("Meta", spend.meta, "Meta")}.`;
  return `${spend.total == null ? parts : `Spend ${usd(spend.total)}: ${parts}`}${why.length ? " " + why.join(" ") : ""}`;
}

// The MT days a report reads (GA4, Meta): the period start to its end, or to today while it's open.
// null for a period that hasn't started.
function reportRange(period, date, nowMs) {
  const today = mtDayOfMs(nowMs);
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(date || "") ? date : today;
  const b = periodBounds(PERIODS.includes(period) ? period : "day", anchor, today);
  if (b.future) return null;
  return { from: b.start, to: b.complete ? b.end : mtDayOfMs(asOfMs(b, nowMs)) };
}


// One shared weekly (or any range) real-lead count: same rule as the tree, the
// Monday scorecard, and any Home weekly figure. firstContactAt week; not_real
// and isStoredInternalLead already applied inside leadRecords.
function weeklyRealLeadCount(input, { from, to } = {}) {
  const leads = dedupeLeads(leadRecords(input));
  return leads.filter((l) => l.firstDay >= from && l.firstDay <= to).length;
}

// ───────── Config ─────────
// The keys every config must carry; anything else (targets, baselines, notes) is optional and may be null.
const REQUIRED_METRICS = ["payingRentals", "mrr", "januaryTermEnds", "newPaidStarts", "realLeads", "leadToRental", "cpl", "cac",
  "personalization", "paidUtilization", "serviceableLeads", "waitlistSignups", "activeWaitlist", "leadSourceCoverage", "scrollDepth", "deviceSplit"];
function loadConfig(raw) {
  const cfg = raw || require("../_data/metrics-config.json");
  if (!cfg || typeof cfg.metrics !== "object") throw new Error("metrics config: missing metrics");
  for (const k of REQUIRED_METRICS) if (!cfg.metrics[k]) throw new Error(`metrics config: missing ${k}`);
  if (!cfg.scorecardTolerance) throw new Error("metrics config: missing scorecardTolerance");
  return cfg;
}

// ───────── The report ─────────
// input: { period, date (MT day inside the period, default today), nowMs, subs (Stripe subscriptions,
//          status=all), stripe: { configured, error }, bookings, waitlist, customers, contacts, machines,
//          rentals, config }
// Completed MT days in the period before today (Monday = 0 for a week); the whole period once it has ended.
function completedDays(b) { return b.complete ? b.days : Math.max(0, (b.elapsed || 0) - 1); }
function buildReport(input) {
  const cfg = input.config;
  const M = cfg.metrics;
  const nowMs = input.nowMs;
  const today = mtDayOfMs(nowMs);
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(input.date || "") ? input.date : today;
  const b = periodBounds(input.period, anchor, today);
  const asOf = asOfMs(b, nowMs);
  const asOfDay = mtDayOfMs(asOf);
  const openMs = mtMidnightMs(b.start) - 1000; // end of the day before the period opens
  const subs = input.subs || [];
  const stripeOk = !!(input.stripe && input.stripe.configured && !input.stripe.error);
  const minN = cfg.tooThinMinN || 8;
  const ga = input.ga || null;
  const gaOk = !!(ga && ga.ok);
  const gaReason = ga && ga.reason ? ga.reason : "Google Analytics is not set up: GA4_SERVICE_ACCOUNT is missing or unreadable.";
  const collecting = cfg.ga4CustomDimensionsSince ? `Collecting since ${cfg.ga4CustomDimensionsSince}; GA doesn't backfill.` : "Collecting since the dimension was registered; GA doesn't backfill.";
  const dimMissing = (param) => `Waiting for the GA4 custom dimension "${param}" (customEvent:${param}) to appear in the property.`;

  const machines = (input.machines || []).filter((m) => m.status !== "archived").length || cfg.machinesFallback || 8;

  // Stripe snapshots
  const end = stripeSnapshot(subs, asOf, cfg);
  const open = stripeSnapshot(subs, openMs, cfg);
  const startsInPeriod = b.future ? 0 : newPaidStarts(subs, b.start, b.complete ? b.end : asOfDay, cfg);
  const winFrom = M.newPaidStarts.windowStart, winTo = M.newPaidStarts.deadline;
  const startsInWindow = newPaidStarts(subs, winFrom, asOfDay < winTo ? asOfDay : winTo, cfg);
  const winOpen = stripeSnapshot(subs, mtMidnightMs(winFrom), cfg);

  // Portal leads
  const records = leadRecords(input);
  const leads = dedupeLeads(records);
  const leadsIn = leads.filter((l) => inPeriod(l.firstDay, b) && l.firstDay <= asOfDay);
  const realLeads = leadsIn.length;
  const outOfArea = leadsIn.filter((l) => l.outOfArea).length;
  const cutoffMs = Date.parse(cfg.leadSourceCutoff);
  const postCutoff = leadsIn.filter((l) => Date.parse(l.firstAt) >= cutoffMs);
  const sourced = postCutoff.filter((l) => l.firstSourced).length;

  const internalFree = (arr) => (arr || []).filter((r) => r.createdAt && !isInternal({ ...r, name: r.name || [r.firstName, r.lastName].filter(Boolean).join(" ") }));
  const bookings = internalFree(input.bookings);
  const completed = bookings.filter((x) => !isPartialBooking(x) && inPeriod(dayOf(x.createdAt), b) && dayOf(x.createdAt) <= asOfDay).length;
  const partialKeys = new Set(bookings.filter((x) => isPartialBooking(x) && inPeriod(dayOf(x.createdAt), b) && dayOf(x.createdAt) <= asOfDay).map((x) => personKey({ ...x, kind: "booking" })));
  const partial = partialKeys.size;

  const wl = internalFree(input.waitlist);
  const wlInPeriod = wl.filter((w) => inPeriod(dayOf(w.createdAt), b) && dayOf(w.createdAt) <= asOfDay).length;
  const wlCumulative = wl.filter((w) => dayOf(w.createdAt) <= asOfDay).length;
  const inactive = new Set(M.activeWaitlist.inactiveStatuses || []);
  const wlActive = wl.filter((w) => dayOf(w.createdAt) <= asOfDay && !inactive.has(w.status) && !w.removedAt).length;

  // Lead → rental: real leads whose first touch is in the 30 days ending as-of, and how many of them
  // started a paying subscription (matched on the Stripe customer's email) within 30 days of first touch.
  const cohortFrom = addDays(asOfDay, -((cfg.leadToRentalDays || 30) - 1));
  const cohort = leads.filter((l) => l.firstDay >= cohortFrom && l.firstDay <= asOfDay);
  const subStartsByEmail = firstPaidStartByEmail(subs, cfg);
  const converted = cohort.filter((l) => reachedRental(l, subStartsByEmail, cfg)).length;

  // Portal term ends × Stripe rates
  const subById = new Map(subs.map((s) => [s.id, s]));
  const linked = (input.rentals || []).filter((r) => r.stripeSubscriptionId && subById.has(r.stripeSubscriptionId));
  const riskTo = addDays(asOfDay, cfg.mrrAtRiskDays || 60);
  const atRisk = linked.filter((r) => ["active", "scheduled"].includes(r.status) && r.endDate > asOfDay && r.endDate <= riskTo && payingAt(subById.get(r.stripeSubscriptionId), asOf, cfg));
  const atRiskMrr = money(atRisk.reduce((t, r) => t + monthlyRate(subById.get(r.stripeSubscriptionId)), 0));
  const janStart = M.januaryTermEnds.from, janEnd = M.januaryTermEnds.to;
  const janEnds = linked.filter((r) => ["active", "scheduled"].includes(r.status) && r.endDate >= janStart && r.endDate <= janEnd && payingAt(subById.get(r.stripeSubscriptionId), asOf, cfg));
  const janMrr = money(janEnds.reduce((t, r) => t + monthlyRate(subById.get(r.stripeSubscriptionId)), 0));
  // Renewals kept: linked rentals whose term ended in the period (to date) and whose subscription is still
  // paying as of the period's end.
  const due = linked.filter((r) => r.endDate && inPeriod(r.endDate, b) && r.endDate <= asOfDay && r.status !== "cancelled");
  const kept = due.filter((r) => payingAt(subById.get(r.stripeSubscriptionId), asOf, cfg)).length;

  const stripeVal = (v) => (stripeOk ? v : null);
  const rows = [];
  const row = (r) => rows.push({
    status: null, provisional: false, value: null, display: null, target: null, stretch: null, progress: null, note: "", static: false, lastUpdated: null, ...r,
  });
  const prov = (key) => !!(M[key] && M[key].provisional);
  const stripeMissing = stripeOk ? "" : (input.stripe && input.stripe.error ? "Stripe could not be read." : "Stripe is not configured.");

  // OKRs
  const pr = M.payingRentals;
  row({ id: "paying_rentals", section: "okr", label: "Paying rentals on rent (North Star)", source: "Stripe",
    value: stripeVal(end.count), display: stripeOk ? `${end.count} of ${machines} machines` : null,
    target: pr.target, stretch: pr.stretch, progress: stripeOk ? { current: end.count, target: pr.target, stretch: pr.stretch, targetLabel: "committed" } : null,
    status: stripeOk ? P.ROW_STATUS[P.deadlineStatus({ actual: end.count, target: pr.target, startVal: winOpen.count, startDay: winFrom, deadlineDay: pr.deadline,
      today: asOfDay, maxPerWeek: cfg.maxNewPaidStartsPerWeek || 1, free: machines - end.count }).status] : "no_data",
    note: stripeMissing || `Committed ${pr.target} by ${pr.deadline}; stretch ${pr.stretch}.` });
  row({ id: "mrr", section: "okr", label: "MRR (guardrail: hold or grow)", source: "Stripe",
    value: stripeVal(end.mrr), display: stripeOk ? usd(end.mrr) : null,
    target: stripeOk ? open.mrr : null, stretch: M.mrr.stretchMarkers ? M.mrr.stretchMarkers[0] : null,
    progress: stripeOk ? { current: end.mrr, target: open.mrr, stretch: (M.mrr.stretchMarkers || [])[0] || null, markers: M.mrr.stretchMarkers || [], targetLabel: "opening MRR", money: true } : null,
    status: stripeOk ? P.ROW_STATUS[P.mrrStatus({ now: end.mrr, start: open.mrr, avgRate: end.count ? end.mrr / end.count : 0 })] : "no_data",
    note: stripeMissing || `Opening MRR this period ${usd(open.mrr)}. ${(M.mrr.stretchMarkers || []).map(usd).join(" / ")} are stretch markers only, not the status call.` });
  row({ id: "january_term_ends", section: "okr", label: "January term ends kept", source: "Stripe rates + portal term ends", provisional: prov("januaryTermEnds"),
    value: stripeVal(janMrr), display: stripeOk ? `${usd(janMrr)} at risk · ${janEnds.length} rental${janEnds.length === 1 ? "" : "s"}` : null,
    status: stripeOk ? (prov("januaryTermEnds") ? "provisional" : null) : "no_data", note: stripeMissing || M.januaryTermEnds.note || "" });
  const nps = M.newPaidStarts;
  row({ id: "new_paid_starts_window", section: "okr", label: `New paid starts (${nps.windowStart} to ${nps.deadline})`, source: "Stripe",
    value: stripeVal(startsInWindow), display: stripeOk ? String(startsInWindow) : null, target: nps.target, stretch: nps.stretch,
    progress: stripeOk ? { current: startsInWindow, target: nps.target, stretch: nps.stretch, targetLabel: "committed" } : null,
    status: stripeOk ? P.ROW_STATUS[P.deadlineStatus({ actual: startsInWindow, target: nps.target, startVal: 0, startDay: nps.windowStart, deadlineDay: nps.deadline,
      today: asOfDay, maxPerWeek: cfg.maxNewPaidStartsPerWeek || 1 }).status] : "no_data",
    note: stripeMissing || "Window start is an assumption; confirm at the Nov 26 lock." });
  const rl = M.realLeads;
  const leadTargetForPeriod = rl.targetPerWeek != null ? rl.targetPerWeek * (b.days / 7) : null;
  row({ id: "real_leads", section: "okr", label: "Real leads", source: "Portal", provisional: prov("realLeads"),
    value: realLeads, display: `${realLeads} total · ${realLeads - outOfArea} serviceable`,
    target: leadTargetForPeriod != null ? Math.round(leadTargetForPeriod * 10) / 10 : null,
    progress: leadTargetForPeriod != null ? { current: realLeads, target: Math.round(leadTargetForPeriod * 10) / 10, targetLabel: prov("realLeads") || !rl.targetInForce ? "proposed target" : "target" } : null,
    status: prov("realLeads") || !rl.targetInForce ? "provisional" : P.ROW_STATUS[P.weeklyLeadsStatus({ actual: realLeads, targetPerWeek: rl.targetPerWeek, periodDays: b.days,
      daysCompleted: completedDays(b), maxPerDay: ((cfg.executive || {}).leadsPerDayMax) || 1 }).status],
    note: rl.note || "" });
  row({ id: "lead_to_rental", section: "okr", label: `Lead → rental (${cfg.leadToRentalDays || 30}-day cohort)`, source: "Stripe + portal",
    value: null, display: `${converted} of ${cohort.length} real leads`,
    status: cohort.length < minN ? "too_thin" : null,
    note: cohort.length < minN ? `Too thin to call: fewer than ${minN} real leads in the cohort.` : `Rate ${Math.round((converted / cohort.length) * 100)}% (target ${Math.round(M.leadToRental.targetRate * 100)}%).` });
  if (cohort.length >= minN) {
    const rate = converted / cohort.length;
    rows[rows.length - 1].value = Math.round(rate * 1000) / 1000;
    rows[rows.length - 1].status = rate >= M.leadToRental.targetRate ? "on_track" : "behind";
  }
  // Spend: Google Ads cost (live through GA4) + Meta (live through the Marketing API). A missing, empty or
  // errored live read is unknown ("No data yet"), never $0 and not a new hand-entered fallback. When no live
  // source is attempted, existing hand-entered days still apply and make the row static.
  const spend = periodSpend({ ga, meta: input.meta, campaigns: input.campaigns, from: b.start, to: b.complete ? b.end : asOfDay,
    linkConfirmed: !!(cfg.googleAdsLink && cfg.googleAdsLink.confirmed === true), today });
  const spendNote = spendLine(spend, ga, input.meta);
  const spendStatic = { static: spend.static, lastUpdated: spend.static ? S.stamp(spend.lastUpdatedAt) : null };
  const perLead = (n, noun) => `${n === 1 ? "1 " + noun : n + " " + noun + "s"}`;
  row({ id: "cpl", section: "okr", label: "Cost per real lead", source: "Google Ads (GA4) + Meta + portal", provisional: prov("cpl"), ...spendStatic,
    value: realLeads >= 1 && spend.total != null ? money(spend.total / realLeads) : null,
    display: realLeads < 1 ? "No real leads yet" : spend.total == null ? "—" : `${usd(spend.total / realLeads)} (${perLead(realLeads, "real lead")})`,
    status: prov("cpl") ? "provisional" : null, note: [spendNote, M.cpl.note].filter(Boolean).join(" ") });
  row({ id: "cac", section: "okr", label: "CAC", source: "Google Ads (GA4) + Meta + Stripe", provisional: prov("cac"), ...spendStatic,
    value: stripeOk && startsInPeriod >= 1 && spend.total != null ? money(spend.total / startsInPeriod) : null,
    display: !stripeOk ? null : startsInPeriod < 1 ? "No new paid starts yet" : spend.total == null ? "—" : `${usd(spend.total / startsInPeriod)} (${perLead(startsInPeriod, "new paid start")})`,
    status: !stripeOk ? "no_data" : prov("cac") ? "provisional" : null, note: stripeMissing || [spendNote, M.cac.note].filter(Boolean).join(" ") });
  const pz = M.personalization;
  if (!gaOk) row({ id: "personalization", section: "okr", label: "Personalization exposure / lift", source: "GA4", provisional: prov("personalization"), status: "not_connected", note: gaReason });
  else if (!ga.has.variant) row({ id: "personalization", section: "okr", label: "Personalization exposure / lift", source: "GA4", provisional: prov("personalization"), status: "not_connected",
    value: ga.exposures, display: `${ga.exposures} exposure${ga.exposures === 1 ? "" : "s"}`, note: dimMissing("variant") });
  else {
    const v = ga.variant;
    row({ id: "personalization", section: "okr", label: "Personalization exposure / lift", source: "GA4", provisional: prov("personalization"),
      value: v.control.exposures + v.personalized.exposures,
      display: `Control ${v.control.exposures} · personalized ${v.personalized.exposures} exposures`,
      status: v.control.exposures < (pz.minControlExposures || 100) ? "too_thin" : (prov("personalization") ? "provisional" : null),
      note: `Form starts by arm: control ${v.control.starts} · personalized ${v.personalized.starts}. Call on ${pz.callDate}, after at least ${pz.minControlExposures || 100} control exposures. ${collecting}` });
  }

  // KPIs
  const util = stripeOk ? end.count / machines : null;
  row({ id: "paid_utilization", section: "kpi", label: "Paid utilization", source: "Stripe ÷ portal machines",
    value: util == null ? null : Math.round(util * 1000) / 1000, display: stripeOk ? `${end.count}/${machines} (${(util * 100).toFixed(1)}%)` : null,
    target: M.paidUtilization.target, stretch: M.paidUtilization.stretch,
    progress: stripeOk ? { current: end.count, target: M.paidUtilization.target, stretch: M.paidUtilization.stretch, targetLabel: "committed" } : null, note: stripeMissing });
  const net = stripeOk ? money(end.mrr - open.mrr) : null;
  row({ id: "net_mrr_change", section: "kpi", label: "Net MRR change", source: "Stripe", value: net,
    display: stripeOk ? `${net >= 0 ? "+" : "−"}${usd(Math.abs(net))}` : null, note: stripeMissing });
  const arpu = stripeOk && end.count ? money(end.mrr / end.count) : null;
  row({ id: "arpu", section: "kpi", label: "ARPU", source: "Stripe", value: arpu, display: arpu == null ? (stripeOk ? "—" : null) : usd(arpu), note: stripeMissing });
  row({ id: "new_paid_starts", section: "kpi", label: "New paid starts (this period)", source: "Stripe", value: stripeVal(startsInPeriod), display: stripeOk ? String(startsInPeriod) : null, note: stripeMissing });
  row({ id: "completed_submits", section: "kpi", label: "Booking submits (completed)", source: "Portal bookings", value: completed, display: String(completed) });
  row({ id: "partial_leads", section: "kpi", label: "Partial leads (step 1 only)", source: "Portal bookings", value: partial, display: String(partial), note: "Own line; not a real lead." });
  row({ id: "renewals_kept", section: "kpi", label: "Renewals kept", source: "Stripe + portal",
    value: null, display: stripeOk ? `${kept} of ${due.length} due` : null,
    status: stripeOk ? (due.length < minN ? "too_thin" : null) : "no_data", note: stripeMissing || (due.length < minN ? "Counts only; too thin for a rate." : "") });

  // Leading
  row({ id: "mrr_at_risk", section: "leading", label: `MRR at risk (next ${cfg.mrrAtRiskDays || 60} days)`, source: "Portal term ends + Stripe rates",
    value: stripeVal(atRiskMrr), display: stripeOk ? `${usd(atRiskMrr)} · ${atRisk.length} rental${atRisk.length === 1 ? "" : "s"}` : null, note: stripeMissing });
  row({ id: "serviceable_leads", section: "leading", label: "Serviceable real leads", source: "Portal", provisional: prov("serviceableLeads"),
    value: realLeads - outOfArea, display: `${realLeads - outOfArea} (${outOfArea} out-of-area)` });
  row({ id: "waitlist_signups", section: "leading", label: "Waitlist signups", source: "Portal waitlist", provisional: prov("waitlistSignups"),
    value: wlInPeriod, display: `${wlInPeriod} this period · ${wlCumulative} all-time` });
  row({ id: "active_waitlist", section: "leading", label: "Active waitlist", source: "Portal waitlist", provisional: prov("activeWaitlist"),
    value: wlActive, display: String(wlActive), note: "Uses each entry's current status; past periods are approximate." });
  const covTarget = M.leadSourceCoverage.proposedTarget;
  row({ id: "lead_source_coverage", section: "leading", label: "Lead-source coverage (after Release 3)", source: "Portal lead-source fields", provisional: prov("leadSourceCoverage"),
    value: postCutoff.length >= minN ? Math.round((sourced / postCutoff.length) * 1000) / 1000 : null,
    display: `${sourced} of ${postCutoff.length} new real leads`,
    status: postCutoff.length < minN ? "too_thin" : "provisional",
    note: `Proposed target ${Math.round(covTarget * 100)}% by ${M.leadSourceCoverage.proposedBy}. Leads before the Release 3 cutoff are excluded.` });
  row({ id: "step1_to_step2", section: "leading", label: "Step 1 → step 2", source: "Portal bookings", value: null,
    display: `${partial} step-1 only · ${completed} completed`, status: "too_thin", note: "Too few for a rate yet." });
  // Team-entered: no portal or API source records these (see DECISIONS 2026-11-25 live metrics).
  for (const id of ["renewal_touch", "reply_time"]) {
    const sv = (input.staticValues || {})[id] || {};
    row({ id, section: "leading", label: S.STATIC_IDS[id].label, source: `Team-entered (${S.STATIC_IDS[id].who})`, provisional: prov(id === "renewal_touch" ? "renewalTouch" : "replyTime"),
      static: true, editable: true, lastUpdated: sv.lastUpdated || null, display: sv.value || "Not entered yet", note: sv.note || "" });
  }
  const gaRow = (id, label, key, build) => {
    if (!gaOk) return row({ id, section: "leading", label, source: "GA4", provisional: prov(key), status: "not_connected", note: gaReason });
    return row({ id, section: "leading", label, source: "GA4", provisional: prov(key), ...build() });
  };
  const thin = (num, den, unitNote) => (den >= minN ? { value: Math.round((num / den) * 1000) / 1000, note: `Rate ${Math.round((num / den) * 100)}%.${unitNote ? " " + unitNote : ""}` }
    : { status: "too_thin", note: `Too few for a rate yet.${unitNote ? " " + unitNote : ""}` });
  gaRow("booking_completion_rate", "Booking completion rate", "bookingCompletionRate", () => ({
    display: `${completed} completed of ${ga.formStarts} form starts`, ...thin(completed, ga.formStarts, "Completed from the portal; starts from GA4.") }));
  gaRow("form_starts", "Form starts", "formStarts", () => ({ value: ga.formStarts, display: String(ga.formStarts), note: "GA4 booking_form_start events." }));
  gaRow("paid_form_start_rate", "Paid form-start rate", "paidFormStartRate", () => (!ga.paid
    ? { display: "No paid campaigns listed", note: "Add the campaign to the campaign list (Meta or Google channel) or to the metrics config." }
    : { display: `${ga.paid.starts} form starts of ${ga.paid.sessions} paid sessions`, ...thin(ga.paid.starts, ga.paid.sessions, `Campaigns: ${(input.paidCampaigns || []).join(", ")}.`) }));
  gaRow("booking_page_visits", "Booking page visits", "bookingPageVisits", () => ({ value: ga.bookPageViews, display: String(ga.bookPageViews), note: "Page views of /book (home and business)." }));
  gaRow("scroll_depth", "Scroll depth", "scrollDepth", () => (!ga.has.percent
    ? { status: "not_connected", value: ga.scrollEvents, display: `${ga.scrollEvents} scroll event${ga.scrollEvents === 1 ? "" : "s"}`, note: dimMissing("percent") }
    : { display: `25%: ${ga.scroll[25]} · 50%: ${ga.scroll[50]} · 75%: ${ga.scroll[75]} · 90%: ${ga.scroll[90]}`,
        note: [ga.topScrollPage ? `Most scroll events: ${ga.topScrollPage.path} (${ga.topScrollPage.count}).` : (ga.has.page_path ? "" : "Page split waits on customEvent:page_path."), collecting].filter(Boolean).join(" ") }));
  gaRow("device_split", "Device split (widget engagement)", "deviceSplit", () => (!ga.has.device
    ? { status: "not_connected", note: dimMissing("device") }
    : { display: `${ga.device.mobile} mobile · ${ga.device.desktop} desktop${ga.device.unknown ? ` · ${ga.device.unknown} unknown` : ""}`,
        note: `Booking form starts by screen width (mobile is under 768 px). ${collecting}` }));

  for (const r of rows) r.statusLabel = r.status ? STATUS_LABEL[r.status] : null;

  return {
    updated: lastUpdated({ nowMs, portalMs: input.fetchedAt && input.fetchedAt.portalMs, stripeMs: stripeOk ? input.fetchedAt && input.fetchedAt.stripeMs : null }),
    period: { name: b.period, start: b.start, end: b.end, days: b.days, elapsed: b.elapsed, complete: b.complete, asOf: new Date(asOf).toISOString(), asOfDay, today },
    stripe: { configured: !!(input.stripe && input.stripe.configured), ok: stripeOk, error: input.stripe && input.stripe.error ? "stripe_read_failed" : null,
      testModeOnly: subs.length > 0 && subs.every((s) => s.livemode !== true) },
    sources: {
      ga4: gaOk ? "live" : "not_connected",
      googleAds: spend.google.live ? "live" : "not_connected",
      meta: spend.meta.live ? "live" : (input.meta && input.meta.ok ? "not_connected" : input.meta && input.meta.configured ? "error" : "not_connected"),
      readAt: gaOk && ga.readMs ? new Date(ga.readMs).toISOString() : null,
    },
    config: { version: cfg.version, provisionalCount: Object.values(M).filter((m) => m.provisional).length, scorecardTolerance: cfg.scorecardTolerance,
      static: true, lastUpdated: S.stamp(cfg.updatedAt) },
    staticFootnote: S.STATIC_FOOTNOTE,
    rows,
  };
}

module.exports = {
  PERIODS, STATUS_LABEL,
  mtDayOfMs, mtMidnightMs, addDays, periodBounds, asOfMs,
  monthlyRate, payingAt, stripeSnapshot, newPaidStarts,
  personKey, leadRecords, dedupeLeads, weeklyRealLeadCount, isPartialBooking, isInternal, hasTag, firstPaidStartByEmail, reachedRental,
  loadConfig, buildReport, formatMt, lastUpdated,
  manualSpend, liveCost, googleSpend, metaSpend, periodSpend, spendLine, reportRange, completedDays,
};
