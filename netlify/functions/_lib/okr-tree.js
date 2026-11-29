// OKR tree view: signed labels, statuses and a connected tree from the constellation report.
// Read-only. Aggregates only. Live values; never print "sample".
"use strict";

const C = require("./constellation");
const L = require("./leads");
const { isStoredInternalLead } = require("./internal-lead");

const STRINGS = {
  skip: "Skip to the numbers",
  treeHeading: "The numbers, connected",
  periodAria: "Time period",
  periods: { day: "Day", week: "Week", month: "Month", quarter: "Quarter", year: "Year" },
  titles: {
    paying: "Chambers rented and paying",
    mrr: "Monthly rental income",
    leads: "New leads this week",
    newPaid: "New paying rentals",
    renewals: "Renters who stayed on",
    util: "Paying share of our chambers",
    risk: "Income at risk, next 60 days",
    bookings: "Finished booking requests",
    waitlist: "Waitlist signups",
    inquiries: "Genuine inquiries",
    coverage: "How many new leads have a known source",
    leadToRental: "Share who become renters in 30 days",
    reply: "Time to reply to a new lead",
    touch: "Check-in before a term ends",
    completion: "Share of form starts that finish",
    step1: "First booking step saved",
    formStarts: "People who began the booking form",
    bookVisits: "Visits to the booking page",
    personalization: "Homepage personalization effect",
    scroll: "How far people scroll, by phone or computer",
    contactClick: "Clicks on the call or text number",
    cpl: "Cost per new lead",
    tests: "How our tests are doing",
    paidSubs: "Paid subscriptions currently active",
    rates: "Rates on those subscriptions",
    newSub: "New paid subscription that became active",
    termEnds: "Rental terms ending",
    evBooking: "Finished booking request",
    evWaitlist: "Joined the waitlist",
    evContact: "Contact form or email sent",
    evFormStart: "Booking form started",
    evStep1: "First booking step saved, or form left unfinished",
    evBookPage: "Visit to the booking page",
    evPz: "Personalized homepage shown",
    evScroll: "How far the page was scrolled, by phone or computer",
    evClick: "Call or text number clicked",
  },
  meaning: {
    paying: "Chambers currently at a customer's home or business with an active paid subscription.",
    newPaid: "New paid subscriptions that started in this period.",
    renewals: "People whose term ended or monthly bill came due and who kept renting, out of those due.",
    util: "Paying rentals divided by the 8 chambers we own. A free rental or a chamber waiting to be picked up counts as unused.",
    mrr: "The monthly total of all active paid subscription rates.",
    risk: "Monthly rental income from rentals whose term ends in the next 60 days.",
    leads: "People who finished a booking, joined the waitlist, or sent a genuine inquiry this week, counted once per person.",
    waitlist: "People who signed up to wait for a chamber or for delivery to their area.",
    inquiries: "People who reached out on the contact form or hello@ with a genuine question, not a test or internal message.",
    cpl: "What we spent on ads for each new lead from paid sources.",
    tests: "A snapshot of current ad tests, site tests, and site views for the week.",
    leadToRental: "The share of new leads who start a paying rental within 30 days.",
    reply: "How quickly we send a first reply after a new lead comes in. The aim is a draft within one business hour.",
    touch: "Whether we sent a check-in at least 30 days before a renter's term end.",
    completion: "How many people who begin the booking form go on to submit a finished request.",
    step1: "People who saved the first step of the booking form but did not finish. This is not a new lead.",
    formStarts: "The first click or focus in the booking form. This is interest only, not a new lead.",
    personalization: "Whether the personalized homepage gets more people to start the booking form than the default page.",
    scroll: "The share of homepage and booking-page visits that reach 25, 50, 75, or 90 percent of the page, split by phone and computer.",
    contactClick: "Clicks on a call or text link. A click is not a new lead.",
    coverage: "The share of new leads with a recorded first source, such as an ad or a form.",
    paidSubs: "The count of paid subscriptions currently marked active in Stripe.",
    rates: "The monthly rates on those paid subscriptions, which add up to monthly rental income.",
    termEnds: "Rental terms ending in the portal. These feed the income-at-risk figure.",
    evBooking: "A finished booking request, as recorded on the site and in the portal.",
    evWaitlist: "Someone signed up for the waitlist.",
    evContact: "Someone sent a contact-form or hello@ message.",
    evStep1: "Someone saved the first step or left the booking form without finishing. This is not a new lead.",
    evPz: "A visit where the personalized homepage was shown.",
  },
  eyebrow: { goal: "Goal", guard: "Keep from dropping", kpi: "Supporting number", detail: "Detail" },
  levels: { supporting: "Supporting numbers", events: "Site activity we track" },
  status: {
    on_track: { word: "On track", icon: "✓", className: "status-ok" },
    behind: { word: "Behind", icon: "↓", className: "status-behind" },
    holding: { word: "Holding", icon: "○", className: "status-holding" },
    not_tracked: { word: "Not tracked yet", icon: "·", className: "status-missing" },
    too_few: { word: "Too few to judge", icon: "–", className: "status-few" },
  },
  noTargetYet: "No target yet",
  empty: "No numbers for this period yet.",
  emptyHint: "Try another period.",
  loading: "Loading these numbers…",
  error: "These numbers couldn't load.",
  tryAgain: "Try again",
  noDataYet: "No data yet",
  footnoteFew: "If fewer than 8 leads, a card says “Too few to judge” instead of on track or behind.",
  footnoteTag: "We started tagging new-lead sources on Nov 24, 2026, 2:33 PM MT.",
  footnoteBook: "We don't yet have a sourced weekly count of booking-page visits or of people who began the booking form.",
  footnoteTotals: "Chambers rented and paying, and monthly rental income, are the current totals. Counts of new activity use this Monday–Sunday week.",
  A1: "Open in Leads",
  A2: "Open in Rentals",
  A3: "Open in Chambers",
  A4: "Open in Pricing & Payments",
  A5: "Open in Waitlist",
  A6: "Open in Rental requests",
  A7: "Open in Analytics & Data",
  A8: "Open in Leads by Campaign",
  A9: "Stripe didn't load. Other cards are up to date.",
  A10: "The portal didn't load. Other cards are up to date.",
  A11: "Site traffic didn't load. Other cards are up to date.",
  alsoRenewals: "Also includes renters who stayed on",
  moreNotTracked: "1 more not tracked yet",
  reasons: {
    reply: "Needs portal reply timestamps.",
    touch: "Needs a logged touch date in the portal.",
    bookVisits: "No sourced weekly count. Site views are not the same as visits to the booking page; see costs and how tests are doing.",
    personalization: "Ships in the Dec 1 batch. We'll review this on Jan 4, 2027, and only if at least 100 people saw the default homepage.",
    scroll: "No sourced count yet.",
    contactClick: "Ships in the Dec 1 batch. A click is not a new lead.",
    coverage: "Source tagging began Nov 24. No coverage figure yet. A 75% target by Dec 15 is proposed, not committed.",
  },
  followsPaying: "Follows chambers rented and paying",
  holdOrGrow: "Hold or grow",
  targetsOnHold: "Targets are on hold.",
  numericTargetsOnHold: "Numeric targets are on hold.",
  h1InUse: "The Facebook lead-count fix is in use.",
  feeds: {
    paying: "Feeds chambers rented and paying",
    mrr: "Feeds monthly rental income",
    leads: "Feeds new leads",
    newPaid: "Feeds new paying rentals",
    renewals: "Feeds renters who stayed on",
    bookings: "Feeds finished booking requests",
    step1: "Feeds first booking step saved",
    form: "Feeds people who began the booking form",
    renters: "Feeds share who become renters",
    both: "Feeds chambers rented and paying, and monthly rental income",
  },
  helps: {
    form: "Helps explain people who began the booking form",
    inquiries: "Helps explain genuine inquiries",
  },
  crumbs: { okrs: "OKRs", health: "Costs and how tests are doing" },
  termAlt: { mrr: "MRR", cpl: "CPL · CAC" },
  eventNames: {
    paidSubs: "Stripe active subscriptions",
    rates: "Stripe subscription rates",
    newSub: "Stripe new subscription, active",
    termEnds: "Portal term ends",
    evBooking: "booking_request_submit, generate_lead, booking_thank_you",
    evWaitlist: "waitlist_join",
    evContact: "contact_submit",
    evFormStart: "booking_form_start",
    evStep1: "booking_step1_save, booking_lead_submit, booking_form_abandon",
    evBookPage: "page_view on /book",
    evPz: "personalization_exposure",
    evScroll: "scroll_depth, device",
    evClick: "contact_click",
  },
  sourceStripe: "Source: Stripe.",
  sourcePortal: "Source: portal.",
  sourcePortalGa: "Source: portal / GA4.",
  sourceGa: "Source: GA4.",
  sourceMetrics: "Source: metrics.md",
  sourceGlossary: "Source: glossary.md",
};

