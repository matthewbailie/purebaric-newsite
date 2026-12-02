// Admin "unpaid" vs Stripe "paid" (fix/admin-paid-status). A rental linked to a Stripe subscription
// must get its paid status from that subscription's own customer and invoices, read fresh from
// Stripe, not only from the renter email typed into the portal (the waiver email can differ from
// the Stripe email; stripe-billing.js already links subscriptions by name for that reason).
// All data below is fake and TEST-marked. Nothing here touches Stripe or Netlify Blobs.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const Module = require("module");
const S = require("../netlify/functions/_lib/stripe-sync");

const FN = path.join(__dirname, "..", "netlify", "functions");
const ts = (iso) => Math.floor(Date.parse(iso + "T12:00:00Z") / 1000);
const pi = (id, iso, cents, extra = {}) => ({ id, status: "succeeded", created: ts(iso), amount: cents, amount_received: cents, customer: "cus_TEST_stripe", metadata: {}, latest_charge: { amount_refunded: 0 }, ...extra });
const inv = (id, iso, status, { due = 52900, paid, remaining } = {}) => {
  const amount_paid = paid != null ? paid : status === "paid" ? due : 0;
  const amount_remaining = remaining != null ? remaining : status === "paid" || status === "void" ? 0 : due - amount_paid;
  return { id, object: "invoice", created: ts(iso), status, amount_due: due, amount_paid, amount_remaining, total: due, customer: "cus_TEST_stripe", subscription: "sub_TEST_linked" };
};

// A fake Stripe client. customers.list matches the email exactly (Stripe's filter is case-sensitive).
function fakeStripe({ email = "test-stripe@example.com", pis = [], invoices = [], fail = {} } = {}) {
  const calls = [];
  const guard = (name, fn) => async (...a) => { calls.push(name); if (fail[name]) throw Object.assign(new Error(`${name} unavailable (test)`), { statusCode: 500 }); return fn(...a); };
  return {
    calls,
    customers: {
      list: guard("customers.list", async (q) => ({ data: q.email === email ? [{ id: "cus_TEST_stripe", email, name: "TEST Renter" }] : [] })),
      retrieve: guard("customers.retrieve", async () => ({ id: "cus_TEST_stripe", email, name: "TEST Renter" })),
    },
    subscriptions: {
      retrieve: guard("subscriptions.retrieve", async (id) => ({ id, customer: "cus_TEST_stripe", status: "active", start_date: ts("2026-10-20"), billing_cycle_anchor: ts("2026-10-20"), items: { data: [{ price: { unit_amount: 52900, recurring: { interval: "month", interval_count: 1 } }, quantity: 1 }] } })),
    },
    invoices: { list: guard("invoices.list", async (q) => ({ data: invoices.filter((i) => !q.subscription || i.subscription === q.subscription) })) },
    paymentIntents: {
      list: guard("paymentIntents.list", async ({ customer }) => ({ data: pis.filter((p) => p.customer === customer) })),
      search: guard("paymentIntents.search", async () => ({ data: [] })),
    },
  };
}

// The shape of the affected record: linked to its subscription (dates and rate came from Stripe),
// stored as unpaid, and the renter email on the waiver is not the one on the Stripe customer.
const linked = () => ({
  id: "TEST-rental-linked", status: "active", startDate: "2026-10-20", endDate: "2027-10-20", monthlyRate: 529, rateType: "monthly",
  renter: { name: "TEST Renter", email: "test-waiver@example.com" }, stripeSubscriptionId: "sub_TEST_linked",
  paymentStatus: "unpaid", paidAmount: 0,
});
const TODAY = "2026-11-30";
const twoPaid = { pis: [pi("pi_TEST_1", "2026-10-20", 52900), pi("pi_TEST_2", "2026-11-20", 52900)], invoices: [inv("in_TEST_1", "2026-10-20", "paid"), inv("in_TEST_2", "2026-11-20", "paid")] };

test("repro: a subscription-linked rental whose renter email differs from Stripe's is marked paid from its subscription", async () => {
  const r = await S.syncRentalPayments(fakeStripe(twoPaid), linked(), TODAY);
  assert.equal(r.patch.paymentStatus, "paid");
  assert.equal(r.total, 1058);
  assert.equal(r.ok, true);
  assert.equal(r.patch.paidAmount, 1058);
  assert.deepEqual(r.patch.stripePayments.map((p) => p.id), ["pi_TEST_1", "pi_TEST_2"]);
});

