// Executive Goals page (OKR overhaul v2): pure rules, no storage. Spec: purebaric-team/product/okr-executive/
// (capabilities.md R1–R29, approved by Matthew 2026-12-02 6:33 PM MT). Unit tests: test/okr-executive.test.js.
// Input = the same `input` and `report` admin-metrics already builds (one request). Output = counts and money
// totals only: no names, emails, phones or Stripe IDs (R23). Every visible word comes from STRINGS (R24), the
// frozen strings.md snapshot in _data/okr-exec-strings.json. A failed read is { value: null, text: "No data yet",
// status: "nodata" }, never 0 or $0 (R9, R20).
const C = require("./constellation");
const L = require("./leads");
const P = require("./pace");
const G = require("./goals-capture");
const { STRINGS } = require("./okr-exec-strings");

const S = (id) => STRINGS[id];
const fill = (id, vals) => Object.entries(vals || {}).reduce((t, [k, v]) => t.split("{" + k + "}").join(String(v)), S(id));
const NODATA = () => S("S-ST-NODATA");
const STATUS_WORD = { ok: "S-ST-OK", risk: "S-ST-RISK", off: "S-ST-OFF", few: "S-ST-FEW", nt: "S-ST-NT", nodata: "S-ST-NODATA" };
const ICON = { ok: "✓", risk: "!", off: "✕", few: "–", nt: "·", nodata: "?" };
const TZ = "America/Denver";
const MONDAY = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const TIME = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const WEEKDAY = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" });
const HOUR = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23", minute: "numeric", weekday: "short" });
const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const money = (n) => Math.round(Number(n) * 100) / 100;
function usd(n) {
  const v = money(n);
  const abs = Math.abs(v);
  const s = Number.isInteger(abs) ? abs.toLocaleString("en-US") : abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (v < 0 ? "−$" : "$") + s;
}
const monDay = (day) => MONDAY.format(new Date(day + "T12:00:00Z"));
const timeMt = (ms) => TIME.format(new Date(ms));
const addDays = C.addDays;
const dayOfMs = C.mtDayOfMs;
const dayOf = (iso) => (iso ? dayOfMs(Date.parse(iso)) : null);
const weekdayOf = (day) => DOW[WEEKDAY.format(new Date(C.mtMidnightMs(day) + 12 * 3600e3))];

// Cells
const cell = (value, text, status, extra = {}) => ({ value, text, status, ...extra });
const nodata = (extra = {}) => cell(null, NODATA(), "nodata", extra);
const nt = (extra = {}) => cell(null, "—", "nt", extra);

// ───────── R3 status rules (shared with constellation rows) ─────────
const { deadlineStatus, weeklyLeadsStatus, mrrStatus, shareStatus, goalStatus } = P;
function summaryLine(goalStatuses) {
  const order = [["ok", "S-SUM-OK"], ["risk", "S-SUM-RISK"], ["off", "S-SUM-OFF"], ["nodata", "S-SUM-ND"], ["nt", "S-SUM-NT"], ["few", "S-SUM-FEW"]];
  const parts = order.filter(([s]) => goalStatuses.includes(s)).map(([s, id]) => fill(id, { n: goalStatuses.filter((x) => x === s).length }));
  return `${fill("S-SUMMARY", { n: goalStatuses.length })}: ${parts.join(" · ")}`;
}

// ───────── R9 spend: a number, a real $0, or No data yet ─────────
// Same rules as constellation.periodSpend (one source of truth); this maps them to the Goals cells.
function spendStates({ ga, meta, cfg, today, from = null, to = null }) {
  const linkConfirmed = !!(cfg && cfg.googleAdsLink && cfg.googleAdsLink.confirmed === true);
  const range = { from: from || (ga && ga.from) || today, to: to || (ga && ga.to) || today };
  const g = ga == null ? { unknown: true, reason: "error" } : C.googleSpend(ga, [], range.from, range.to, { linkConfirmed, today });
  const m = meta == null ? { unknown: true, reason: "not_connected" } : C.metaSpend(meta, [], range.from, range.to);
  const part = (p, noteFor) => (p.unknown ? { state: "nodata", amount: null, note: noteFor(p.reason) }
    : { state: p.amount === 0 ? "zero" : "amount", amount: p.amount, note: null });
  const google = part(g, (r) => (r === "link" ? S("S-G-LINK") : r === "today" ? S("S-G-TODAY") : null));
  const fb = part(m, () => S("S-META-ERR"));
  let total;
  if (google.state === "nodata" || fb.state === "nodata") total = { state: "nodata", amount: null, status: "nodata", text: NODATA() };
  else {
    const amount = money(google.amount + fb.amount);
    // Target $0 (Matthew, Nov 28: zero paid ads): a real $0 is On track, any spend is At risk.
    total = { state: amount === 0 ? "zero" : "amount", amount, status: amount === 0 ? "ok" : "risk", text: usd(amount) };
  }
  google.text = google.state === "nodata" ? NODATA() : usd(google.amount);
  fb.text = fb.state === "nodata" ? NODATA() : usd(fb.amount);
  return { google, meta: fb, total };
}