const OPEN = {
  leads: { id: "A1", label: STRINGS.A1, tab: "contacts" },
  rentals: { id: "A2", label: STRINGS.A2, tab: "rentals" },
  chambers: { id: "A3", label: STRINGS.A3, tab: "chambers" },
  pricing: { id: "A4", label: STRINGS.A4, tab: "pricing" },
  waitlist: { id: "A5", label: STRINGS.A5, tab: "waitlist" },
  bookings: { id: "A6", label: STRINGS.A6, tab: "bookings" },
  analytics: { id: "A7", label: STRINGS.A7, tab: "analytics-data" },
  campaigns: { id: "A8", label: STRINGS.A8, tab: "analytics-leads" },
};

function money(n) {
  const x = Math.round(Number(n) * 100) / 100;
  return Number.isFinite(x) ? x : null;
}
function usd(n) {
  if (n == null || !Number.isFinite(Number(n))) return null;
  const x = money(n);
  const cents = Math.round(x * 100) % 100 !== 0;
  return "$" + x.toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
}
function fmtMonDay(day) {
  if (!day) return "";
  const [y, m, d] = String(day).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 18)).toLocaleDateString("en-US", { timeZone: "America/Denver", month: "short", day: "numeric" });
}
function fmtMonDayYear(day) {
  if (!day) return "";
  const [y, m, d] = String(day).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 18)).toLocaleDateString("en-US", { timeZone: "America/Denver", month: "short", day: "numeric", year: "numeric" });
}
function fmtWeekday(day) {
  const [y, m, d] = String(day).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 18));
  const wd = dt.toLocaleDateString("en-US", { timeZone: "America/Denver", weekday: "short" });
  return wd + " " + fmtMonDayYear(day);
}
function fmtRange(start, end) {
  const a = fmtMonDay(start);
  const bDay = String(end).slice(8);
  const sameMonth = String(start).slice(0, 7) === String(end).slice(0, 7);
  const b = sameMonth ? String(Number(bDay)) : fmtMonDay(end);
  const year = String(end).slice(0, 4);
  return `${a}–${b}, ${year}`;
}
function periodLabel(name) {
  return STRINGS.periods[name] || "Week";
}
function rangeLine(period) {
  const name = periodLabel(period.name);
  const range = period.start === period.end ? fmtMonDayYear(period.start) : fmtRange(period.start, period.end);
  const asOf = fmtWeekday(period.asOfDay || period.today);
  return `${name} · ${range} · As of ${asOf}.`;
}
function thisPeriod(name) {
  return name === "week" ? "this week" : name === "day" ? "today" : "this period";
}