test("a linked rental with no renter email at all still finds its payments", async () => {
  const rental = { ...linked(), renter: { name: "TEST Renter", email: "" } };
  const r = await S.syncRentalPayments(fakeStripe(twoPaid), rental, TODAY);
  assert.equal(r.patch.paymentStatus, "paid");
  assert.equal(r.total, 1058);
});

test("paid after creation: the webhook's first copy said open / amount_due 529, Stripe now says paid, so the rental is paid", async () => {
  const stripe = fakeStripe(twoPaid);
  const saved = [];
  const rental = linked();
  const handler = loadWebhook(stripe, { rentals: [rental], saved });
  const staleCopy = { ...inv("in_TEST_2", "2026-11-20", "open"), customer_email: "test-stripe@example.com" }; // amount_due 52900, amount_remaining 52900
  const res = await handler(webhookEvent("invoice.paid", staleCopy));
  assert.equal(res.statusCode, 200);
  const pay = saved.find((s) => s.patch.paymentStatus);
  assert.ok(pay, "the payment status was saved");
  assert.equal(pay.id, "TEST-rental-linked");
  assert.equal(pay.patch.paymentStatus, "paid");
  assert.equal(pay.patch.paidAmount, 1058);
});

test("partial payment: one month paid, the next invoice open, or an invoice only part paid, shows partial", async () => {
  const oneOpen = fakeStripe({ pis: [pi("pi_TEST_1", "2026-10-20", 52900)], invoices: [inv("in_TEST_1", "2026-10-20", "paid"), inv("in_TEST_2", "2026-11-20", "open")] });
  const a = await S.syncRentalPayments(oneOpen, linked(), TODAY);
  assert.equal(a.patch.paymentStatus, "partial");
  assert.equal(a.patch.paidAmount, 529);
  const partInvoice = fakeStripe({ pis: [pi("pi_TEST_1", "2026-10-20", 52900), pi("pi_TEST_2", "2026-11-20", 20000)], invoices: [inv("in_TEST_1", "2026-10-20", "paid"), inv("in_TEST_2", "2026-11-20", "open", { paid: 20000, remaining: 32900 })] });
  const b = await S.syncRentalPayments(partInvoice, linked(), TODAY);
  assert.equal(b.patch.paymentStatus, "partial");
  assert.equal(b.patch.paidAmount, 729);
});

test("a truly unpaid open invoice still shows unpaid", async () => {
  const stripe = fakeStripe({ pis: [], invoices: [inv("in_TEST_1", "2026-10-20", "open")] });
  const r = await S.syncRentalPayments(stripe, linked(), TODAY);
  assert.equal(r.ok, true);
  assert.equal(r.patch.paymentStatus, "unpaid");
  assert.equal(r.patch.paidAmount, 0);
});

test("void invoices are not owed; uncollectible ones are still not collected", async () => {
  const voided = fakeStripe({ pis: [pi("pi_TEST_1", "2026-10-20", 52900)], invoices: [inv("in_TEST_1", "2026-10-20", "paid"), inv("in_TEST_2", "2026-11-20", "void")] });
  const v = await S.syncRentalPayments(voided, linked(), TODAY);
  assert.equal(v.patch.paymentStatus, "paid", "a voided month is not owed");
  const uncollectible = fakeStripe({ pis: [pi("pi_TEST_1", "2026-10-20", 52900)], invoices: [inv("in_TEST_1", "2026-10-20", "paid"), inv("in_TEST_2", "2026-11-20", "uncollectible")] });
  const u = await S.syncRentalPayments(uncollectible, linked(), TODAY);
  assert.equal(u.patch.paymentStatus, "partial");
  const nothing = fakeStripe({ pis: [], invoices: [inv("in_TEST_1", "2026-10-20", "uncollectible")] });
  assert.equal((await S.syncRentalPayments(nothing, linked(), TODAY)).patch.paymentStatus, "unpaid");
});

