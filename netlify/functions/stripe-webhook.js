const { getRental, updateRental, listRentals, getStripeConfig } = require("./_lib/storage");
const { stripeClientFrom } = require("./_lib/stripe");
const { syncRentalPayments, pickRental } = require("./_lib/stripe-sync");
const { billingFromSubscription, billingPatch, rentalForSubscription } = require("./_lib/stripe-billing");

// POST /api/stripe-webhook — Stripe payment and subscription events. Verifies the signature with the webhook
// secret, works out which rental the payment belongs to (the rental_id tag on payment links, else
// the renter's email), then re-totals that rental's payments straight from Stripe. Because the
// total is recomputed from Stripe every time, redelivered or replayed events are harmless.
// Subscription events (customer.subscription.created/updated/deleted/paused/resumed) and invoice events
// (paid, payment_succeeded, payment_failed, voided, marked_uncollectible) also bring the rental's billing dates and rate in line with the subscription, read fresh from
// Stripe so out-of-order deliveries can't leave stale values (see _lib/stripe-billing.js).
exports.handler = async (event) => {
  const cfg = await getStripeConfig();
  const stripe = stripeClientFrom(cfg);
  const secret = (cfg.webhookSecret || "").trim();
  if (!stripe || !secret) return { statusCode: 503, body: "stripe not configured" };

  const sig = event.headers["stripe-signature"] || event.headers["Stripe-Signature"];
  let evt;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64") : event.body;
    evt = stripe.webhooks.constructEvent(raw, sig, secret);
  } catch (err) {
    console.error("stripe webhook signature failed", err.message);
    return { statusCode: 400, body: `Webhook Error: ${err.message}` };
  }

  try {
    // Billing-date sync runs on its own so a failure there never blocks recording the payment
    // below; the hourly stripe-billing-sync job retries it.
    const subId = subscriptionIdOf(evt);
    if (subId) {
      try { await syncSubscription(stripe, subId); }
      catch (err) { console.error("stripe webhook: billing sync failed", subId, err.message); }
    }
    const hint = await paymentHint(stripe, evt);
    if (hint) {
      const done = await reconcile(stripe, { ...hint, subscriptionId: subId });
      // A Stripe read failed, so nothing was saved: answer 500 so Stripe redelivers the event.
      if (done === false) return { statusCode: 500, body: "stripe_read_failed" };
    }
    return { statusCode: 200, body: JSON.stringify({ received: true }) };
  } catch (err) {
    console.error("stripe webhook handler error", err);
    return { statusCode: 500, body: "handler_error" };
  }
};

// Which rental (and renter email) does this event concern? null for events we don't act on.
async function paymentHint(stripe, evt) {
  const o = evt.data && evt.data.object;
  if (!o) return null;
  const emailOfCustomer = async (id) => {
    if (!id) return "";
    try { const c = await stripe.customers.retrieve(id); return (c && !c.deleted && c.email) || ""; } catch (err) { return ""; }
  };
  switch (evt.type) {
    case "payment_intent.succeeded":
      return { rentalId: o.metadata && o.metadata.rental_id, email: o.receipt_email || (await emailOfCustomer(o.customer)) };
    case "charge.refunded":
      return { rentalId: o.metadata && o.metadata.rental_id, email: (o.billing_details && o.billing_details.email) || o.receipt_email || (await emailOfCustomer(o.customer)) };
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      if (o.payment_status !== "paid") return null;
      return { rentalId: o.metadata && o.metadata.rental_id, email: (o.customer_details && o.customer_details.email) || o.customer_email || (await emailOfCustomer(o.customer)) };
    // Any invoice change that moves what is owed. The event's own copy of the invoice is not used
    // (it can be the open / amount_due snapshot from before the charge): reconcile reads it fresh.
    case "invoice.paid":
    case "invoice.payment_succeeded":
    case "invoice.payment_failed":
    case "invoice.voided":
    case "invoice.marked_uncollectible":
      return { rentalId: null, email: o.customer_email || (await emailOfCustomer(o.customer)) };
    default:
      return null;
  }
}

// Which rental: the rental_id tag, else the rental linked to the event's subscription (linked by
// email or name, so it is found even when the waiver email differs from the Stripe email), else the
// renter email. Returns false when a Stripe read failed and nothing was saved.
async function reconcile(stripe, { rentalId, email, subscriptionId }) {
  const today = require("./_lib/delivery").mountainToday();
  let rental = rentalId ? await getRental(rentalId) : null;
  let all = null;
  if (!rental && subscriptionId) {
    all = await listRentals({});
    rental = all.find((r) => r.stripeSubscriptionId === subscriptionId) || null;
  }
  if (!rental && email) rental = pickRental(all || (await listRentals({})), email, today);
  if (!rental) {
    console.warn("stripe webhook: no rental matched", rentalId || "(no rental_id)", subscriptionId ? "subscription on event" : "(no subscription)", email ? "email on file" : "(no email)");
    return true;
  }
  const result = await syncRentalPayments(stripe, rental, today);
  if (!result.ok) return false;
  await updateRental(rental.id, result.patch);
  return true;
}

const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
]);

const INVOICE_EVENTS = new Set(["invoice.paid", "invoice.payment_succeeded", "invoice.payment_failed", "invoice.voided", "invoice.marked_uncollectible"]);

// The subscription an event is about, for events that can move billing dates or the rate.
function subscriptionIdOf(evt) {
  const o = evt.data && evt.data.object;
  if (!o) return null;
  if (SUBSCRIPTION_EVENTS.has(evt.type)) return o.id;
  if (INVOICE_EVENTS.has(evt.type)) {
    const sub = o.subscription || (o.parent && o.parent.subscription_details && o.parent.subscription_details.subscription);
    return typeof sub === "string" ? sub : (sub && sub.id) || null;
  }
  return null;
}

async function syncSubscription(stripe, subscriptionId) {
  const today = require("./_lib/delivery").mountainToday();
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  let customer = null;
  try {
    const id = typeof sub.customer === "string" ? sub.customer : sub.customer && sub.customer.id;
    if (id) { const c = await stripe.customers.retrieve(id); customer = c && !c.deleted ? c : null; }
  } catch (err) { /* match on the linked id only */ }
  const rental = rentalForSubscription(await listRentals({}), sub, customer);
  if (!rental) {
    console.warn("stripe webhook: no rental matched subscription", sub.id);
    return;
  }
  const patch = billingPatch(rental, billingFromSubscription(sub), today);
  if (patch) {
    await updateRental(rental.id, patch);
    console.log("stripe webhook: billing synced", rental.id, { startDate: patch.startDate, endDate: patch.endDate, monthlyRate: patch.monthlyRate });
  }
}

module.exports._test = { subscriptionIdOf };
