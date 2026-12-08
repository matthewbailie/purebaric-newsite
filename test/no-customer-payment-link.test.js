// Matthew, Dec 7, 2026 6:19 PM MT (relayed by Grok Bot): he collects payment in person after the
// chamber is set up and he has confirmed it works at the customer's home or business, so there
// should be NO payment link on screen. Remove any customer-facing payment link from the booking
// and confirmation flow. Booking stays a request with no online payment.
//
// Admin-only tooling (admin.html "Stripe payment link" rows, /api/admin/stripe-link, the
// settings/paymentLinks table) is internal and stays: Matthew can still create links for himself.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

// A Stripe-hosted payment/checkout URL, or any other hosted-payment host.
const PAYMENT_URL = /https?:\/\/(?:buy|checkout|invoice|billing)\.stripe\.com\b|https?:\/\/(?:www\.)?(?:paypal\.com|paypal\.me|venmo\.com|square\.link|squareup\.com)\b/i;
// Wording that sends a customer off to pay online.
const PAY_ONLINE_WORDS = /\bpay\s+now\b|\bpay\s+online\b|\bpayment\s+link\b|\bsecure\s+payment\b|\bcomplete\s+(?:your\s+)?payment\b|\bmake\s+a\s+payment\b/i;

// Every served public page (admin, _internal, tests, vendor are not customer pages).
const SKIP_DIRS = new Set(["node_modules", ".git", "_internal", "design-previews", "vendor", "build", "docs", "netlify", "test", "scripts", "images", "media", ".claude"]);
function walk(dir, ext, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), ext, out); }
    else if (ext.some((x) => e.name.endsWith(x))) out.push(path.relative(ROOT, path.join(dir, e.name)));
  }
  return out;
}
const PUBLIC_HTML = walk(ROOT, [".html"]).filter((f) => !/^admin/.test(path.basename(f)));
const PUBLIC_JS = walk(ROOT, [".js"]).filter((f) => !/^admin/.test(path.basename(f)));

// Functions that build pages or messages a customer receives (booking confirmation, waitlist
// chamber-ready / confirmed, follow-up text Matthew copies into his own text to a customer).
const CUSTOMER_TEMPLATES = [
  "netlify/functions/_lib/email.js",
  "netlify/functions/_lib/followup.js",
  "netlify/functions/waitlist-confirm.js",
  "netlify/functions/booking-submit.js",
];