test("a failed Stripe read is 'no data yet': nothing is saved, never $0/unpaid and never paid", async () => {
  for (const name of ["subscriptions.retrieve", "invoices.list", "paymentIntents.list", "customers.list"]) {
    const r = await S.syncRentalPayments(fakeStripe({ ...twoPaid, fail: { [name]: true } }), linked(), TODAY);
    assert.equal(r.ok, false, name);
    assert.equal(r.noData, true, name);
    assert.equal(r.patch, null, name);
    assert.equal(r.total, null, name);
  }
  // The webhook leaves the stored record alone and answers 500 so Stripe redelivers the event.
  const saved = [];
  const handler = loadWebhook(fakeStripe({ ...twoPaid, fail: { invoices: true, "invoices.list": true } }), { rentals: [linked()], saved });
  const res = await handler(webhookEvent("invoice.paid", inv("in_TEST_2", "2026-11-20", "paid")));
  assert.equal(res.statusCode, 500);
  assert.equal(saved.filter((s) => "paymentStatus" in s.patch || "paidAmount" in s.patch).length, 0);
  // The rental form's Sync button says so instead of showing $0.
  const sync = loadAdminSync(fakeStripe({ ...twoPaid, fail: { "invoices.list": true } }), { rentals: [linked()], saved: [] });
  const out = await sync({ httpMethod: "POST", body: JSON.stringify({ rentalId: "TEST-rental-linked" }), headers: {} }, {});
  assert.equal(out.statusCode, 502);
  assert.equal(JSON.parse(out.body).error, "stripe_read_failed");
  assert.match(JSON.parse(out.body).message, /No data yet/);
});

test("the webhook reconciles invoice voided / uncollectible / payment_failed events for the linked rental too", async () => {
  const stripe = fakeStripe({ pis: [pi("pi_TEST_1", "2026-10-20", 52900)], invoices: [inv("in_TEST_1", "2026-10-20", "paid"), inv("in_TEST_2", "2026-11-20", "open")] });
  for (const type of ["invoice.payment_failed", "invoice.marked_uncollectible", "invoice.voided"]) {
    const saved = [];
    const handler = loadWebhook(stripe, { rentals: [{ ...linked(), paymentStatus: "paid", paidAmount: 1058 }], saved });
    const res = await handler(webhookEvent(type, inv("in_TEST_2", "2026-11-20", "open")));
    assert.equal(res.statusCode, 200, type);
    const pay = saved.find((s) => s.patch.paymentStatus);
    assert.ok(pay, type);
    assert.equal(pay.patch.paymentStatus, "partial", type);
  }
});

test("unlinked rentals keep the old behaviour: payments matched by renter email, status from what is due so far", async () => {
  const unlinked = { ...linked(), stripeSubscriptionId: null, renter: { name: "TEST Renter", email: "test-stripe@example.com" } };
  const stripe = fakeStripe({ pis: [pi("pi_TEST_1", "2026-10-20", 52900)] });
  const r = await S.syncRentalPayments(stripe, unlinked, TODAY);
  assert.equal(r.ok, true);
  assert.equal(r.patch.paymentStatus, "partial"); // Oct 20 and Nov 20 are due, one was paid
  assert.ok(!stripe.calls.includes("invoices.list"), "no subscription, no invoice read");
});

// ── handler harness: stub storage / Stripe client / clock for the function under test only ──
function loadWithStubs(file, stubs) {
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
function storageStub({ rentals, saved }) {
  const byId = new Map(rentals.map((r) => [r.id, r]));
  return {
    getStripeConfig: async () => ({ secretKey: "sk_test_FAKE", webhookSecret: "whsec_FAKE" }),
    listRentals: async () => [...byId.values()],
    getRental: async (id) => byId.get(id) || null,
    updateRental: async (id, patch) => { saved.push({ id, patch }); const next = { ...byId.get(id), ...patch }; byId.set(id, next); return next; },
  };
}
function webhookEvent(type, object) { return { headers: { "stripe-signature": "t=1,v1=fake" }, body: JSON.stringify({ type, data: { object } }), isBase64Encoded: false }; }
function loadWebhook(stripe, db) {
  const client = { ...stripe, webhooks: { constructEvent: (raw) => JSON.parse(raw) } };
  return loadWithStubs("stripe-webhook.js", {
    "_lib/storage": storageStub(db),
    "_lib/stripe": { stripeClientFrom: () => client },
    "_lib/delivery": { mountainToday: () => TODAY },
  }).handler;
}
function loadAdminSync(stripe, db) {
  return loadWithStubs("admin-stripe-sync.js", {
    "_lib/storage": storageStub(db),
    "_lib/stripe": { stripeClientFrom: () => stripe },
    "_lib/delivery": { mountainToday: () => TODAY },
    "_lib/admin": { requireAuth: async () => null, parseBody: (e) => (e.body ? JSON.parse(e.body) : {}), json: (statusCode, body) => ({ statusCode, body: JSON.stringify(body) }) },
  }).handler;
}