// ───────── R10 cost per lead ─────────
function costPerLead({ spend, realLeads }) {
  const t = spend && spend.total;
  if (realLeads == null) return { state: "nodata", amount: null, text: NODATA() };
  // 0 real leads → 'No leads yet' even when spend can't be read (T20c): there is no cost per lead to show.
  if (realLeads < 1) return { state: "no_leads", amount: null, text: S("S-NO-LEADS") };
  if (!t || t.state === "nodata") return { state: "nodata", amount: null, text: NODATA() };
  const amount = money(t.amount / realLeads);
  return { state: "amount", amount, text: usd(amount) };
}

// ───────── R7 / R17 leads by channel (the shared real-lead rule) ─────────
const ADDED_LABEL = { marketplace: "S-CH-MKT", messenger: "S-CH-MSG", call: "S-CH-CALL", text: "S-CH-TEXT", email: "S-CH-EMAIL", ksl: "S-CH-KSL", dm: "S-CH-DM", gbp: "S-CH-GBP", other: "S-CH-OTHER" };
function leadsByChannel(input, { from, to }) {
  // First touch per person (same records and dedupe as weeklyRealLeadCount).
  const recs = C.leadRecords(input);
  const byKey = new Map();
  for (const r of recs) {
    const k = C.personKey(r);
    const cur = byKey.get(k);
    if (!cur || r.at < cur.at) byKey.set(k, r);
  }
  const groups = { website: 0, booking: 0, waitlist: 0, customer: 0 };
  const added = {};
  let total = 0;
  for (const r of byKey.values()) {
    const day = dayOf(r.at);
    if (!(day >= from && day <= to)) continue;
    total++;
    if (r.kind === "booking") groups.booking++;
    else if (r.kind === "waitlist") groups.waitlist++;
    else if (r.kind === "customer") groups.customer++;
    else if (r.raw && (r.raw.origin === "manual" || r.raw.manual)) {
      const ch = ADDED_LABEL[r.raw.channel] ? r.raw.channel : "other";
      added[ch] = (added[ch] || 0) + 1;
    } else groups.website++;
  }
  const hasNewChannels = L.CHANNELS.includes("ksl");
  return { total, groups, added, otherNote: hasNewChannels ? null : S("S-OTHER-NOW") };
}
function channelBreakdown(g) {
  const parts = [];
  if (g.groups.website) parts.push(`${S("S-CH-FORM")} ${g.groups.website}`);
  if (g.groups.booking) parts.push(`${S("S-CH-BOOK")} ${g.groups.booking}`);
  if (g.groups.waitlist) parts.push(`${S("S-CH-WAIT")} ${g.groups.waitlist}`);
  const added = Object.entries(g.added).map(([k, n]) => `${S(ADDED_LABEL[k])} ${n}`);
  if (added.length) parts.push(`${S("S-ADDED")}: ${added.join(" · ")}`);
  return parts.join(" · ");
}