function offenders(files, re) {
  const hits = [];
  for (const f of files) {
    read(f).split("\n").forEach((line, i) => { if (re.test(line)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 160)}`); });
  }
  return hits;
}

test("no public page or public script contains a Stripe/checkout payment URL", () => {
  assert.ok(PUBLIC_HTML.includes("book.html") && PUBLIC_HTML.includes("thank-you.html"), "book and thank-you are scanned");
  assert.deepEqual(offenders([...PUBLIC_HTML, ...PUBLIC_JS], PAYMENT_URL), []);
});

test("no public page or public script tells a customer to pay online (pay now / payment link / secure payment)", () => {
  assert.deepEqual(offenders([...PUBLIC_HTML, ...PUBLIC_JS], PAY_ONLINE_WORDS), []);
});

test("customer email/SMS templates and confirmation pages contain no payment URL", () => {
  assert.deepEqual(offenders(CUSTOMER_TEMPLATES, PAYMENT_URL), []);
});

test("customer email/SMS templates and confirmation pages carry no pay-online instruction", () => {
  assert.deepEqual(offenders(CUSTOMER_TEMPLATES, PAY_ONLINE_WORDS), []);
});

test("booking and confirmation flow never reads the stored Stripe payment links", () => {
  const flow = ["book.html", "thank-you.html", ...CUSTOMER_TEMPLATES];
  assert.deepEqual(offenders(flow, /getPaymentLinks|paymentLinks|stripePaymentUrl|stripePaymentLinkId/), []);
  // The public pricing endpoint returns rates only.
  assert.doesNotMatch(read("netlify/functions/pricing-public.js"), /PaymentLinks|links/);
});

test("rendered customer emails (booking confirmation, chamber available, waitlist, confirmed) contain no payment URL", async () => {
  const Module = require("module");
  const sent = [];
  const origLoad = Module._load;
  // Capture outgoing mail without touching Resend or the network.
  Module._load = function (request, parent, isMain) {
    if (request === "resend" || request === "./sms") {
      if (request === "resend") return { Resend: class { constructor() { this.emails = { send: async (p) => { sent.push(p); return { data: { id: "captured" }, error: null }; } }; } } };
      const real = origLoad.call(this, request, parent, isMain);
      return { ...real, sendSms: async () => ({ ok: true }) };
    }
    return origLoad.call(this, request, parent, isMain);
  };
  const prevKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = "test-not-a-real-key";
  let email;
  try {
    delete require.cache[require.resolve("../netlify/functions/_lib/email.js")];
    email = require("../netlify/functions/_lib/email.js");
  } finally {
    Module._load = origLoad;
  }
  try {
    const booking = { firstName: "Test", email: "fixture@example.com", chamberStyle: "lying", months: 4, startDate: "2026-12-15", rentalType: "residential" };
    const entry = { id: "wl_fixture", name: "Test Fixture", email: "fixture@example.com", confirmToken: "tok", holdExpiresAt: "2026-12-15T20:00:00Z" };
    await email.notifyCustomerBookingConfirmed(booking);
    await email.notifyCustomerChamberAvailable(booking);
    await email.notifyCustomerPendingAvailability(booking);
    await email.notifyCustomerWaitlistAdded(booking);
    await email.notifyWaitlistChamberAvailable(entry, { style: "lying" });
    await email.notifyWaitlistConfirmed(entry, { style: "lying" });
    assert.equal(sent.length, 6, "six customer emails captured");
    for (const m of sent) {
      const body = `${m.html || ""}\n${m.text || ""}`;
      assert.doesNotMatch(body, PAYMENT_URL, `payment URL in "${m.subject}"`);
      assert.doesNotMatch(body, PAY_ONLINE_WORDS, `pay-online wording in "${m.subject}"`);
      for (const href of body.match(/href="([^"]*)"/g) || []) {
        assert.match(href, /^href="(https:\/\/purebaric\.com(\/waitlist-confirm\?[^"]*)?|mailto:hello@purebaric\.com|tel:\+18019010873)"$/, `unexpected link ${href} in "${m.subject}"`);
      }
    }
  } finally {
    if (prevKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = prevKey;
  }
});

test("booking stays a request: /book posts to /api/booking-submit, the step-2 button is 'Request reservation', no payment step", () => {
  const s = read("book.html");
  assert.match(s, /fetch\('\/api\/booking-submit'/);
  assert.match(s, /id="submitBtn">Request reservation/);
  assert.match(s, /This is a reservation request, not an instant booking, and there's no charge today\./);
  // Summary shows nothing due today.
  assert.match(s, /<div class="total"><span>Due today<\/span><span>\$0<\/span><\/div>/);
  // No card / payment form fields anywhere in the booking flow.
  assert.doesNotMatch(s, /autocomplete="cc-|name="card|card-number|cardNumber/i);
});

test("booking-submit response to the customer carries no payment URL or payment-link field", () => {
  const s = read("netlify/functions/booking-submit.js");
  assert.doesNotMatch(s, /paymentUrl|payment_url|paymentLink|stripe/i);
});

test("pixel: appointment_scheduled still fires once, only in the accepted step-2 request branch", () => {
  const s = read("book.html");
  const APPT = "trackPurebaricOai?.('appointment_scheduled')";
  assert.equal(s.split(APPT).length - 1, 1);
  const ok = s.indexOf("}else if(j&&(j.success||j.ok)){");
  const at = s.indexOf(APPT);
  const nextBranch = s.indexOf("pbTrack('booking_request_error',{error_type:'api_rejected'", ok);
  assert.ok(ok > 0 && at > ok && at < nextBranch, "appointment_scheduled is inside the accepted-request branch");
});