function isUnconfigured(src) {
  if (src == null) return true;
  if (src.configured === false) return true;
  const reason = String(src.reason || "").toLowerCase();
  return !src.ok && /isn['’]t connected|not (connected|configured|set up)|missing/.test(reason);
}
function treeSpend(ga, meta) {
  const google = (() => {
    if (ga == null || isUnconfigured(ga)) return { state: "not_configured", amount: null };
    if (!ga.ok) return { state: "error", amount: null };
    if (ga.adsCost == null) return { state: "unknown", amount: null };
    if (typeof ga.adsCost === "number" && Number.isFinite(ga.adsCost)) return { state: "live", amount: money(ga.adsCost) };
    if (typeof ga.adsCost === "object") {
      const n = Object.values(ga.adsCost).reduce((t, x) => t + (Number(x) || 0), 0);
      return { state: "live", amount: money(n) };
    }
    return { state: "unknown", amount: null };
  })();
  const fb = (() => {
    if (meta == null || isUnconfigured(meta)) return { state: "not_configured", amount: null };
    if (!meta.ok) return { state: "error", amount: null };
    if (typeof meta.total === "number" && Number.isFinite(meta.total)) return { state: "live", amount: money(meta.total) };
    if (meta.byCampaign && typeof meta.byCampaign === "object") {
      const n = Object.values(meta.byCampaign).reduce((t, x) => t + (Number(x) || 0), 0);
      return { state: "live", amount: money(n) };
    }
    if (meta.ok) return { state: "live", amount: 0 };
    return { state: "unknown", amount: null };
  })();
  const inPlay = [google, fb].filter((p) => p.state !== "not_configured" && p.state !== "not_attempted");
  const complete = inPlay.length > 0 && inPlay.every((p) => p.state === "live");
  const total = complete ? money(inPlay.reduce((t, p) => t + (p.amount || 0), 0)) : null;
  return { google, meta: fb, total, complete };
}

function node(p) {
  return {
    eyebrow: "", termAlt: null, value: null, valueMissing: false, missingLabel: STRINGS.noDataYet,
    target: null, note: null, status: null, more: null, drill: null, openIn: [],
    meaning: null, feeds: null, source: null, eventName: null, ...p,
  };
}
function st(key) { return key ? { ...STRINGS.status[key] } : null; }

function firstTouchLeads(input) {
  const recs = C.leadRecords(input).slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const byKey = new Map();
  for (const r of recs) {
    const k = C.personKey(r);
    if (!byKey.has(k)) byKey.set(k, r);
  }
  return [...byKey.values()].map((l) => ({ ...l, firstDay: C.mtDayOfMs(Date.parse(l.at)) }));
}

function inRange(day, from, to) { return day >= from && day <= to; }

function addDays(day, n) {
  return C.addDays(day, n);
}

function machinesCount(input, cfg) {
  const n = (input.machines || []).filter((m) => m.status !== "archived").length;
  return n || (cfg && cfg.machinesFallback) || 8;
}

function rowById(report, id) {
  return (report.rows || []).find((r) => r.id === id) || null;
}

function buildTree({ report, input = {}, pricing = null, portalOk = true } = {}) {
  const cfg = input.config || C.loadConfig();
  const period = report.period;
  const stripeOk = !!(report.stripe && report.stripe.ok);
  const gaOk = report.sources && report.sources.ga4 === "live";
  const ga = input.ga || null;
  const meta = input.meta || null;
  const spend = treeSpend(ga, meta);
  const minN = cfg.tooThinMinN || 8;
  const M = cfg.metrics;
  const machines = machinesCount(input, cfg);
  const payingRow = rowById(report, "paying_rentals");
  const mrrRow = rowById(report, "mrr");
  const paying = stripeOk && payingRow && payingRow.value != null ? payingRow.value : null;
  const mrr = stripeOk && mrrRow && mrrRow.value != null ? mrrRow.value : null;
  const openMrr = stripeOk && mrrRow && mrrRow.progress ? mrrRow.progress.target : null;

  const leadsAll = portalOk ? firstTouchLeads(input) : [];
  const from = period.start;
  const to = period.asOfDay || period.end;
  const leadsIn = portalOk ? leadsAll.filter((l) => inRange(l.firstDay, from, to)) : [];
  const realLeads = portalOk ? C.weeklyRealLeadCount(input, { from, to }) : null;
  const day30 = addDays(to, -29);
  const bookings30 = portalOk ? leadsAll.filter((l) => l.kind === "booking" && inRange(l.firstDay, day30, to)).length : null;
  const inquiries30 = portalOk ? leadsAll.filter((l) => (l.kind === "contact" || l.kind === "customer") && inRange(l.firstDay, day30, to)).length : null;
  const bookingsWeek = portalOk ? leadsAll.filter((l) => l.kind === "booking" && inRange(l.firstDay, from, to)).length : null;
  const waitlistWeek = portalOk ? leadsAll.filter((l) => l.kind === "waitlist" && inRange(l.firstDay, from, to)).length : null;
  const inquiriesWeek = portalOk ? leadsAll.filter((l) => (l.kind === "contact" || l.kind === "customer") && inRange(l.firstDay, from, to)).length : null;
  const wlActive = portalOk ? (rowById(report, "active_waitlist") || {}).value : null;
  const periodWord = thisPeriod(period.name);

  const startsRow = rowById(report, "new_paid_starts_window") || rowById(report, "new_paid_starts");
  const starts = stripeOk && startsRow && startsRow.value != null ? startsRow.value : null;
  const utilRow = rowById(report, "paid_utilization");
  const riskRow = rowById(report, "mrr_at_risk");
  const renewRow = rowById(report, "renewals_kept");
  const l2r = rowById(report, "lead_to_rental");
  const cov = rowById(report, "lead_source_coverage");
  const completed = portalOk ? (rowById(report, "completed_submits") || {}).value : null;
  const partial = portalOk ? (rowById(report, "partial_leads") || {}).value : null;

  const allSourcesFailed = !gaOk && !stripeOk && !portalOk;
  // Keep the signed A9–A11 wording unchanged. When every source has failed, those
  // banners would say "Other cards are up to date," which would be untrue — use
  // the full error state instead.
  const banners = [];
  if (!allSourcesFailed) {
    if (!gaOk) banners.push({ id: "ga", text: STRINGS.A11 });
    if (!stripeOk) banners.push({ id: "stripe", text: STRINGS.A9 });
    if (!portalOk) banners.push({ id: "portal", text: STRINGS.A10 });
  }

  // Empty: sources ok but the period hasn't started (future) or truly no values yet (future only).
  const future = !!(period.future);
  const state = allSourcesFailed ? "error" : (future ? "empty" : "ok");

  const payingStatus = !stripeOk ? null : (C.deadlineStatus({
    current: paying, target: M.payingRentals.target, deadline: M.payingRentals.deadline,
    day: to, perWeek: cfg.maxNewPaidStartsPerWeek, freeMachines: machines - (paying || 0),
  }) || "behind");
  const mrrStatus = !stripeOk || mrr == null || openMrr == null ? null
    : (mrr < openMrr ? "behind" : (mrr === openMrr ? "holding" : "on_track"));
  const leadStatus = !portalOk || realLeads == null ? null : (realLeads < minN ? "too_few" : null);

  const winStart = M.newPaidStarts.windowStart;
  const winDead = M.newPaidStarts.deadline;
  const newPaidTarget = `At least ${M.newPaidStarts.target} in the ${fmtMonDay(winDead)} window`;
  const newPaidStatus = !stripeOk || starts == null ? null
    : (C.deadlineStatus({ current: starts, target: M.newPaidStarts.target, deadline: winDead, day: to, perWeek: cfg.maxNewPaidStartsPerWeek }) || "behind");

  const net = stripeOk && mrr != null ? (rowById(report, "net_mrr_change") || {}).value : null;
  // End-of-October comparison if we have subs
  let sinceOct = null;
  if (stripeOk && input.subs) {
    const octEnd = C.mtMidnightMs("2026-11-01") - 1000;
    const snap = C.stripeSnapshot(input.subs, octEnd, cfg);
    if (snap && mrr != null) {
      const diff = money(mrr - snap.mrr);
      if (diff < 0) sinceOct = `Down ${usd(Math.abs(diff))} since end of Oct`;
      else if (diff > 0) sinceOct = `Up ${usd(diff)} since end of Oct`;
      else sinceOct = "Unchanged since end of Oct";
    }
  }
  const mrrTarget = [STRINGS.holdOrGrow, sinceOct].filter(Boolean).join(" · ");

  const prTarget = `${M.payingRentals.target} by ${fmtMonDay(M.payingRentals.deadline)} · ${M.payingRentals.stretch} stretch`;
  const leadsTarget = `${M.realLeads.targetPerWeek} or more per week, each with a known source, by ${fmtMonDayYear(M.realLeads.targetBy)}`;

  const payingNode = node({
    id: "kr-paying", role: "kr", eyebrow: STRINGS.eyebrow.goal, title: STRINGS.titles.paying,
    meaning: STRINGS.meaning.paying, drill: "paying",
    value: stripeOk && paying != null ? `${paying} of ${machines}` : null,
    valueMissing: !stripeOk, target: prTarget, status: st(payingStatus),
    openIn: [OPEN.rentals],
  });
  const newPaidNode = node({
    id: "kpi-new-paid", role: "kpi", eyebrow: STRINGS.eyebrow.kpi, title: STRINGS.titles.newPaid,
    meaning: STRINGS.meaning.newPaid, drill: "paying", more: "2 more ›",
    value: stripeOk && starts != null ? `${starts} since ${fmtMonDayYear(winStart)}` : null,
    valueMissing: !stripeOk, target: newPaidTarget, status: st(newPaidStatus),
    openIn: [OPEN.rentals], feeds: STRINGS.feeds.paying,
  });
  let renewValue = null;
  if (stripeOk && renewRow && renewRow.display) {
    // Prefer a live "X of Y due" / losses phrasing from the row when possible.
    renewValue = renewRow.display;
  }
  const renewNode = node({
    id: "kpi-renewals", role: "kpi", eyebrow: STRINGS.eyebrow.kpi, title: STRINGS.titles.renewals,
    meaning: STRINGS.meaning.renewals, drill: "paying", more: "1 more ›",
    value: stripeOk ? renewValue : null, valueMissing: !stripeOk,
    note: STRINGS.noTargetYet, openIn: [OPEN.rentals], feeds: STRINGS.feeds.both,
  });
  const utilPct = stripeOk && paying != null ? `${paying} of ${machines} (${((paying / machines) * 100).toFixed(1)}%)` : null;
  const utilNode = node({
    id: "kpi-util", role: "kpi", eyebrow: STRINGS.eyebrow.kpi, title: STRINGS.titles.util,
    meaning: STRINGS.meaning.util, drill: "paying",
    value: utilPct, valueMissing: !stripeOk, target: STRINGS.followsPaying,
    openIn: [OPEN.chambers],
  });

  const mrrNode = node({
    id: "kr-mrr", role: "guard", eyebrow: STRINGS.eyebrow.guard, title: STRINGS.titles.mrr,
    termAlt: STRINGS.termAlt.mrr, meaning: STRINGS.meaning.mrr, drill: "mrr",
    value: stripeOk && mrr != null ? usd(mrr) : null, valueMissing: !stripeOk,
    target: mrrTarget, status: st(mrrStatus), openIn: [OPEN.rentals],
  });
  const riskVal = stripeOk && riskRow && riskRow.value != null ? usd(riskRow.value) : null;
  const riskNode = node({
    id: "kpi-risk", role: "kpi", eyebrow: STRINGS.eyebrow.kpi, title: STRINGS.titles.risk,
    meaning: STRINGS.meaning.risk, drill: "mrr", more: "Sources ›",
    value: riskVal, valueMissing: !stripeOk, openIn: [OPEN.rentals], feeds: STRINGS.feeds.mrr,
  });

  const leadsNode = node({
    id: "kr-leads", role: "kr", eyebrow: STRINGS.eyebrow.goal, title: STRINGS.titles.leads,
    meaning: STRINGS.meaning.leads, drill: "leads",
    value: portalOk && realLeads != null ? String(realLeads) : null, valueMissing: !portalOk,
    target: leadsTarget, status: st(leadStatus), openIn: [OPEN.leads],
  });
  const bookNode = node({
    id: "kpi-bookings", role: "kpi", eyebrow: STRINGS.eyebrow.kpi, title: STRINGS.titles.bookings,
    drill: "leads", more: "6 more ›",
    value: portalOk && bookingsWeek != null ? `${bookingsWeek} ${periodWord}` : null, valueMissing: !portalOk,
    target: portalOk && bookings30 != null ? `${bookings30} in the last 30 days` : null,
    note: portalOk ? STRINGS.noTargetYet : null, openIn: [OPEN.bookings], feeds: STRINGS.feeds.leads,
  });
  const waitNode = node({
    id: "kpi-waitlist", role: "kpi", eyebrow: STRINGS.eyebrow.kpi, title: STRINGS.titles.waitlist,
    meaning: STRINGS.meaning.waitlist, drill: "leads", more: "Sources ›",
    value: portalOk && waitlistWeek != null ? `${waitlistWeek} ${periodWord}` : null, valueMissing: !portalOk,
    target: portalOk && wlActive != null ? `Portal waitlist: ${wlActive}` : null,
    note: portalOk ? STRINGS.noTargetYet : null, openIn: [OPEN.waitlist], feeds: STRINGS.feeds.leads,
  });
  const inqNode = node({
    id: "kpi-inquiries", role: "kpi", eyebrow: STRINGS.eyebrow.kpi, title: STRINGS.titles.inquiries,
    meaning: STRINGS.meaning.inquiries, drill: "leads", more: "1 more ›",
    value: portalOk && inquiriesWeek != null ? `${inquiriesWeek} ${periodWord}` : null, valueMissing: !portalOk,
    target: portalOk && inquiries30 != null ? `${inquiries30} in the last 30 days` : null,
    note: portalOk ? STRINGS.noTargetYet : null, openIn: [OPEN.leads], feeds: STRINGS.feeds.leads,
  });

  // Spend / CPL
  let cplValue = null, cplMissing = false, cplNote = STRINGS.targetsOnHold;
  if (spend.complete) {
    cplValue = usd(spend.total);
    cplNote = `${usd(spend.total)} spend. ${STRINGS.targetsOnHold}`;
  } else if ([spend.google, spend.meta].some((p) => p.state === "error" || p.state === "unknown")) {
    cplMissing = true;
    cplValue = null;
  } else {
    cplMissing = true;
  }
  const cplNode = node({
    id: "strip-cpl", role: "strip", title: STRINGS.titles.cpl, termAlt: STRINGS.termAlt.cpl,
    meaning: STRINGS.meaning.cpl, drill: "health", more: "Details ›",
    value: cplMissing ? null : (cplValue || usd(0)), valueMissing: cplMissing,
    missingLabel: cplMissing ? STRINGS.noDataYet : null,
    note: cplMissing ? null : cplNote, openIn: [OPEN.campaigns],
  });
  const testsNode = node({
    id: "strip-health", role: "strip", title: STRINGS.titles.tests,
    meaning: STRINGS.meaning.tests, drill: "health", more: "Details ›",
    value: STRINGS.h1InUse, openIn: [OPEN.campaigns],
  });

  const l2rThin = !l2r || l2r.status === "too_thin" || (l2r && (l2r.note || "").toLowerCase().includes("thin"));
  const cohortNote = "Target: 25% once there are 8 or more leads with a known source";
  const l2rNode = node({
    id: "kpi-l2r", role: "kpi", eyebrow: STRINGS.eyebrow.kpi, title: STRINGS.titles.leadToRental,
    meaning: STRINGS.meaning.leadToRental, drill: "paying",
    value: !stripeOk || !portalOk ? null : (l2rThin ? "Not enough leads yet" : (l2r && l2r.display)),
    valueMissing: !stripeOk || !portalOk, target: cohortNote,
    status: st("too_few"), openIn: [OPEN.leads],
    feeds: "Feeds new paying rentals · fed by new leads",
    note: starts != null ? `${starts} new paying rentals since ${fmtMonDayYear(winStart)}.` : null,
  });
  const replyNode = node({
    id: "detail-reply", role: "detail", eyebrow: STRINGS.eyebrow.detail, title: STRINGS.titles.reply,
    meaning: STRINGS.meaning.reply, status: st("not_tracked"),
    value: "Not tracked yet", note: STRINGS.reasons.reply, feeds: STRINGS.feeds.renters, openIn: [OPEN.leads],
  });
  const touchNode = node({
    id: "detail-touch", role: "detail", eyebrow: STRINGS.eyebrow.detail, title: STRINGS.titles.touch,
    meaning: STRINGS.meaning.touch, status: st("not_tracked"),
    value: "Not tracked yet", note: STRINGS.reasons.touch, feeds: STRINGS.feeds.renewals, openIn: [OPEN.rentals],
  });

  const formStartsGa = gaOk && ga && ga.formStarts != null ? ga.formStarts : null;
  const completionNode = node({
    id: "kpi-completion", role: "kpi", title: STRINGS.titles.completion, meaning: STRINGS.meaning.completion,
    value: portalOk && formStartsGa != null ? `${completed ?? 0} of ${formStartsGa} starts, last 30 days` : null,
    valueMissing: !portalOk || !gaOk, note: gaOk ? "Starts are not independently verified." : null,
    status: (formStartsGa == null || formStartsGa < minN) && gaOk ? st("too_few") : null,
    feeds: STRINGS.feeds.bookings, openIn: [OPEN.bookings],
  });
  const step1Node = node({
    id: "kpi-step1", role: "kpi", title: STRINGS.titles.step1, meaning: STRINGS.meaning.step1,
    value: portalOk && partial != null ? `${partial} ${periodWord}` : null, valueMissing: !portalOk,
    note: "This is not counted as a new lead.", feeds: STRINGS.feeds.bookings, openIn: [OPEN.bookings],
  });
  const formStartNode = node({
    id: "kpi-form-starts", role: "kpi", title: STRINGS.titles.formStarts, meaning: STRINGS.meaning.formStarts,
    value: null, status: st("not_tracked"), note: "Weekly total not sourced.",
    feeds: STRINGS.feeds.step1, openIn: [OPEN.analytics],
  });
  const bookVisitNode = node({
    id: "kpi-book-visits", role: "kpi", title: STRINGS.titles.bookVisits,
    value: "Not tracked yet", status: st("not_tracked"), note: STRINGS.reasons.bookVisits,
    feeds: STRINGS.feeds.form, openIn: [OPEN.analytics],
  });
  const pzNode = node({
    id: "kpi-pz", role: "kpi", title: STRINGS.titles.personalization, meaning: STRINGS.meaning.personalization,
    value: "Not tracked yet", status: st("not_tracked"), note: STRINGS.reasons.personalization,
    feeds: STRINGS.helps.form, openIn: [OPEN.analytics],
  });
  const scrollNode = node({
    id: "kpi-scroll", role: "kpi", title: STRINGS.titles.scroll, meaning: STRINGS.meaning.scroll,
    value: "Not tracked yet", status: st("not_tracked"), note: STRINGS.reasons.scroll,
    feeds: STRINGS.helps.form, openIn: [OPEN.analytics],
  });
  const clickNode = node({
    id: "kpi-contact-click", role: "kpi", title: STRINGS.titles.contactClick, meaning: STRINGS.meaning.contactClick,
    value: "Not tracked yet", status: st("not_tracked"), note: STRINGS.reasons.contactClick,
    eventName: "contact_click", feeds: STRINGS.helps.inquiries, openIn: [OPEN.analytics],
  });
  const covNode = node({
    id: "kpi-coverage", role: "kpi", title: STRINGS.titles.coverage, meaning: STRINGS.meaning.coverage,
    value: "Not tracked yet", status: st("not_tracked"), note: STRINGS.reasons.coverage,
    feeds: "Feeds the “known source” part of new leads", openIn: [OPEN.leads],
  });

  function ev(id, title, meaning, eventName, source, text, missing) {
    return node({
      id, role: "event", title, meaning, eventName, source,
      value: missing ? null : text, valueMissing: !!missing,
    });
  }

  const eventsPaying = [
    ev("ev-subs", STRINGS.titles.paidSubs, STRINGS.meaning.paidSubs, STRINGS.eventNames.paidSubs, STRINGS.sourceStripe,
      stripeOk && paying != null ? `${paying} paying.` : null, !stripeOk),
    ev("ev-rates", STRINGS.titles.rates, STRINGS.meaning.rates, STRINGS.eventNames.rates, STRINGS.sourceStripe,
      stripeOk && mrr != null ? `Monthly rental income ${usd(mrr)}.` : null, !stripeOk),
    ev("ev-newsub", STRINGS.titles.newSub, null, STRINGS.eventNames.newSub, STRINGS.sourceStripe,
      stripeOk && starts != null ? `${starts} since ${fmtMonDayYear(winStart)}.` : null, !stripeOk),
    ev("ev-terms", STRINGS.titles.termEnds, STRINGS.meaning.termEnds, STRINGS.eventNames.termEnds, STRINGS.sourcePortal,
      stripeOk ? "Used for income at risk." : null, !stripeOk),
  ];
  eventsPaying[3].openIn = [OPEN.rentals];
  eventsPaying[1].openIn = [OPEN.pricing];

  const eventsLeads = [
    ev("ev-booking", STRINGS.titles.evBooking, STRINGS.meaning.evBooking, STRINGS.eventNames.evBooking, STRINGS.sourcePortalGa,
      portalOk ? `${bookingsWeek} finished booking requests ${periodWord} and ${bookings30} in the last 30 days.` : null, !portalOk),
    ev("ev-waitlist", STRINGS.titles.evWaitlist, STRINGS.meaning.evWaitlist, STRINGS.eventNames.evWaitlist, STRINGS.sourcePortalGa,
      portalOk ? `${waitlistWeek} ${periodWord}. Portal waitlist: ${wlActive}.` : null, !portalOk),
    ev("ev-contact", STRINGS.titles.evContact, STRINGS.meaning.evContact, STRINGS.eventNames.evContact, STRINGS.sourcePortalGa,
      portalOk ? `${inquiriesWeek} genuine ${inquiriesWeek === 1 ? "inquiry" : "inquiries"} ${periodWord}.` : null, !portalOk),
    ev("ev-form", STRINGS.titles.evFormStart, STRINGS.meaning.formStarts, STRINGS.eventNames.evFormStart, STRINGS.sourceGa,
      "Weekly total not sourced.", false),
    ev("ev-step1", STRINGS.titles.evStep1, STRINGS.meaning.evStep1, STRINGS.eventNames.evStep1, STRINGS.sourcePortalGa,
      portalOk && partial != null ? `${partial} first-step saves ${periodWord}.` : null, !portalOk),
    ev("ev-bookpage", STRINGS.titles.evBookPage, null, STRINGS.eventNames.evBookPage, STRINGS.sourceGa,
      "Not tracked yet. No sourced weekly count.", false),
    ev("ev-pz", STRINGS.titles.evPz, STRINGS.meaning.evPz, STRINGS.eventNames.evPz, STRINGS.sourceGa,
      "Not tracked yet: ships in the Dec 1 batch.", false),
    ev("ev-scroll", STRINGS.titles.evScroll, STRINGS.meaning.scroll, STRINGS.eventNames.evScroll, STRINGS.sourceGa,
      "No sourced count yet.", false),
    ev("ev-click", STRINGS.titles.evClick, STRINGS.meaning.contactClick, STRINGS.eventNames.evClick, STRINGS.sourceGa,
      "Not tracked yet: ships in the Dec 1 batch.", false),
  ];

  const healthCplBody = spend.complete
    ? [`Spend ${usd(spend.total)}. Cost per new lead ${usd(spend.total)}.`, STRINGS.numericTargetsOnHold, "Cost to win a renter is also on hold, for the same reason."]
    : [STRINGS.noDataYet, STRINGS.numericTargetsOnHold];
  const healthTestsBody = [STRINGS.h1InUse];

  const tree = {
    state,
    rangeLine: rangeLine(period),
    period: { name: period.name, start: period.start, end: period.end, asOfDay: period.asOfDay, today: period.today, label: periodLabel(period.name) },
    banners,
    counts: { realLeads, machines, paying, mrr, spend: spend.total, spendComplete: spend.complete },
    spend,
    overview: {
      heading: STRINGS.treeHeading,
      branches: [
        { id: "paying", goal: payingNode, kids: [newPaidNode, renewNode, utilNode] },
        { id: "mrr", goal: mrrNode, kids: [riskNode], extra: { drill: "paying", anchor: "kpi-renewals", text: STRINGS.alsoRenewals } },
        { id: "leads", goal: leadsNode, kids: [bookNode, waitNode, inqNode], extra: { drill: "leads", anchor: "kpi-coverage", text: STRINGS.moreNotTracked } },
      ],
      strip: { heading: STRINGS.crumbs.health, hiddenHeading: true, cards: [cplNode, testsNode] },
      footnotes: [STRINGS.footnoteFew],
    },
    drills: {
      paying: {
        id: "paying", title: STRINGS.titles.paying, crumb: STRINGS.titles.paying,
        card: payingNode,
        sources: [STRINGS.sourceMetrics + " (Chambers rented and paying; New paying rentals; Renters who stayed on)", STRINGS.sourceGlossary + " (Paying share of our chambers)"],
        sections: [
          { label: STRINGS.levels.supporting, nodes: [newPaidNode, l2rNode, replyNode, { ...renewNode, more: null, note: STRINGS.noTargetYet, feeds: STRINGS.feeds.both }, touchNode, utilNode] },
          { label: STRINGS.levels.events, aria: "Site activity we track for chambers rented and paying", nodes: eventsPaying },
        ],
        openIn: [OPEN.rentals, OPEN.chambers],
      },
      mrr: {
        id: "mrr", title: STRINGS.titles.mrr, crumb: STRINGS.titles.mrr,
        card: { ...mrrNode, target: STRINGS.holdOrGrow.toLowerCase() === "hold or grow" ? "hold or grow" : mrrTarget, note: sinceOct },
        sources: [STRINGS.sourceMetrics],
        sections: [
          { label: STRINGS.levels.supporting, nodes: [{ ...riskNode, more: null, feeds: STRINGS.feeds.mrr, note: "Every term end contacted at least 30 days ahead" }, { ...renewNode, more: null }, touchNode] },
          { label: STRINGS.levels.events, aria: "Site activity we track for monthly rental income", nodes: eventsPaying },
        ],
        openIn: [OPEN.rentals, OPEN.pricing],
      },
      leads: {
        id: "leads", title: STRINGS.titles.leads, crumb: "New leads",
        card: leadsNode,
        sources: [],
        sections: [
          { label: STRINGS.levels.supporting, nodes: [bookNode, completionNode, step1Node, formStartNode, bookVisitNode, pzNode, scrollNode, waitNode, inqNode, clickNode, covNode] },
          { label: STRINGS.levels.events, aria: "Site activity we track for new leads", nodes: eventsLeads },
        ],
        openIn: [OPEN.leads, OPEN.bookings, OPEN.waitlist, OPEN.analytics],
        footnotes: [STRINGS.footnoteTag, STRINGS.footnoteBook, STRINGS.footnoteTotals],
      },
      health: {
        id: "health", title: STRINGS.crumbs.health, crumb: STRINGS.crumbs.health,
        sections: [
          { title: STRINGS.titles.cpl, termAlt: STRINGS.termAlt.cpl, meaning: STRINGS.meaning.cpl, paragraphs: healthCplBody, openIn: [OPEN.campaigns] },
          { title: STRINGS.titles.tests, meaning: STRINGS.meaning.tests, paragraphs: healthTestsBody, openIn: [OPEN.campaigns] },
        ],
        footnotes: [STRINGS.footnoteTag, STRINGS.footnoteBook, STRINGS.footnoteTotals],
        openIn: [OPEN.campaigns],
      },
    },
  };

  // No PII, no "sample", no $929 pending clause (omitted; not sourced as a pending rate).
  return tree;
}

function hasPii(value, fixtures = []) {
  const s = typeof value === "string" ? value : JSON.stringify(value);
  if (/@[a-z0-9.-]+\.[a-z]{2,}/i.test(s) && !/metrics\.md|glossary\.md|purebaric/i.test(s)) return true;
  if (/\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/.test(s)) return true;
  for (const f of fixtures) if (f && s.includes(f)) return true;
  return false;
}

module.exports = {
  STRINGS, OPEN, treeSpend, buildTree, rangeLine, usd, money, fmtMonDay, fmtMonDayYear, fmtRange,
  weeklyRealLeadCount: C.weeklyRealLeadCount, isStoredInternalLead, firstTouchLeads, hasPii, machinesCount,
};
