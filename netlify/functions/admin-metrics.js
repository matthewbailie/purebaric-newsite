// GET /api/admin/metrics?period=day|week|month|quarter|year[&date=YYYY-MM-DD] — the admin "Goals" sub-tab
// (executive Goals page, _lib/okr-exec.js) plus the constellation rows, for one America/Denver calendar period.
// Also read-only: recent Stripe invoices (cash collected, failed payments) and the stored published rates.
// Live at request time: Stripe subscriptions, the portal stores, GA4 (existing GA4_SERVICE_ACCOUNT key;
// no cache) and Meta spend (only when META_ADS_TOKEN and META_AD_ACCOUNT_ID are both set; 5-minute
// in-memory cache). Read-only: it never writes to Blobs, Stripe, GA or Meta. The response is aggregates
// only (no names, emails, phones, addresses or notes); every rule lives in _lib/constellation.js.
const { requireAuth, json } = require("./_lib/admin");
const storage = require("./_lib/storage");
const { stripeClientFrom } = require("./_lib/stripe");
const C = require("./_lib/constellation");
const Exec = require("./_lib/okr-exec");
const S = require("./_lib/static-metrics");
const { platformOf, metaChannelOf } = require("./_lib/campaign-platform");
const gaTraffic = require("./_lib/ga-traffic");
const gaOkr = require("./_lib/ga-okr");
const meta = require("./_lib/meta-ads");

const PROPERTY = (process.env.GA4_PROPERTY_ID || "555169638").trim();

// Every subscription (any status) with its customer expanded, so the lead → rental match can compare
// emails on the server. Read-only list call.
async function listSubscriptions(stripe) {
  return stripe.subscriptions.list({ status: "all", limit: 100, expand: ["data.customer"] }).autoPagingToArray({ limit: 2000 });
}

// UTM campaign tags that count as paid: the config list plus every Meta or Google row in the campaign list.
function paidCampaignTags(config, campaigns) {
  const tags = new Set(((config.metrics.paidFormStartRate || {}).campaigns || []).map((t) => String(t).toLowerCase()));
  // Paid campaigns only: Google Ads, and Meta rows whose Channel is Paid (Rev 2 platform + channel; old rows read too).
  for (const r of campaigns || []) if ((platformOf(r) === "Google Ads" || metaChannelOf(r) === "Paid") && r.utmCampaign) tags.add(String(r.utmCampaign).toLowerCase());
  return [...tags];
}

// Recent invoices (paid this month, failed in the last 30 days) for the Goals page I10/I13. Read-only list call.
// Never throws: { ok:false } on any error, and the page shows "No data yet" for cash collected.
async function listRecentInvoices(stripe, nowMs = Date.now()) {
  if (!stripe) return null;
  try {
    const since = Math.floor(Math.min(nowMs - 31 * 86400e3, C.mtMidnightMs(C.mtDayOfMs(nowMs).slice(0, 8) + "01")) / 1000);
    const list = await stripe.invoices.list({ created: { gte: since }, limit: 100 }).autoPagingToArray({ limit: 1000 });
    return { ok: true, list: list.map((i) => ({ status: i.status, livemode: i.livemode, amount_paid: i.amount_paid, amount_remaining: i.amount_remaining,
      attempt_count: i.attempt_count, created: i.created, status_transitions: i.status_transitions, subscription: typeof i.subscription === "string" ? i.subscription : i.subscription && i.subscription.id })) };
  } catch (e) {
    console.error("admin-metrics invoices read failed", e && e.message ? e.message : e);
    return { ok: false };
  }
}

// GA4 and Meta reads for the report's range. Never throws; failures come back as { ok:false, reason }.
async function liveSources({ range, paidCampaigns, env = process.env, fetchFn = fetch, contactFrom = null }) {
  const sa = gaTraffic.parseServiceAccount(env.GA4_SERVICE_ACCOUNT);
  const metaCfg = meta.metaEnv(env);
  if (!range) {
    const reason = "This period hasn't started yet.";
    return { ga: { ok: false, reason }, meta: { ok: false, configured: !!metaCfg, reason } };
  }
  const [ga, m] = await Promise.all([
    gaOkr.fetchOkrGa({ sa, propertyId: PROPERTY, from: range.from, to: range.to, paidCampaigns, fetchFn, contactFrom }),
    metaCfg ? meta.fetchMetaSpend({ ...metaCfg, from: range.from, to: range.to, fetchFn }) : Promise.resolve({ ok: false, reason: "Meta isn't connected." }),
  ]);
  return { ga, meta: { ...m, configured: !!metaCfg, byCampaign: undefined } };
}