// ───────── I4 business hours (Mon–Sat, 8 AM–6 PM MT) ─────────
function businessMinutes(fromMs, toMs, bh = { days: [1, 2, 3, 4, 5, 6], from: 8, to: 18 }) {
  if (!(toMs > fromMs)) return 0;
  let mins = 0;
  const step = 60 * 1000 * 5;
  for (let t = fromMs; t < toMs && mins < 600; t += step) {
    const parts = Object.fromEntries(HOUR.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
    const d = DOW[parts.weekday];
    const h = Number(parts.hour) + Number(parts.minute) / 60;
    if (bh.days.includes(d) && h >= bh.from && h < bh.to) mins += Math.min(5, (toMs - t) / 60000);
  }
  return mins;
}
// A lead is waiting until its first logged contact (Product Owner, Dec 2): Leads-list rows by their logged
// touches; booking requests until their status moves past "new" (Rental requests); waitlist entries until a hold
// or contact is stamped. Only leads that first reached us in the last 30 days are counted.
function waitingForReply(input, nowMs, bh) {
  const since = addDays(dayOfMs(nowMs), -29);
  const recs = C.leadRecords(input);
  let n = 0;
  for (const r of recs) {
    const atMs = Date.parse(r.at);
    if (!(dayOf(r.at) >= since)) continue;
    const raw = r.raw || {};
    let replied;
    if (r.kind === "contact") replied = (Array.isArray(raw.touches) && raw.touches.length > 0) || !!raw.lastContactedAt || raw.status !== "active" && raw.status != null;
    else if (r.kind === "booking") replied = !!raw.contactedAt || (raw.status && !["new", "lead"].includes(raw.status));
    else if (r.kind === "waitlist") replied = !!raw.contactedAt || !!raw.notifiedAt || (raw.status && !["queued", "new", "active"].includes(raw.status));
    else replied = true; // Customers tagged as leads are already in conversation
    if (replied) continue;
    if (businessMinutes(atMs, nowMs, bh) > 60) n++;
  }
  return n;
}

// ───────── Stripe helpers ─────────
function invoiceSummary(invoices, monthStart, monthEnd, nowMs) {
  if (!invoices || invoices.ok !== true) return null;
  const list = invoices.list || [];
  let paid = 0, failed = 0;
  const failedSubs = new Set();
  const since30 = nowMs - 30 * 86400e3;
  for (const inv of list) {
    if (!inv || inv.livemode === false) continue;
    const paidAt = inv.status_transitions && inv.status_transitions.paid_at ? inv.status_transitions.paid_at * 1000 : null;
    if (inv.status === "paid" && paidAt) {
      const d = dayOfMs(paidAt);
      if (d >= monthStart && d <= monthEnd) paid += (inv.amount_paid || 0) / 100;
    }
    const attemptedAt = (inv.status_transitions && inv.status_transitions.finalized_at ? inv.status_transitions.finalized_at * 1000 : (inv.created || 0) * 1000);
    const isFailed = (inv.status === "open" || inv.status === "uncollectible") && (inv.attempt_count || 0) > 0 && inv.amount_remaining > 0;
    if (isFailed) {
      const d = dayOfMs(attemptedAt);
      if (d >= monthStart && d <= monthEnd) failed++;
      if (attemptedAt >= since30 && inv.subscription) failedSubs.add(typeof inv.subscription === "string" ? inv.subscription : inv.subscription.id);
    }
  }
  return { paid: money(paid), failed, failedSubs };
}

// ───────── The page payload ─────────
const OBJECTIVES = [
  { id: "O1", key: "fill", krs: [{ id: "KR1", ind: ["I1", "I2", "I3"] }, { id: "KR2", ind: ["I4", "I5", "I6", "I7"] }] },
  { id: "O2", key: "keep", krs: [{ id: "KR3", ind: ["I8", "I9", "I10"] }, { id: "KR4", ind: ["I11", "I12", "I13"] }] },
  { id: "O3", key: "leads", krs: [{ id: "KR5", ind: ["I15", "I16", "I17", "I18"] }, { id: "KR6", ind: ["I14", "I19", "I20"] }] },
];
const OVERVIEW = { O1: ["KR1", ["KR2", "I4", "I5", "I1"]], O2: ["KR3", ["KR4", "I10", "I8", "I13"]], O3: ["KR5", ["KR6", "I17", "I16", "I15"]] };
const TABS = { KR1: "Rentals", KR2: "Rentals", KR3: "Rentals", KR4: "Home", KR5: "Leads", KR6: "Leads", I1: "Rentals", I2: "Waitlist", I3: "Customers", I4: "Leads", I5: "Leads",
  I6: "Rental requests", I7: "Leads", I8: "Rentals", I9: "Rentals", I10: "Rentals", I11: "Rentals", I12: "Home", I13: "Home", I14: "Leads", I15: "Analytics & Data",
  I16: "Analytics & Data", I17: "Analytics & Data", I18: "Rental requests", I19: "Leads", I20: "Leads" };
const GA_ROWS = new Set(["I15", "I16", "I17", "I18"]);

function buildExecutive({ report, input = {}, pricing = null, nowMs = Date.now(), portalOk = true, invoices = null, gaBaseline = null } = {}) {
  const cfg = input.config || C.loadConfig();
  const M = cfg.metrics;
  const X = cfg.executive || {};
  const per = report.period;
  const today = per.today || dayOfMs(nowMs);
  const asOfDay = per.asOfDay || today;
  const from = per.start, to = per.complete ? per.end : asOfDay;
  const completed = C.completedDays({ complete: per.complete, days: per.days, elapsed: per.elapsed });
  const stripeOk = !!(report.stripe && report.stripe.ok);
  const ga = input.ga || null;
  const gaOk = !!(ga && ga.ok);
  const subs = stripeOk ? (input.subs || []) : [];
  const rowById = (id) => (report.rows || []).find((r) => r.id === id) || {};
  const machines = (input.machines || []).filter((m) => m.status !== "archived").length || cfg.machinesFallback || 8;
  const asOfMs = Date.parse(per.asOf || new Date(nowMs).toISOString());
  const snap = (ms) => C.stripeSnapshot(subs, ms, cfg);
  const kr = {}, rows = {};

  // Sources and banners (R20)
  const metaState = input.meta == null ? "nodata" : input.meta.ok ? "live" : "nodata";
  const sources = { stripe: stripeOk ? "live" : "nodata", portal: portalOk ? "live" : "nodata", ga4: gaOk ? "live" : "nodata", meta: metaState };
  const banners = [];
  if (!stripeOk) banners.push(fill("S-PART", { source: "Stripe" }));
  if (!portalOk) banners.push(fill("S-PART", { source: "the portal" }));
  if (!gaOk) banners.push(fill("S-PART", { source: "Google Analytics" }));
  if (input.meta && input.meta.configured && !input.meta.ok) banners.push(fill("S-PART", { source: "Meta" }));

  // ── O1 Fill the chambers
  const pr = M.payingRentals, nps = M.newPaidStarts;
  const winFrom = nps.windowStart;
  const end = stripeOk ? snap(asOfMs) : null;
  const winOpen = stripeOk ? snap(C.mtMidnightMs(winFrom)) : null;
  const daysLeft = P.daysBetween(today, pr.deadline);
  if (stripeOk) {
    const free = machines - end.count;
    const r = deadlineStatus({ actual: end.count, target: pr.target, startVal: winOpen.count, startDay: winFrom, deadlineDay: pr.deadline, today, maxPerWeek: cfg.maxNewPaidStartsPerWeek || 1, free });
    kr.KR1 = cell(end.count, String(end.count), r.status, { expected: r.expected, target: pr.target,
      sub: fill("S-KR1-SUB", { target: pr.target, deadline: monDay(pr.deadline), n: machines }),
      gap: end.count >= pr.target ? S("S-GAP-DONE") : fill("S-GAP-NEED", { n: pr.target - end.count, d: Math.max(0, daysLeft) }),
      exp: fill("S-EXP-TICK", { x: r.expected.toFixed(1) }) });
    const startsRow = rowById("new_paid_starts_window");
    const starts = startsRow.value;
    const r2 = deadlineStatus({ actual: starts, target: nps.target, startVal: 0, startDay: winFrom, deadlineDay: nps.deadline, today, maxPerWeek: cfg.maxNewPaidStartsPerWeek || 1 });
    kr.KR2 = cell(starts, String(starts), r2.status, { expected: r2.expected, target: nps.target, sub: fill("S-KR2-SUB", { target: nps.target, deadline: monDay(nps.deadline) }) });
  } else {
    kr.KR1 = nodata({ sub: null, gap: null });
    kr.KR2 = nodata();
  }

  // I1 empty chamber-days (completed days of the period)
  if (stripeOk) {
    let empty = 0;
    for (let i = 0; i < completed; i++) {
      const d = addDays(from, i);
      empty += Math.max(0, machines - snap(C.mtMidnightMs(addDays(d, 1)) - 1000).count);
    }
    const allowed = (X.emptyDaysPerWeek || 14) * completed / 7;
    rows.I1 = cell(empty, String(empty), empty > allowed + 1e-9 ? "risk" : "ok", { allowed });
  } else rows.I1 = nodata();

  // I2 freed chambers offered to the waitlist within a day (last 30 days)
  if (portalOk) {
    const since = nowMs - 30 * 86400e3;
    const freed = (input.rentals || []).map((r) => {
      const at = r.cancelledAt ? Date.parse(r.cancelledAt) : (r.status === "completed" && r.endDate ? C.mtMidnightMs(addDays(r.endDate, 1)) : null);
      return at && at >= since && at <= nowMs ? { at, chamber: r.chamberId || r.machineId || null } : null;
    }).filter(Boolean);
    const wl = input.waitlist || [];
    const waiting = (at) => wl.some((w) => w.createdAt && Date.parse(w.createdAt) <= at && !["converted", "expired", "removed", "archived"].includes(w.status));
    const relevant = freed.filter((f) => waiting(f.at));
    const offered = relevant.filter((f) => wl.some((w) => w.notifiedAt && (!f.chamber || !w.notifiedChamberId || w.notifiedChamberId === f.chamber)
      && Date.parse(w.notifiedAt) >= f.at && Date.parse(w.notifiedAt) - f.at <= (X.waitlistOfferHours || 24) * 3600e3)).length;
    rows.I2 = relevant.length ? cell(offered, `${offered} of ${relevant.length}`, offered === relevant.length ? "ok" : "risk")
      : cell(0, S("S-I2-E") || "—", null, { empty: S("S-I2-E") });
  } else rows.I2 = nodata();

  // I3 past renters invited back (R29). Not tracked until a win-back step is logged.
  const customers = input.customers || [];
  const sentOf = (c) => c.winBack.sentAt || c.winBack.invitedAt; // capabilities.md data table: winBack.sentAt
  const wb = customers.filter((c) => c && c.winBack && (sentOf(c) || c.winBack.repliedAt));
  if (!portalOk) rows.I3 = nodata();
  else if (!wb.length) rows.I3 = nt({ target: S("S-I3-TS") });
  else {
    const invited = wb.filter(sentOf).length;
    const replied = wb.filter((c) => c.winBack.repliedAt).length;
    const again = wb.filter((c) => G.rentedAgainAt(c, { rentals: input.rentals || [], subs })).length;
    const target = X.winBackTarget || 6;
    const status = invited >= target ? "ok" : today > (X.winBackBy || "2026-12-14") ? "off" : today >= (X.winBackMidBy || "2026-12-09") && invited < (X.winBackMidCount || 3) ? "risk" : "ok";
    rows.I3 = cell(invited, fill("S-P2-WB-STEPS", { a: invited, b: replied, c: again }), status);
  }

  // I4 waiting for a first reply; I5 follow-ups due (same number as the Leads badge)
  if (portalOk) {
    const w = waitingForReply(input, nowMs, X.replyBusinessHours);
    rows.I4 = cell(w, String(w), w > 0 ? "risk" : "ok");
    const leads = (input.contacts || []).map(L.normalizeLead).filter(Boolean);
    const due = L.dueCount(leads, today);
    rows.I5 = cell(due, String(due), due > 0 ? "risk" : "ok");
  } else { rows.I4 = nodata(); rows.I5 = nodata(); }

  // I6 finished booking requests, last 30 days (pace of the 2-by-Dec-24 goal)
  if (portalOk) {
    const recs = C.leadRecords(input).filter((r) => r.kind === "booking");
    const d30 = addDays(asOfDay, -29);
    const n30 = recs.filter((r) => dayOf(r.at) >= d30 && dayOf(r.at) <= asOfDay).length;
    const sinceWin = recs.filter((r) => dayOf(r.at) >= winFrom && dayOf(r.at) <= asOfDay).length;
    const st = deadlineStatus({ actual: sinceWin, target: nps.target, startVal: 0, startDay: winFrom, deadlineDay: nps.deadline, today, maxPerWeek: cfg.maxNewPaidStartsPerWeek || 1 }).status;
    rows.I6 = cell(n30, String(n30), st);
  } else rows.I6 = nodata();

  // I7 leads who rent within 30 days
  const l2r = rowById("lead_to_rental");
  if (!stripeOk || !portalOk) rows.I7 = nodata();
  else {
    const m = /^(\d+) of (\d+)/.exec(l2r.display || "");
    const num = m ? Number(m[1]) : 0, den = m ? Number(m[2]) : 0;
    rows.I7 = cell(den ? num / den : null, `${num} of ${den}`, shareStatus({ num, den, target: X.leadToRentalTarget || 0.25, low: 0, minN: cfg.tooThinMinN || 8 }));
  }

  // ── O2 Keep our January renters
  const subById = new Map(subs.map((s) => [s.id, s]));
  const linked = (input.rentals || []).filter((r) => r.stripeSubscriptionId && subById.has(r.stripeSubscriptionId) && ["active", "scheduled"].includes(r.status)
    && C.payingAt(subById.get(r.stripeSubscriptionId), asOfMs, cfg));
  const anyCheckIn = (input.rentals || []).some((r) => Array.isArray(r.checkIns) && r.checkIns.length);
  const anyAnswer = (input.rentals || []).some((r) => r.renewal && r.renewal.answer);
  const checkBy = (r) => addDays(r.endDate, -(X.checkInDaysBefore || 30));
  const onTime = (r) => (r.checkIns || []).some((c) => c && c.at && dayOf(c.at) <= checkBy(r));
  const jan = M.januaryTermEnds;
  const janEnds = linked.filter((r) => r.endDate >= jan.from && r.endDate <= jan.to);
  if (stripeOk) {
    const janMrr = money(janEnds.reduce((t, r) => t + C.monthlyRate(subById.get(r.stripeSubscriptionId)), 0));
    const first = janEnds.map((r) => r.endDate).sort()[0] || null;
    let status = "nt", note = S("S-KR3-N");
    const done = janEnds.filter(onTime).length;
    const dueSoFar = janEnds.filter((r) => checkBy(r) < today).length;
    if (anyCheckIn || anyAnswer) {
      note = null;
      const missed = janEnds.some((r) => checkBy(r) < today && !onTime(r));
      const notRenewing = janEnds.some((r) => r.renewal && r.renewal.answer === "not_renewing");
      const soon = janEnds.some((r) => !onTime(r) && checkBy(r) >= today && checkBy(r) <= addDays(today, 7));
      status = missed || notRenewing ? "off" : soon ? "risk" : "ok";
    }
    kr.KR3 = cell(janMrr, usd(janMrr), status, { count: janEnds.length, note, target: janEnds.length, done, expected: dueSoFar,
      sub: fill("S-KR3-SUB", { n: janEnds.length }),
      gap: status === "nt" ? S("S-CHK-NT") : first ? fill("S-FIRST-END", { date: monDay(first) }) : null });
  } else kr.KR3 = nodata();

  // KR4 monthly income: hold or grow
  if (stripeOk) {
    const mrrRow = rowById("mrr");
    const now = mrrRow.value, start = mrrRow.target;
    const avg = end.count ? end.mrr / end.count : 0;
    const diff = money(now - start);
    kr.KR4 = cell(now, usd(now), mrrStatus({ now, start, avgRate: avg }), { start, sub: fill("S-KR4-SUB", { amount: usd(start), start: monDay(from) }),
      gap: diff < 0 ? fill("S-GAP-DOWN", { amount: usd(-diff), start: monDay(from) }) : fill("S-GAP-UP", { amount: usd(diff), start: monDay(from) }),
      targetShort: fill("S-KR4-TS", { amount: usd(start) }) });
  } else kr.KR4 = nodata({ targetShort: S("S-KR4-TS").replace(" {amount}", "") });

  // I8 check-ins on time; I9 renewal answers (R28). Not tracked until one is logged.
  const in60 = linked.filter((r) => r.endDate > asOfDay && r.endDate <= addDays(asOfDay, 60));
  if (!stripeOk) { rows.I8 = nodata(); rows.I9 = nodata(); }
  else {
    // R28 has shipped: I8 always counts due check-ins, even when none are logged yet (T18a, Dec 2 7:20 PM).
    const due = in60.filter((r) => checkBy(r) <= addDays(today, 7));
    const okN = due.filter(onTime).length;
    const missed = due.some((r) => checkBy(r) < today && !onTime(r));
    const soon = due.some((r) => !onTime(r) && checkBy(r) >= today);
    rows.I8 = cell(okN, `${okN} of ${due.length}`, missed ? "off" : soon ? "risk" : "ok", { target: S("S-I8-ON"), targetShort: S("S-I8-TS") });
    if (!anyAnswer) rows.I9 = nt({ target: S("S-I9-TS") });
    else {
      const answered = in60.filter((r) => r.renewal && r.renewal.answer && r.renewal.answer !== "no_answer");
      const late = in60.some((r) => (!r.renewal || !r.renewal.answer || r.renewal.answer === "no_answer") && addDays(r.endDate, -(X.renewalAnswerDays || 21)) <= today);
      const notRen = in60.some((r) => r.renewal && r.renewal.answer === "not_renewing");
      rows.I9 = cell(answered.length, `${answered.length} of ${in60.length}`, notRen || late ? "risk" : "ok");
    }
  }

  // I10 signs of leaving; I13 cash collected (new invoice read); I11 income ending next 60 days; I12 change
  const monthStart = today.slice(0, 8) + "01";
  const inv = stripeOk ? invoiceSummary(invoices, monthStart, today, nowMs) : null;
  if (stripeOk) {
    const paying = subs.filter((s) => C.payingAt(s, asOfMs, cfg));
    const flagged = new Set(paying.filter((s) => s.cancel_at || s.cancel_at_period_end || ["past_due", "unpaid"].includes(s.status)).map((s) => s.id));
    if (inv) for (const id of inv.failedSubs) flagged.add(id);
    // R28: no answer 14 days after the latest check-in is a sign of leaving (S-I10-D). Until check-ins exist, S-I10-N says so.
    for (const r of linked) {
      const last = (r.checkIns || []).map((c) => c && c.at && dayOf(c.at)).filter(Boolean).sort().pop();
      const answered = r.renewal && r.renewal.answer && r.renewal.answer !== "no_answer";
      if (last && !answered && addDays(last, 14) <= today) flagged.add(r.stripeSubscriptionId);
    }
    const i10Note = !inv ? S("S-I13-ERR") : !anyCheckIn ? S("S-I10-N") : null;
    rows.I10 = cell(flagged.size, String(flagged.size), flagged.size > 0 ? "risk" : "ok", i10Note ? { note: i10Note } : {});
    rows.I13 = inv ? cell(inv.paid, `${usd(inv.paid)} · ${inv.failed} failed`, inv.failed > 0 ? "risk" : "ok", { failed: inv.failed }) : nodata();
    const ending = in60.filter((r) => !(r.renewal && r.renewal.answer === "renewing"));
    const endingMrr = money(ending.reduce((t, r) => t + C.monthlyRate(subById.get(r.stripeSubscriptionId)), 0));
    const share = end.mrr ? endingMrr / end.mrr : 0;
    rows.I11 = cell(endingMrr, usd(endingMrr), share > (X.incomeEndingShareMax || 0.25) ? "risk" : "ok", anyCheckIn || anyAnswer ? { share } : { share, note: S("S-I11-N") });
    const net = rowById("net_mrr_change").value;
    rows.I12 = cell(net, (net < 0 ? "−" : "+") + usd(Math.abs(net)).replace("−", ""), net < 0 ? "risk" : "ok");
  } else { rows.I10 = nodata(); rows.I11 = nodata(); rows.I12 = nodata(); rows.I13 = nodata(); }

  // ── O3 More real leads
  const realLeads = portalOk ? C.weeklyRealLeadCount(input, { from, to }) : null;
  const g = portalOk ? leadsByChannel(input, { from, to }) : null;
  const weekTarget = (M.realLeads.targetPerWeek || 3) * (per.days / 7);
  if (portalOk) {
    const r = weeklyLeadsStatus({ actual: realLeads, targetPerWeek: M.realLeads.targetPerWeek || 3, daysCompleted: completed, maxPerDay: X.leadsPerDayMax || 1, periodDays: per.days });
    kr.KR5 = cell(realLeads, String(realLeads), r.status, { expected: r.expected, target: weekTarget, label: S("S-KR5-L"),
      sub: fill("S-KR5-SUB", { n: Math.round(weekTarget * 10) / 10 }), cover: S("S-COVER"), coverShort: S("S-COVER-SHORT"),
      breakdown: channelBreakdown(g), empty: realLeads === 0 ? S("S-EMPTY-LEADS") : null,
      gap: realLeads === 0 && completed === 0 ? S("S-EMPTY-LEADS") : fill("S-GAP-EXP", { x: r.expected.toFixed(1) }) });
  } else kr.KR5 = nodata({ label: S("S-KR5-L"), cover: S("S-COVER"), coverShort: S("S-COVER-SHORT"), breakdown: "" });

  // KR6 known source (same rule as lead_source_coverage)
  const cov = rowById("lead_source_coverage");
  if (portalOk) {
    const m = /^(\d+) of (\d+)/.exec(cov.display || "");
    const num = m ? Number(m[1]) : 0, den = m ? Number(m[2]) : 0;
    const target = M.leadSourceCoverage.proposedTarget || 0.75;
    kr.KR6 = cell(den ? num / den : null, `${num} of ${den}`, shareStatus({ num, den, target, low: 0.5, minN: cfg.tooThinMinN || 8 }), { goal: S("S-KR6-G") });
    // I19 leads with no known source; I20 hand-added leads with the channel set
    rows.I19 = cell(den - num, String(den - num), den - num > 0 ? "risk" : "ok");
    const manual = Object.values(g.added).reduce((t, n) => t + n, 0);
    const otherN = g.added.other || 0;
    rows.I20 = cell(manual - otherN, `${manual - otherN} of ${manual}`, otherN > 0 ? "risk" : "ok");
    // I14 leads by channel: at least 1 hand-added a week, At risk at 0 from Friday
    const wd = weekdayOf(today);
    rows.I14 = cell(manual, String(manual), manual >= 1 ? "ok" : (wd === 5 || wd === 6 || wd === 0) ? "risk" : "ok", { breakdown: channelBreakdown(g), groups: g.groups, added: g.added, otherNote: g.otherNote });
  } else { kr.KR6 = nodata({ goal: S("S-KR6-G") }); rows.I19 = nodata(); rows.I20 = nodata(); rows.I14 = nodata(); }

  // I15 /book views, I16 form starts, I18 forms finished (GA4) vs 75% of the last 4 weeks
  const drop = X.gaDropShare || 0.75;
  const elapsedDays = Math.max(1, per.elapsed || 1);
  const vsBaseline = (value, base4w) => {
    if (base4w == null || !(base4w > 0)) return "few";
    const expected = (base4w / 4) * (elapsedDays / 7) * (per.days / 7);
    return value >= drop * expected - 1e-9 ? "ok" : "risk";
  };
  const gb = gaBaseline && gaBaseline.ok ? gaBaseline : null;
  if (gaOk) {
    rows.I15 = cell(ga.bookPageViews, String(ga.bookPageViews), vsBaseline(ga.bookPageViews, gb && gb.bookPageViews));
    rows.I16 = cell(ga.formStarts, String(ga.formStarts), vsBaseline(ga.formStarts, gb && gb.formStarts));
    const finished = rowById("completed_submits").value || 0;
    const share = ga.formStarts ? finished / ga.formStarts : null;
    const baseShare = gb && gb.formStarts ? (gb.completed || 0) / gb.formStarts : null;
    rows.I18 = cell(finished, ga.formStarts ? `${finished} of ${ga.formStarts}` : String(finished),
      share == null || baseShare == null || !(baseShare > 0) ? "few" : share >= drop * baseShare - 1e-9 ? "ok" : "risk");
  } else { rows.I15 = nodata(); rows.I16 = nodata(); rows.I18 = nodata(); }

  // I17 homepage call and text taps (H-29): No data yet until the GA4 fields are confirmed (contactClickFields)
  const ccOk = !!(cfg.contactClickFields && cfg.contactClickFields.confirmed === true);
  if (gaOk && ccOk && ga.contactClicks) {
    const home = ga.contactClicks.home || {};
    const n = Object.values(home).reduce((t, v) => t + v, 0);
    const parts = Object.entries(home).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`);
    const wd = weekdayOf(today);
    const fridayEvening = wd === 6 || wd === 0 || (wd === 5 && Number(HOUR.formatToParts(new Date(nowMs)).find((p) => p.type === "hour").value) >= 18);
    rows.I17 = cell(n, [String(n)].concat(parts).join(" · "), n >= 1 ? "ok" : fridayEvening ? "risk" : "ok", { byPage: ga.contactClicks.byPage || {}, target: S("S-I17-TS") });
  } else rows.I17 = nodata({ target: S("S-I17-TS"), note: S("S-I17-N") });

  // Ad costs (R9–R11)
  const spend = spendStates({ ga, meta: input.meta, cfg, today, from, to });
  spend.googleFresh = gaOk && ga.adsCostTo ? fill("S-G-FRESH", { date: monDay(ga.adsCostTo) }) : null;
  spend.metaRead = input.meta && input.meta.ok && input.meta.readMs ? fill("S-META-READ", { time: timeMt(input.meta.readMs) }) : null;
  const cpl = costPerLead({ spend, realLeads });

  // Goals (R1–R3)
  const goalStatuses = OBJECTIVES.map((o) => goalStatus(o.krs.map((k) => kr[k.id].status)));
  const titles = { O1: S("S-O1"), O2: S("S-O2"), O3: S("S-O3") };
  const goals = OBJECTIVES.map((o, i) => {
    const head = OVERVIEW[o.id][0];
    const h = kr[head];
    let bar = null;
    if (h.status !== "nodata") {
      const tgt = head === "KR3" ? (h.target || 0) : h.target;
      const cur = head === "KR3" ? (h.done || 0) : h.value;
      const exp = head === "KR3" ? (h.status === "nt" ? null : h.expected) : h.expected;
      bar = { pct: h.status === "nt" || !tgt ? 0 : Math.min(100, Math.round((100 * cur) / tgt)),
        tick: exp == null || !tgt ? null : Math.min(100, Math.round((1000 * exp) / tgt) / 10),
        label: h.status === "nt" ? S("S-CHK-NT") : `${cur} of ${tgt}` + (exp == null ? "" : `, ${fill("S-EXP-TICK", { x: exp.toFixed(1) }).toLowerCase()}`) };
    }
    return { id: o.id, num: i + 1, key: o.key, title: titles[o.id], status: goalStatuses[i], head,
      big: { value: h.value, text: h.status === "nodata" ? NODATA() : h.text }, sub: h.sub || null, bar,
      gap: h.status === "nodata" ? null : h.gap || null, exp: head === "KR1" && h.status !== "nodata" && h.value < h.target ? h.exp : null,
      cover: o.id === "O3" ? S("S-COVER-SHORT") : null, rows: OVERVIEW[o.id][1] };
  });

  // Drill extras (R19, R25, S2)
  // R25: each publishedRates row stores a pricing key (e.g. months.3 or business). The price is
  // looked up by that key on the /api/pricing payload. Never match on position, name or term.
  // A missing key or a value that is not a positive price is skipped, never $0.
  function priceAt(pricing, key) {
    if (!pricing || key == null || String(key).trim() === "") return null;
    let cur = pricing;
    for (const part of String(key).split(".")) {
      if (cur == null || typeof cur !== "object") return null;
      cur = Object.prototype.hasOwnProperty.call(cur, part) ? cur[part] : cur[Number(part)];
    }
    return cur;
  }
  function rateRows(pricing) {
    const specs = X.publishedRates || [];
    if (!pricing || !Array.isArray(specs) || !specs.length) return null;
    const out = [];
    for (const r of specs) {
      const name = r["plan name"] || r.planName || r.name;
      const term = r.term;
      const n = Number(priceAt(pricing, r.key));
      if (!name || !term || !Number.isFinite(n) || n <= 0) continue;
      const price = usd(n);
      out.push({ label: name, text: `${price} ${term}`, row: fill("S-RATE-ROW", { "plan name": name, price, term }) });
    }
    return out.length ? out : null;
  }
  const rates = rateRows(pricing);
  const keptRow = rowById("renewals_kept");
  const drills = {
    keep: { rates: rates && rates.length ? rates : S("S-RATES-ERR"), kept: stripeOk ? (keptRow.display || "").replace(" due", "") : NODATA(),
      keptStatus: stripeOk ? (keptRow.status === "too_thin" ? "few" : null) : "nodata", arpu: stripeOk && end.count ? usd(Math.round(end.mrr / end.count)) : NODATA() },
    leads: { channels: g ? [[S("S-CH-FORM"), g.groups.website], [S("S-CH-BOOK"), g.groups.booking], [S("S-CH-WAIT"), g.groups.waitlist]]
      .concat(Object.entries(g.added).map(([k, n]) => [`${S("S-ADDED")}: ${S(ADDED_LABEL[k])}`, n])) : null,
      otherNote: g ? g.otherNote : null, cover: S("S-COVER"),
      more: gaOk ? [[S("S-SCROLL"), ga.scroll && ga.scrollEvents ? `${Math.round(100 * ((ga.scroll[75] || 0) / Math.max(1, ga.scrollEvents)))}%` : NODATA()],
        [S("S-PZ"), ga.has && ga.has.variant ? String(ga.exposures || 0) : NODATA()]] : [[S("S-SCROLL"), NODATA()], [S("S-PZ"), NODATA()]] },
  };

  const label = per.name === "week" ? fill("S-WEEKOF", { start: monDay(per.start), end: monDay(per.end) }) : `${monDay(per.start)} – ${monDay(per.end)}`;
  const readMs = (input.fetchedAt && input.fetchedAt.portalMs) || nowMs;
  return {
    period: { name: per.name, start: per.start, end: per.end, label },
    updated: fill("S-UPDATED", { time: timeMt(readMs) }),
    gaLag: S("S-GA-LAG"),
    sources, banners,
    emptyBanner: portalOk && completed === 0 && realLeads === 0 && !per.complete ? S("S-EMPTY-WEEK") : null,
    summary: summaryLine(goalStatuses),
    goals, kr, rows, spend, cpl, drills,
    tabs: TABS, gaRows: [...GA_ROWS], objectives: OBJECTIVES, icons: ICON, statusWords: Object.fromEntries(Object.entries(STATUS_WORD).map(([k, id]) => [k, S(id)])),
  };
}

module.exports = {
  STRINGS, deadlineStatus, weeklyLeadsStatus, mrrStatus, shareStatus, goalStatus, summaryLine, spendStates, costPerLead,
  leadsByChannel, businessMinutes, waitingForReply, invoiceSummary, buildExecutive, usd, OBJECTIVES, OVERVIEW, TABS,
};