// The 4 weeks before the period, for the Goals page "75% of the last 4 weeks" checks (I15, I16, I18).
async function gaBaselineFor({ range, env = process.env, fetchFn = fetch }) {
  if (!range) return null;
  const sa = gaTraffic.parseServiceAccount(env.GA4_SERVICE_ACCOUNT);
  if (!sa) return null;
  const to = C.addDays(range.from, -1), from = C.addDays(range.from, -28);
  return gaOkr.fetchOkrGa({ sa, propertyId: PROPERTY, from, to, fetchFn });
}

exports.handler = async (event, context) => {
  const authErr = await requireAuth(event, context);
  if (authErr) return authErr;
  if (event.httpMethod !== "GET") return json(405, { error: "method_not_allowed" });
  const q = event.queryStringParameters || {};
  const period = C.PERIODS.includes(q.period) ? q.period : "week";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(q.date || "") ? q.date : undefined;
  try {
    const config = C.loadConfig();
    let portalOk = true;
    let bookings = [], waitlist = [], customers = [], contacts = [], machines = [], rentals = [];
    try {
      [bookings, waitlist, customers, contacts, machines, rentals] = await Promise.all([
        storage.listBookings(),
        storage.listWaitlist(),
        storage.listManualCustomers(),
        storage.listContactMessages(),
        storage.listMachines(),
        storage.listRentals(),
      ]);
    } catch (e) {
      portalOk = false;
      bookings = waitlist = customers = contacts = machines = rentals = [];
      console.error("admin-metrics portal read failed", e && e.message ? e.message : e);
    }
    const [stripeCfg, campaigns, staticDoc] = await Promise.all([
      storage.getStripeConfig(),
      storage.getCampaignList(),
      storage.getStaticMetrics(),
    ]);
    const portalMs = Date.now();
    const stripe = stripeClientFrom(stripeCfg);
    const paidCampaigns = paidCampaignTags(config, campaigns);
    let subs = [];
    let stripeMs = null;
    let stripeError = null;
    const stripeRead = stripe
      ? listSubscriptions(stripe).then((s) => { subs = s; stripeMs = Date.now(); }, (e) => { stripeError = e.message || "stripe_error"; console.error("admin-metrics stripe read failed", stripeError); })
      : Promise.resolve();
    const range = C.reportRange(period, date, Date.now());
    const contactFrom = config.contactClickFields && config.contactClickFields.confirmed === true && config.executive && config.executive.contactClickSince
      ? C.mtDayOfMs(Date.parse(config.executive.contactClickSince)) : null;
    const [live, , invoices, gaBaseline] = await Promise.all([
      liveSources({ range, paidCampaigns, contactFrom }), stripeRead, listRecentInvoices(stripe), gaBaselineFor({ range }),
      // /api/pricing source (R25): the same stored rates the public endpoint serves.
    ]);
    let pricing = null;
    try { pricing = { months: await storage.getPricing(), business: await storage.getBusinessPricing() }; } catch (e) { pricing = null; }
    if (!live.ga.ok) console.error("admin-metrics GA4:", live.ga.reason);
    if (live.meta.configured && !live.meta.ok) console.error("admin-metrics Meta:", live.meta.reason);
    const input = {
      period, date, nowMs: Date.now(), subs, fetchedAt: { portalMs, stripeMs },
      stripe: { configured: !!stripe, error: stripeError },
      bookings: portalOk ? bookings : [],
      waitlist: portalOk ? waitlist : [],
      customers: portalOk ? customers : [],
      contacts: portalOk ? contacts : [],
      machines: portalOk ? machines : [],
      rentals: portalOk ? rentals : [],
      config, campaigns, staticValues: S.publicValues(staticDoc), ga: live.ga, meta: live.meta, paidCampaigns,
    };
    const report = C.buildReport(input);
    if (gaBaseline && gaBaseline.ok && range) {
      const bFrom = C.addDays(range.from, -28), bTo = C.addDays(range.from, -1);
      gaBaseline.completed = C.leadRecords(input).filter((r) => r.kind === "booking" && C.mtDayOfMs(Date.parse(r.at)) >= bFrom && C.mtDayOfMs(Date.parse(r.at)) <= bTo).length;
    }
    report.executive = Exec.buildExecutive({ report, input, pricing, nowMs: input.nowMs, portalOk, invoices, gaBaseline });
    report.portalOk = portalOk;
    return json(200, report);
  } catch (err) {
    console.error("admin-metrics error", err);
    return json(500, { error: "internal_error" });
  }
};

exports._test = { listSubscriptions, paidCampaignTags, liveSources, listRecentInvoices, gaBaselineFor };
