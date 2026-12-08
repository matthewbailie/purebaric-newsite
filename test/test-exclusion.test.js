// Test-exclusion spec, Phase A (purebaric-team/product/test-exclusion/spec.md, R1-R8, R11-R13).
// Test runs (?pbtest=1, ?internal=1 / pb_internal, any non-production host) load no tags, send no
// events, mark every record they create, and never count in any portal number.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const Module = require("module");

const ROOT = path.join(__dirname, "..");
const FN = path.join(ROOT, "netlify", "functions");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const IL = require("../netlify/functions/_lib/internal-lead");
const adminUtils = require("../admin-utils");
const realAnalytics = require("../netlify/functions/_lib/analytics");

// ───────── shared harness ─────────
function loadWithStubs(handlerFile, stubs) {
  const resolved = {};
  for (const [rel, impl] of Object.entries(stubs)) resolved[path.join(FN, rel.endsWith(".js") ? rel : rel + ".js")] = impl;
  const orig = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (parent && parent.filename) {
      let full = path.resolve(path.dirname(parent.filename), req);
      if (!full.endsWith(".js") && !full.endsWith(".json")) full += ".js";
      if (resolved[full]) return resolved[full];
    }
    return orig.call(this, req, parent, ...rest);
  };
  try { const file = path.join(FN, handlerFile); delete require.cache[file]; return require(file); }
  finally { Module._load = orig; }
}
const PROD = "purebaric.com";
const PREVIEW = "deploy-preview-47--purebaric.netlify.app";
const form = (obj, host = PROD) => ({ httpMethod: "POST", headers: { "content-type": "application/x-www-form-urlencoded", host }, body: new URLSearchParams(obj).toString() });

function storage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), dump: () => Object.fromEntries(m) };
}
const TAG_HOST = /googletagmanager|google-analytics|doubleclick|google\.com\/ccm|googleadservices|facebook|fbcdn|openai\.com/i;

// A fake browser page: the inline head gate, then the site's own tag scripts, with every network
// attempt (script src, fetch, sendBeacon, XHR, image pixel) logged like a route log.
const PIXEL_ID = "FSp642dhgNjrbx37b1BUvk";
function headGate(file) {
  const html = read(file);
  const i = html.indexOf('oaiq("init",{pixelId:"' + PIXEL_ID + '"})');
  const start = html.lastIndexOf("<script>", i);
  const end = html.indexOf("</script>", i);
  return html.slice(start + "<script>".length, end);
}
function page({ file = "index.html", search = "", host = PROD, pathname = "/", nav = {}, win = {}, local = {}, session = {}, scripts = null, sessionStore, localStore } = {}) {
  const requests = [];
  const log = (url) => { if (url) requests.push(String(url)); };
  const mkEl = (tag) => {
    const el = { tag };
    let src = "";
    Object.defineProperty(el, "src", { get: () => src, set: (v) => { src = v; log(v); }, enumerable: true });
    return el;
  };
  const document = {
    referrer: "",
    createElement: (t) => mkEl(t),
    getElementsByTagName: () => [{ parentNode: { insertBefore: () => {} } }],
    head: { appendChild: () => {} },
    documentElement: { scrollHeight: 4000, clientHeight: 800, clientWidth: 1280, scrollTop: 0 },
    body: { scrollHeight: 4000 },
    addEventListener() {},
  };
  const window = {
    navigator: { ...nav, sendBeacon: (u) => { log(u); return true; } },
    localStorage: localStore || storage(local),
    sessionStorage: sessionStore || storage(session),
    location: { search, pathname, hostname: host },
    innerWidth: 1280, innerHeight: 800, pageYOffset: 0,
    addEventListener() {},
    document,
    fetch: (u) => { log(u); return Promise.resolve({ ok: true, json: async () => ({}) }); },
    XMLHttpRequest: function () { this.open = (m, u) => log(u); this.send = () => {}; this.setRequestHeader = () => {}; },
    Image: function () { return mkEl("img"); },
    setTimeout: (fn) => { try { fn(); } catch (e) {} return 1; },
    clearTimeout() {},
    crypto: { randomUUID: () => "uuid" },
    ...win,
  };
  window.window = window;
  const ctx = vm.createContext(window);
  Object.assign(ctx, { URLSearchParams, URL, JSON, Date, Math, Promise, String, Array, Object, Uint8Array, Error, RegExp });
  vm.runInContext(headGate(file), ctx);
  const list = scripts || ["pb-metrics.js", "pb-oai.js"];
  for (const s of list) vm.runInContext(read(s), ctx);
  return { window: ctx, requests, tagRequests: () => requests.filter((u) => TAG_HOST.test(u)) };
}

// Pages that carry the pixel snippet = every public page (same walk as oai-pixel.test.js).
const SKIP_DIRS = new Set(["node_modules", ".git", "_internal", "design-previews", "vendor", "build", "docs", "experiences", "netlify", "test", "scripts", "images", "media", ".claude"]);
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out); }
    else if (e.name.endsWith(".html")) out.push(path.relative(ROOT, path.join(dir, e.name)));
  }
  return out;
}
const PUBLIC = walk(ROOT).filter((f) => !/^admin/.test(path.basename(f)));
const pathOf = (f) => "/" + f.replace(/index\.html$/, "").replace(/\.html$/, "");

// Every tracking entry point a page could hit, including a form submit's own calls.
function fireEverything(w) {
  const data = new URLSearchParams();
  if (typeof w.appendPurebaricLeadSource === "function") w.appendPurebaricLeadSource(data, { name: "Jane Doe", email: "jane@example.com" });
  for (const ev of ["page_view", "scroll_depth", "booking_form_start", "booking_step1_save", "service_area_check", "pz_check", "contact_click", "generate_lead", "waitlist_join", "contact_submit", "booking_thank_you"]) {
    if (typeof w.trackPurebaricEvent === "function") w.trackPurebaricEvent(ev, { a: 1 });
  }
  if (typeof w.gtag === "function") { w.gtag("event", "conversion", { send_to: "AW-1" }); w.gtag("config", "G-Q1X04YRWP1"); }
  if (typeof w.trackPurebaricMeta === "function") for (const ev of ["Lead", "InitiateCheckout", "CompleteRegistration", "Subscribe", "Contact"]) w.trackPurebaricMeta(ev, { value: 1 });
  if (typeof w.fbq === "function") w.fbq("track", "Lead");
  if (typeof w.trackPurebaricOai === "function") { w.trackPurebaricOai("lead_created"); w.trackPurebaricOai("appointment_scheduled"); }
  if (typeof w.oaiq === "function") w.oaiq("measure", "lead_created", { type: "customer_action" }, { event_id: "e" });
  return data;
}

// ───────── R1 ─────────
test("test-run flag: pbtest, internal and non-production host all read as a test run; pbtest=0 clears", () => {
  const session = storage();
  const a = page({ file: "book.html", search: "?pbtest=1", pathname: "/book", sessionStore: session });
  assert.equal(a.window.PBMetrics.isTestRun(), true);
  assert.equal(a.window.PBMetrics.testRunReason(), "pbtest");
  assert.equal(a.window.PBMetrics.isBlocked(), true);
  assert.equal(a.window.PBMetrics.blockReason(), "test");
  assert.equal(session.getItem("pb_test"), "1");
  assert.equal(session.getItem("pb_internal"), "1");
  // Same tab, next page with no query: still a test run (G/W/T: /book?pbtest=1 then /thank-you).
  const b = page({ file: "thank-you.html", pathname: "/thank-you", sessionStore: session });
  assert.equal(b.window.PBMetrics.isBlocked(), true);
  assert.equal(b.window.PBMetrics.blockReason(), "test");
  // ?internal=1 (device flag) and a stored pb_internal are test runs too.
  const c = page({ search: "?internal=1" });
  assert.equal(c.window.PBMetrics.isTestRun(), true);
  assert.equal(c.window.PBMetrics.testRunReason(), "internal_flag");
  assert.equal(c.window.PBMetrics.isBlocked(), true);
  assert.equal(page({ local: { pb_internal: "1" } }).window.PBMetrics.isTestRun(), true);
  // Any host but purebaric.com / www.purebaric.com.
  for (const host of [PREVIEW, "localhost", "127.0.0.1", "purebaric.netlify.app", "6abb2b2513aba09000732640--purebaric.netlify.app"]) {
    const p = page({ host });
    assert.equal(p.window.PBMetrics.testRunReason(), "host", host);
    assert.equal(p.window.PBMetrics.blockReason(), "test", host);
  }
  for (const host of ["purebaric.com", "www.purebaric.com"]) assert.equal(page({ host }).window.PBMetrics.isTestRun(), false, host);
  // ?pbtest=0 clears the tab flag; the next page on production is a real visit again.
  const d = page({ search: "?pbtest=0", sessionStore: session });
  assert.equal(session.getItem("pb_test"), null);
  assert.equal(session.getItem("pb_internal"), null);
  assert.equal(d.window.PBMetrics.isTestRun(), false);
  assert.equal(d.window.PBMetrics.isBlocked(), false);
  // The flag is session-only: a new tab (fresh sessionStorage) is real.
  assert.equal(page({ local: {} }).window.PBMetrics.isTestRun(), false);
  // Only one copy of the pbtest check is left in the browser code.
  const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const f of ["book-funnel-events.js", "pb-personalize.js"]) assert.doesNotMatch(code(f), /pbtest|pb_test|test_traffic/, f);
});

// ───────── R2 ─────────
test("test run loads zero tag scripts and sends zero events on every public page", () => {
  assert.ok(PUBLIC.length >= 30);
  for (const f of PUBLIC) {
    const html = read(f);
    const scripts = ["pb-metrics.js"].concat(html.includes("/pb-oai.js") ? ["pb-oai.js"] : []);
    const p = page({ file: f, search: "?pbtest=1", pathname: pathOf(f), scripts });
    const data = fireEverything(p.window);
    assert.deepEqual(p.tagRequests(), [], f + ": no request to a tag host");
    assert.equal(p.window.dataLayer.length, 0, f + ": nothing queued for gtag");
    assert.equal(p.window.purebaricAnalyticsLoaded, undefined, f);
    assert.equal(p.window.purebaricMetaLoaded, undefined, f);
    assert.equal(p.window.oaiq.q, undefined, f + ": oaiq is the no-op stub");
    assert.equal(p.window.localStorage.getItem("pb_ft"), null, f + ": no first-touch capture");
    assert.equal(data.get("pb_test"), "1", f + ": a submit carries pb_test");
    assert.equal(data.get("pb_internal"), "1", f + ": a submit carries pb_internal");
    assert.equal(data.get("ls_utm_source"), null);
  }
  // Control: a real visitor on production loads GA4, Meta and the ChatGPT SDK (the harness sees tags).
  const real = page({ file: "book.html", pathname: "/book" });
  assert.ok(real.tagRequests().some((u) => /googletagmanager/.test(u)));
  assert.ok(real.tagRequests().some((u) => /fbevents/.test(u)));
  assert.ok(real.tagRequests().some((u) => /bzrcdn\.openai\.com/.test(u)));
  assert.equal(real.window.PBMetrics.isBlocked(), false);
  // The per-module skip helpers no longer add test_traffic (it is registered in GA4 but no longer sent).
  for (const f of ["pb-metrics.js", "book-funnel-events.js", "pb-personalize.js"]) assert.doesNotMatch(read(f), /test_traffic\s*=\s*1|\.test_traffic\s*=/, f);
});

// ───────── R3 ─────────
test("owner email flips session to blocked and oaiq measure is not called", () => {
  const p = page({ file: "contact.html", pathname: "/contact" });
  assert.equal(p.window.PBMetrics.isBlocked(), false);
  const calls = [];
  p.window.oaiq = function () { calls.push([...arguments]); }; // a loaded SDK
  const data = new URLSearchParams();
  assert.equal(p.window.appendPurebaricLeadSource(data, { name: "Matthew", email: "Matthew.Bailie+try@gmail.com" }), true);
  assert.equal(data.get("pb_internal"), "1");
  assert.equal(p.window.PBMetrics.isBlocked(), true);
  p.window.trackPurebaricOai("lead_created");
  p.window.trackPurebaricOai("appointment_scheduled");
  assert.deepEqual(calls, [], "no oaiq measure after the session flipped");
  // A real visitor (not the owner) still measures exactly once per event.
  const r = page({ file: "contact.html", pathname: "/contact" });
  const realCalls = [];
  r.window.oaiq = function () { realCalls.push([...arguments]); };
  assert.equal(r.window.appendPurebaricLeadSource(new URLSearchParams(), { name: "Jane", email: "jane@example.com" }), false);
  r.window.trackPurebaricOai("lead_created");
  assert.equal(realCalls.length, 1);
  assert.equal(realCalls[0][0], "measure");
});

// ───────── R4 ─────────
function endpointHarness() {
  const saved = [];
  const keep = (kind) => async (d) => { const rec = { id: kind + saved.length, createdAt: new Date().toISOString(), ...d }; saved.push({ kind, rec }); return rec; };
  const notify = { notifyAdminBooking: async () => {}, notifyAdminOutOfArea: async () => {}, notifyAdminSms: async () => {}, notifyAdminWaitlistJoin: async () => {}, send: async () => {}, notifyAdminReview: async () => {}, notifyAdminReviewSms: async () => ({}) };
  const db = new Map();
  const h = {
    booking: loadWithStubs("booking-submit.js", {
      "_lib/storage": {
        getServiceArea: async () => ({ prefixes: ["840"], zips: [] }), getNotifications: async () => ({}), getTwilioConfig: async () => ({}),
        getBooking: async (id) => db.get(id) || null,
        createBooking: async (d) => { const r = await keep("booking")(d); db.set(r.id, r); return r; },
        updateBooking: async (id, patch) => { const b = { ...db.get(id), ...patch, id }; db.set(id, b); return b; },
      },
      "_lib/email": notify,
      "_lib/analytics": { ...realAnalytics, sendBookingLeadSubmitted: async () => ({ sent: false }) },
    }).handler,
    contact: loadWithStubs("contact-submit.js", {
      "_lib/storage": { listContactMessages: async () => [], listManualCustomers: async () => [], listRentals: async () => [], appendLeadHistory: async () => {}, putContactRecord: keep("contact") },
      "_lib/email": notify,
    }).handler,
    waitlist: loadWithStubs("waitlist-join.js", { "_lib/storage": { createWaitlistEntry: keep("waitlist"), addPromoSubscriber: keep("promo-from-waitlist") }, "_lib/email": notify }).handler,
    area: loadWithStubs("area-waitlist.js", { "_lib/storage": { createWaitlistEntry: keep("area") }, "_lib/email": notify }).handler,
    promo: loadWithStubs("promo-join.js", { "_lib/storage": { normalizePromoEmail: (e) => String(e || "").trim().toLowerCase(), addPromoSubscriber: keep("promo") } }).handler,
    review: loadWithStubs("reviews-submit.js", {
      "_lib/storage": { createReview: keep("review"), getNotifications: async () => ({}), getTwilioConfig: async () => ({}) },
      "_lib/email": notify,
      "_lib/notifications": { smsForEvent: () => [], smsNumbersForEvent: () => [], emailsForEvent: () => [] },
    }).handler,
  };
  const bodies = (email) => ({
    booking: { lead_stage: "step1", "first-name": "Jane", "last-name": "Doe", customer_email: email, zip_code: "84043" },
    contact: { name: "Jane Doe", email, message: "Hi" },
    waitlist: { first_name: "Jane", last_name: "Doe", email },
    area: { name: "Jane Doe", phone: "8015550100", zip: "84043", email },
    promo: { email, source: "homepage" },
    review: { firstName: "Jane", lastInitial: "D", text: "Great", stars: "5" },
  });
  return { h, saved, bodies };
}

test("each public endpoint stores internal:true with source for pbtest, internal flag, owner email and preview host", async () => {
  const { h, saved, bodies } = endpointHarness();
  const cases = [
    { label: "real visitor", email: "jane@example.com", extra: {}, host: PROD, want: { internal: false, internalSource: "" } },
    { label: "pbtest", email: "jane@example.com", extra: { pb_test: "1", pb_internal: "1" }, host: PROD, want: { internal: true, internalSource: "pbtest" } },
    { label: "internal flag", email: "jane@example.com", extra: { pb_internal: "1" }, host: PROD, want: { internal: true, internalSource: "internal_flag" } },
    { label: "owner email", email: "matthew.bailie+try@gmail.com", extra: {}, host: PROD, want: { internal: true, internalSource: "owner_email" } },
    { label: "preview host", email: "jane@example.com", extra: { pb_internal: "1" }, host: PREVIEW, want: { internal: true, internalSource: "host" } },
    { label: "preview host, no browser flag", email: "jane@example.com", extra: {}, host: PREVIEW, want: { internal: true, internalSource: "host" } },
    { label: "www host is production", email: "jane@example.com", extra: {}, host: "www.purebaric.com", want: { internal: false, internalSource: "" } },
  ];
  for (const c of cases) {
    for (const [kind, body] of Object.entries(bodies(c.email))) {
      if (kind === "review" && c.label === "owner email") continue; // the review form has no email field
      saved.length = 0;
      const r = await h[kind](form({ ...body, ...c.extra }, c.host));
      assert.equal(r.statusCode, 200, `${kind} / ${c.label}: ${r.body}`);
      const rec = saved.find((s) => s.kind === kind || (kind === "area" && s.kind === "area")).rec;
      assert.equal(rec.internal, c.want.internal, `${kind} / ${c.label}`);
      assert.equal(rec.internalSource, c.want.internalSource, `${kind} / ${c.label}`);
    }
  }
  // The new marker is no personal data: only a fixed source code.
  assert.deepEqual(IL.INTERNAL_SOURCES, ["pbtest", "internal_flag", "owner_email", "host", "admin"]);
  // promo-join and reviews-submit now persist the marker through storage.
  const storageSrc = read("netlify/functions/_lib/storage.js");
  assert.match(storageSrc, /internal: data\.internal === true/);
  assert.match(storageSrc, /rec\.internalSource = internal \?/);
});

// ───────── R5 ─────────
test("TEST Foo with a normal email and no flag is stored internal:false; Testa, Celeste, Contest and test.smith@ are not flagged", async () => {
  const { h, saved } = endpointHarness();
  for (const [name, email] of [["TEST Foo", "foo@example.com"], ["Celeste Testa", "celeste@contest.com"], ["Contest Winner", "win@example.com"], ["Dr Test", "test.smith@example.com"], ["Jane", "qa.test@example.com"]]) {
    saved.length = 0;
    const [first, ...rest] = name.split(" ");
    await h.booking(form({ lead_stage: "step1", "first-name": first, "last-name": rest.join(" "), customer_email: email, zip_code: "84043" }));
    await h.contact(form({ name, email, message: "Hi" }));
    await h.waitlist(form({ first_name: first, last_name: rest.join(" "), email }));
    for (const s of saved) assert.equal(s.rec.internal, false, `${s.kind}: ${name} <${email}>`);
    assert.equal(IL.isInternalLead({ name, email }), false, name);
    assert.equal(adminUtils.isInternalLead({ name, email }), false, name);
  }
  // The owner's own Gmail (any dot/+tag form) still auto-flags.
  for (const email of ["matthewbailie@gmail.com", "Matthew.Bailie+test-weekly@gmail.com", "m.a.t.t.h.e.w.bailie@gmail.com"]) {
    assert.equal(IL.isInternalLead({ email }), true, email);
    assert.equal(adminUtils.isInternalLead({ email }), true, email);
  }
  assert.equal(IL.isInternalLead({ email: "matthewbailie@yahoo.com" }), false);
  // No substring rule left on any write path or in the browser.
  for (const f of ["netlify/functions/_lib/lead-source.js", "pb-metrics.js"]) {
    const src = read(f);
    assert.doesNotMatch(src, /\\btest\\b/, f);
    assert.doesNotMatch(src, /\[\._\+\\-\]\)test/, f);
  }
  // Browser: a TEST name no longer flags the form or switches tracking off.
  const p = page({ file: "book.html", pathname: "/book" });
  const data = new URLSearchParams();
  assert.equal(p.window.appendPurebaricLeadSource(data, { firstName: "TEST", lastName: "Foo", email: "test.smith@example.com" }), false);
  assert.equal(data.get("pb_internal"), null);
  assert.equal(p.window.PBMetrics.isBlocked(), false);
});

// ───────── R6 ─────────
test("old row with no flag keeps today's result; new row with no flag is real; possible-test never changes a count", () => {
  const before = "2026-12-01T17:00:00.000Z", after = "2026-12-10T17:00:00.000Z";
  assert.ok(Date.parse(before) < Date.parse(IL.TEST_RULE_RELEASE_AT) && Date.parse(after) > Date.parse(IL.TEST_RULE_RELEASE_AT));
  assert.equal(IL.TEST_RULE_RELEASE_AT, adminUtils.TEST_RULE_RELEASE_AT, "browser and server share the release time");
  const rows = [
    // [record, isStoredInternalLead, isPossibleTest]
    [{ firstName: "TEST", lastName: "Weekly", email: "a@example.com", createdAt: before }, true, true],
    [{ name: "Jane", email: "qa.test@example.com", createdAt: before }, true, true],
    [{ name: "Jane Doe", email: "jane@example.com", createdAt: before }, false, false],
    [{ firstName: "TEST", lastName: "Foo", email: "a@example.com", createdAt: after }, false, true],
    [{ name: "Jane Doe", email: "jane@example.com", createdAt: after }, false, false],
    [{ name: "Matthew", email: "matthewbailie@gmail.com", createdAt: after }, false, true], // no flag after release: counts (the write path always stores one)
    [{ firstName: "TEST", email: "a@example.com", createdAt: after, internal: false }, false, true],
    [{ firstName: "TEST", email: "a@example.com", createdAt: after, internal: false, internalSource: "admin" }, false, false],
    [{ firstName: "Jane", email: "j@example.com", createdAt: before, internal: true, internalSource: "pbtest" }, true, false],
    [{ firstName: "Jane", email: "j@example.com", createdAt: after, internal: true, internalSource: "admin" }, true, false],
    [{ firstName: "TEST", lastName: "Run", email: "a@b.com" }, true, true], // no date: treated as old
    [{ name: "Celeste Testa", email: "celeste@contest.com", createdAt: before }, false, false],
    [{ kind: "contact", name: "TEST Lead", email: "x@example.com", at: before }, true, true], // constellation's normalized row
    [{ kind: "contact", name: "TEST Lead", email: "x@example.com", at: after }, false, true],
  ];
  for (const [rec, stored, possible] of rows) {
    assert.equal(IL.isStoredInternalLead(rec), stored, "server stored: " + JSON.stringify(rec));
    assert.equal(adminUtils.isStoredInternalLead(rec), stored, "browser stored: " + JSON.stringify(rec));
    assert.equal(IL.isPossibleTest(rec), possible, "server possible: " + JSON.stringify(rec));
    assert.equal(adminUtils.isPossibleTest(rec), possible, "browser possible: " + JSON.stringify(rec));
  }
  // "Possible test" rows count: Home cards use isStoredInternalLead only.
  const today = "2026-12-10";
  const real = { id: "r", status: "new", email: "r@example.com", firstName: "Jane", createdAt: after };
  const possible = { id: "p", status: "new", email: "p@example.com", firstName: "TEST", lastName: "Foo", createdAt: after, internal: false };
  assert.equal(adminUtils.isPossibleTest(possible), true);
  assert.equal(adminUtils.homeCounts({ bookings: [real, possible], today }).newBookings, 2);
  const C = require("../netlify/functions/_lib/constellation");
  assert.equal(C.leadRecords({ bookings: [real, possible] }).length, 2);
});

// ───────── R7 / R13e ─────────
const NOW = Date.parse("2026-12-16T18:00:00-07:00");
const D = (day, hm = "12:00") => new Date(`${day}T${hm}:00-07:00`).toISOString();
function realStores() {
  return {
    bookings: [
      { id: "b1", status: "new", bookingMode: "request", firstName: "Ana", lastName: "Ruiz", email: "ana@example.com", zip: "84043", createdAt: D("2026-12-14"), internal: false, internalSource: "" },
      { id: "b2", status: "lead", bookingMode: "lead", firstName: "Bo", email: "bo@example.com", createdAt: D("2026-12-10"), internal: false },
      { id: "b3", status: "converted", bookingMode: "book", firstName: "Cy", email: "cy@example.com", startDate: "2026-12-20", endDate: "2027-01-19", createdAt: D("2026-11-20"), internal: false },
      { id: "b4", status: "approved", bookingMode: "book", chamberStyle: "sitting", firstName: "Di", email: "di@example.com", startDate: "2026-12-28", endDate: "2027-01-27", createdAt: D("2026-12-15"), internal: false },
      { id: "b5", status: "new", firstName: "Old", lastName: "Row", email: "old@example.com", createdAt: D("2026-11-01") },
      { id: "b6", status: "new", firstName: "Out", email: "out@example.com", outOfArea: true, createdAt: D("2026-12-12"), internal: false },
    ],
    waitlist: [
      { id: "w1", status: "queued", name: "Ed", email: "ed@example.com", createdAt: D("2026-12-02"), internal: false },
      { id: "w2", status: "hold", name: "Flo", email: "flo@example.com", createdAt: D("2026-12-03"), internal: false },
      { id: "w3", status: "queued", name: "Gus", email: "gus@example.com", createdAt: D("2026-12-12"), internal: false },
    ],
    contacts: [
      { id: "c1", status: "active", name: "Hal", email: "hal@example.com", message: "x", createdAt: D("2026-12-14"), firstContactAt: D("2026-12-14"), followUpOn: "2026-12-14", internal: false },
      { id: "c2", status: "archived", name: "Ivy", email: "ivy@example.com", message: "x", createdAt: D("2026-12-01"), firstContactAt: D("2026-12-01"), internal: false },
    ],
    customers: [{ id: "cu1", name: "Jo", email: "jo@example.com", tags: ["lead"], createdAt: D("2026-12-13") }],
    reviews: [{ id: "r1", status: "pending", firstName: "Kim", createdAt: D("2026-12-11"), internal: false }, { id: "r2", status: "published", firstName: "Lu", createdAt: D("2026-12-01") }],
    rentals: [{ id: "rt1", status: "scheduled", chamberId: "ch1", startDate: "2026-12-20", endDate: "2027-01-19", monthlyRate: 579, renter: { email: "cy@example.com" } }],
  };
}
// One test record in every store, as a ?pbtest=1 run (or a preview) would now write it.
function withTestRecords(s) {
  const t = { internal: true, internalSource: "pbtest" };
  return {
    ...s,
    bookings: s.bookings.concat([
      { id: "tb1", status: "new", bookingMode: "request", firstName: "TEST", lastName: "Weekly", email: "matthewbailie+test-weekly@gmail.com", zip: "84043", createdAt: D("2026-12-14"), ...t },
      { id: "tb2", status: "lead", bookingMode: "lead", firstName: "Jane", email: "qa@example.com", createdAt: D("2026-12-09"), ...t },
      { id: "tb3", status: "approved", bookingMode: "book", chamberStyle: "sitting", firstName: "Pat", email: "pat@example.com", startDate: "2026-12-29", endDate: "2027-01-28", createdAt: D("2026-12-15"), internal: true, internalSource: "host" },
      { id: "tb4", status: "converted", bookingMode: "request", firstName: "Q", email: "q@example.com", createdAt: D("2026-12-01"), ...t },
    ]),
    waitlist: s.waitlist.concat([
      { id: "tw1", status: "queued", name: "Test Q", email: "tq@example.com", createdAt: D("2026-12-01"), ...t },
      { id: "tw2", status: "hold", name: "Test H", email: "th@example.com", createdAt: D("2026-12-05"), internal: true, internalSource: "internal_flag" },
    ]),
    contacts: s.contacts.concat([{ id: "tc1", status: "active", name: "Owner", email: "matthewbailie@gmail.com", message: "x", createdAt: D("2026-12-14"), firstContactAt: D("2026-12-14"), followUpOn: "2026-12-14", internal: true, internalSource: "owner_email" }]),
    customers: s.customers.concat([{ id: "tcu1", name: "Test Card", email: "tcard@example.com", tags: ["lead"], createdAt: D("2026-12-13"), internal: true }]),
    reviews: s.reviews.concat([{ id: "tr1", status: "pending", firstName: "Test", createdAt: D("2026-12-11"), ...t }]),
  };
}
function everyPortalNumber(s) {
  const C = require("../netlify/functions/_lib/constellation");
  const Okr = require("../netlify/functions/_lib/okr-tree");
  const CL = require("../netlify/functions/_lib/campaign-leads");
  const L = require("../netlify/functions/_lib/leads");
  const M = require("../dashboard-metrics");
  const delivery = require("../netlify/functions/_lib/delivery");
  const config = JSON.parse(JSON.stringify(require("../netlify/functions/_data/metrics-config.json")));
  const today = "2026-12-16";
  const out = {};
  out.home = adminUtils.homeCounts({ bookings: s.bookings, waitlist: s.waitlist, reviews: s.reviews, today });
  const q = adminUtils.waitlistQueue(s.waitlist);
  out.queue = { total: q.total, positions: [...q.positions.entries()] };
  out.unfinished = adminUtils.unfinishedStep1Leads(s.bookings, NOW).count;
  const o = M.overview({ rentals: s.rentals, bookings: s.bookings, chambers: [{ id: "ch1", status: "active" }], today });
  out.dashboard = o;
  const leads = s.contacts.map((r) => L.normalizeLead(r));
  out.leads = { counts: L.viewCounts(leads), due: L.dueCount(leads, today) };
  const ALeads = require("../admin-leads.js");
  if (ALeads && typeof ALeads.counts === "function") out.leadsPanel = ALeads.counts(leads);
  out.holds = delivery.holdsFrom(s.bookings);
  for (const period of ["week", "month", "quarter"]) {
    const input = { period, nowMs: NOW, subs: [], stripe: { configured: false }, machines: [], config, ga: { ok: false, reason: "x" }, ...s };
    const report = C.buildReport(input);
    const tree = Okr.buildTree({ report, input, portalOk: true });
    out["okr_" + period] = JSON.parse(JSON.stringify({ report, tree }, (k, v) => (k === "lastUpdated" || k === "generatedAt" || k === "readMs" ? undefined : v)));
  }
  out.weeklyRealLeads = C.weeklyRealLeadCount ? C.weeklyRealLeadCount({ ...s }, NOW) : null;
  const camp = CL.buildCampaignReport({ ...s, config, campaigns: [], nowMs: NOW, from: "2026-12-01", to: "2026-12-16", subs: [], stripe: { configured: false } });
  delete camp.internal; // the count of excluded test leads (a footnote), the one number that should move
  out.campaigns = JSON.parse(JSON.stringify(camp));
  return out;
}
const R7_NAME = "adding one test record to every store changes no Home card, dashboard figure, OKR row, KPI, lead count or queue position";
test(R7_NAME, () => {
  const base = realStores();
  const a = everyPortalNumber(base);
  const b = everyPortalNumber(withTestRecords(base));
  for (const k of Object.keys(a)) assert.deepEqual(b[k], a[k], k);
  // Sanity: the fixture really has numbers to move.
  assert.equal(a.home.newBookings, 4); // b1, b2 (step-1 lead), b5 (old real row), b6
  assert.equal(a.home.queued, 3);
  assert.equal(a.home.pendingReviews, 1);
  assert.equal(a.queue.total, 2);
  assert.deepEqual(a.queue.positions, [["w1", 1], ["w3", 2]]);
});

test("registry: every portal file that reads bookings, waitlist, contacts, customers or reviews is in METRIC_SURFACES, and every metric reads the one rule", () => {
  const { METRIC_SURFACES } = require("../netlify/functions/_lib/metric-surfaces");
  const byFile = new Map(METRIC_SURFACES.map((m) => [m.file, m]));
  const STORE_READ = /listBookings|listWaitlist|listContactMessages|listManualCustomers|listReviews|listPromoSubscribers|_bookings|_waitlist|_reviews|_contacts|STORES\.(bookings|waitlist|contacts|reviews|customers|promoList)|\bbookings\b|\bwaitlist\b|\bcontacts\b|\breviews\b|\bcustomers\b/;
  const files = [
    ...fs.readdirSync(ROOT).filter((f) => /^(admin|dashboard).*\.(js|html)$/.test(f)),
    ...fs.readdirSync(FN).filter((f) => /^admin.*\.js$/.test(f)).map((f) => "netlify/functions/" + f),
    ...fs.readdirSync(path.join(FN, "_lib")).filter((f) => f.endsWith(".js")).map((f) => "netlify/functions/_lib/" + f),
  ];
  const missing = files.filter((f) => STORE_READ.test(read(f)) && !byFile.has(f));
  assert.deepEqual(missing, [], "add these to netlify/functions/_lib/metric-surfaces.js");
  const RULE = /isStoredInternalLead|homeCounts|waitlistQueue|isTestRecord|isInternal\(|leadRecords|viewCounts|!l\.internal|buildReport|buildCampaignReport/;
  for (const m of METRIC_SURFACES) {
    assert.ok(fs.existsSync(path.join(ROOT, m.file)), m.file + " exists");
    assert.ok(["metric", "list", "write"].includes(m.kind), m.file);
    if (m.kind === "metric") {
      assert.ok(m.fns && m.fns.length, m.file + " names its functions");
      assert.match(read(m.file), RULE, m.file + " reads the one rule");
    } else assert.ok(m.why, m.file + " says why it is not a metric");
  }
  // The Home cards and queue in admin.html read the shared helpers, not raw filters.
  const html = read("admin.html");
  assert.match(html, /PurebaricAdminUtils\.homeCounts\(/);
  assert.match(html, /PurebaricAdminUtils\.waitlistQueue\(_waitlist\)/);
  assert.doesNotMatch(html, /_waitlist\.filter\(w => w\.status === 'queued' \|\| w\.status === 'hold'\)\.length/);
  assert.doesNotMatch(html, /_bookings\.filter\(b => b\.status === 'new' \|\| b\.status === 'lead'\)\.length/);
});

// ───────── R8 ─────────
test("GA4 report bodies carry the host and test_traffic filters", async () => {
  const ga = require("../netlify/functions/_lib/ga-traffic");
  const gaOkr = require("../netlify/functions/_lib/ga-okr");
  const bodies = [];
  const fetchFn = async (url, opts) => {
    if (/oauth2/.test(url)) return { ok: true, json: async () => ({ access_token: "t" }) };
    if (/metadata/.test(url)) return { ok: true, json: async () => ({ dimensions: ["customEvent:percent", "customEvent:page_path", "customEvent:device", "customEvent:variant"].map((apiName) => ({ apiName })), metrics: [{ apiName: "advertiserAdCost" }] }) };
    bodies.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({ rows: [] }) };
  };
  const crypto = require("crypto");
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 1024, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const sa = { client_email: "x@y.iam.gserviceaccount.com", private_key: privateKey };
  await ga.fetchDaily(sa, "555169638", 2026, fetchFn);
  await ga.fetchPagesDaily(sa, "555169638", 2026, fetchFn);
  await ga.fetchFunnel(sa, "555169638", 2026, fetchFn);
  const r = await gaOkr.fetchOkrGa({ sa, propertyId: "555169638", from: "2026-12-01", to: "2026-12-07", paidCampaigns: ["30d_home_v1"], fetchFn, nowMs: Date.parse("2026-12-08T12:00:00-07:00") });
  assert.equal(r.ok, true, r.reason);
  assert.ok(bodies.length >= 10, "every report was captured: " + bodies.length);
  const has = (b, pred) => JSON.stringify(b.dimensionFilter || {}).includes(pred);
  for (const b of bodies) {
    const isCost = (b.metrics || []).some((m) => m.name === "advertiserAdCost");
    if (isCost) { assert.ok(!has(b, "hostName"), "Google Ads cost is spend, not traffic: left unfiltered"); continue; }
    const exprs = b.dimensionFilter.andGroup.expressions;
    assert.deepEqual(exprs[0], { filter: { fieldName: "hostName", inListFilter: { values: ["purebaric.com", "www.purebaric.com", "(not set)"] } } });
    assert.deepEqual(exprs[1], { notExpression: { filter: { fieldName: "customEvent:test_traffic", stringFilter: { matchType: "EXACT", value: "1" } } } });
    assert.deepEqual(exprs[2], { notExpression: { filter: { fieldName: "pagePathPlusQueryString", stringFilter: { matchType: "CONTAINS", value: "pbtest=1" } } } });
  }
  // A report's own filter is kept, AND-ed after the exclusions.
  const funnel = bodies.find((b) => (b.dimensions || []).some((d) => d.name === "eventName") && JSON.stringify(b).includes("/book") && (b.dimensions || []).length === 3);
  assert.ok(funnel && funnel.dimensionFilter.andGroup.expressions.length === 4);
  // The OKR request builder stays pure; the filters are added once, in runReport.
  const raw = gaOkr.okrRequests({ from: "2026-12-01", to: "2026-12-07" });
  assert.ok(!JSON.stringify(raw).includes("hostName"));
  assert.ok(JSON.stringify(ga.withTestExclusion(raw.events)).includes("customEvent:test_traffic"));
});

// ───────── R11 ─────────
test("converting a test-flagged booking returns 409 and creates no rental", async () => {
  const bookings = new Map([
    ["tb", { id: "tb", status: "new", firstName: "TEST", lastName: "Weekly", email: "t@example.com", createdAt: D("2026-12-14"), internal: true, internalSource: "pbtest" }],
    ["old", { id: "old", status: "new", firstName: "TEST", lastName: "Old", email: "o@example.com", createdAt: D("2026-11-20") }], // grandfathered test
    ["rb", { id: "rb", status: "new", firstName: "Ana", email: "ana@example.com", createdAt: D("2026-12-14"), internal: false }],
  ]);
  const waitlist = new Map([["tw", { id: "tw", status: "queued", name: "W", email: "w@example.com", internal: true, internalSource: "host" }], ["rw", { id: "rw", status: "queued", name: "R", email: "r@example.com", internal: false }]]);
  const contacts = new Map([["tl", { id: "tl", status: "active", name: "Owner", email: "matthewbailie@gmail.com", createdAt: D("2026-12-14"), internal: true, internalSource: "owner_email" }]]);
  const rentals = [];
  const updates = [];
  const blobStore = (map) => ({ get: async (id) => map.get(id) || null, delete: async () => {} });
  const storageStub = {
    STORES: { waitlist: "waitlist", bookings: "bookings", chambers: "chambers" },
    store: (name) => blobStore(name === "waitlist" ? waitlist : name === "bookings" ? bookings : new Map()),
    listRentals: async () => rentals, createRental: async (d) => { const r = { id: "rt" + rentals.length, ...d }; rentals.push(r); return r; },
    updateRental: async () => null, findRentalConflict: async () => null,
    listBookings: async () => [...bookings.values()], getBooking: async (id) => bookings.get(id) || null,
    updateBooking: async (id, patch) => { updates.push([id, patch]); const b = { ...bookings.get(id), ...patch }; bookings.set(id, b); return b; },
    getRental: async (id) => rentals.find((r) => r.id === id) || null,
    getContactRecord: async (id) => contacts.get(id) || null, putContactRecord: async () => {}, appendLeadHistory: async () => {},
    createBooking: async () => ({}), listWaitlist: async () => [...waitlist.values()],
    updateWaitlistEntry: async (id, patch) => { updates.push([id, patch]); return { ...waitlist.get(id), ...patch }; },
    getTwilioConfig: async () => ({}),
  };
  const adminStub = { requireAuth: async () => null, parseBody: (e) => JSON.parse(e.body || "{}"), json: (statusCode, body) => ({ statusCode, body }),
    parsePathSegments: (e, base) => { const parts = e.path.split("/").filter(Boolean); const i = parts.indexOf(base); return { id: parts[i + 1] || null, action: parts[i + 2] || null }; } };
  const sent = [];
  const stubs = { "_lib/storage": storageStub, "_lib/admin": adminStub, "_lib/stripe-billing-job": { isStale: async () => false, runBillingSync: async () => {} },
    "_lib/analytics": { sendRentalConfirmed: async () => { sent.push(1); return { sent: true }; } }, "_lib/email": { notifyArchivedBulk: async () => {}, notifyWaitlistChamberAvailable: async () => {}, waitlistHoldSmsText: () => "" } };
  const rentalsH = loadWithStubs("admin-rentals.js", stubs).handler;
  const bookingsH = loadWithStubs("admin-bookings.js", stubs).handler;
  const waitlistH = loadWithStubs("admin-waitlist.js", stubs).handler;
  const req = (method, p, body) => ({ httpMethod: method, path: p, headers: {}, body: JSON.stringify(body || {}), queryStringParameters: {} });
  const rental = { chamberId: "ch1", startDate: "2026-12-20", endDate: "2027-01-19", "renter-name": "X", "renter-email": "t@example.com" };

  for (const src of [{ sourceBookingId: "tb" }, { sourceBookingId: "old" }, { sourceWaitlistId: "tw" }, { sourceLeadId: "tl" }]) {
    const r = await rentalsH(req("POST", "/api/admin/rentals", { ...rental, ...src }));
    assert.equal(r.statusCode, 409, JSON.stringify(src));
    assert.equal(r.body.error, "test_record");
    assert.equal(r.body.message, "This is marked as a test, so it can't become a rental. Tap Not a test first if it's real.");
  }
  assert.equal(rentals.length, 0, "no rental created");
  let r = await bookingsH(req("PATCH", "/api/admin/bookings/tb", { status: "converted", convertedRentalId: "rt-x" }));
  assert.equal(r.statusCode, 409);
  assert.equal(r.body.error, "test_record");
  assert.equal(bookings.get("tb").status, "new");
  assert.deepEqual(sent, [], "no GA4 conversion");
  r = await waitlistH(req("POST", "/api/admin/waitlist/tw/convert", { rentalId: "rt-x" }));
  assert.equal(r.statusCode, 409);
  r = await waitlistH(req("PATCH", "/api/admin/waitlist/tw", { status: "converted" }));
  assert.equal(r.statusCode, 409);
  assert.deepEqual(updates, [], "nothing written");
  // A real request still converts; a rental made by email never auto-links a test request.
  r = await rentalsH(req("POST", "/api/admin/rentals", { ...rental, sourceBookingId: "rb", "renter-email": "ana@example.com" }));
  assert.equal(r.statusCode, 201);
  assert.equal(r.body.linkedBookingId, "rb");
  r = await rentalsH(req("POST", "/api/admin/rentals", { ...rental, "renter-email": "t@example.com" }));
  assert.equal(r.statusCode, 201);
  assert.equal(r.body.linkedBookingId, null, "the test request is not auto-linked");
  r = await waitlistH(req("POST", "/api/admin/waitlist/rw/convert", { rentalId: "rt0" }));
  assert.equal(r.statusCode, 200);
  // The admin rental form sends the convert source with the create, so the server can refuse first.
  const html = read("admin.html");
  assert.match(html, /const \{ id, \.\.\.createData \} = data;/);
  assert.match(html, /name="sourceWaitlistId"/);
  assert.match(html, /sourceWaitlistId: id,/);
  assert.match(html, /json\.error === 'test_record'/);
});

// ───────── R12 ─────────
test("gtag config sets traffic_type internal if a tag ever loads on a flagged session", () => {
  // Simulate the leak R12 guards against: a flagged session whose gate is bypassed (e.g. a future
  // regression), by making the gate see a clean browser and the flag appear only at config time.
  const src = read("pb-metrics.js");
  assert.match(src, /if \(isTestRun\(\)\) gaConfig\.traffic_type = 'internal';/);
  const leaky = src.replace("var reason = blockReason();", "var reason = '';");
  const window = { navigator: {}, localStorage: storage(), sessionStorage: storage({ pb_test: "1" }), location: { search: "", pathname: "/", hostname: PROD }, innerWidth: 1280, innerHeight: 800, pageYOffset: 0, addEventListener() {},
    document: { referrer: "", head: { appendChild() {} }, createElement: () => ({}), documentElement: {}, body: {} }, setTimeout: (f) => { f(); return 1; }, clearTimeout() {} };
  vm.runInContext(leaky, vm.createContext({ window, URLSearchParams, URL, JSON, Date, Math, Promise }));
  const config = window.dataLayer.find((a) => a[0] === "config");
  assert.ok(config, "the tag loaded (leak simulated)");
  assert.equal(config[2].traffic_type, "internal");
  // A real visitor's config has no traffic_type.
  const realWin = { ...window, sessionStorage: storage(), dataLayer: undefined, gtag: undefined, purebaricAnalyticsLoaded: undefined, purebaricMetaLoaded: undefined, fbq: undefined, _fbq: undefined };
  vm.runInContext(src, vm.createContext({ window: realWin, URLSearchParams, URL, JSON, Date, Math, Promise }));
  const realConfig = realWin.dataLayer.find((a) => a[0] === "config");
  assert.equal(realConfig[2].traffic_type, undefined);
});

// ───────── R13 guards ─────────
test("guard: pbtest run reaches no tag host", () => {
  const variants = [
    { search: "?pbtest=1" },
    { search: "?internal=1" },
    { local: { pb_internal: "1" } },
    { session: { pb_test: "1" } },
    { host: PREVIEW },
    { host: "localhost" },
    { search: "?pbtest=1&utm_source=fb&gclid=G1&fbclid=F1" },
  ];
  for (const f of ["index.html", "book.html", "contact.html", "waitlist.html", "pricing.html", "business.html", "thank-you.html", "privacy.html", "reviews.html"]) {
    const scripts = ["pb-metrics.js"].concat(read(f).includes("/pb-oai.js") ? ["pb-oai.js"] : []);
    for (const v of variants) {
      const p = page({ file: f, pathname: pathOf(f), scripts, ...v });
      fireEverything(p.window);
      assert.deepEqual(p.tagRequests(), [], `${f} ${JSON.stringify(v)}`);
    }
  }
  // No page loads a tag host from a static <script src> or <img> that bypasses the gate.
  for (const f of PUBLIC) {
    const html = read(f);
    const statics = [...html.matchAll(/<(?:script|img|iframe|link)[^>]+(?:src|href)=["']([^"']+)["']/gi)].map((m) => m[1]).filter((u) => TAG_HOST.test(u));
    assert.deepEqual(statics, [], f + ": static tag-host reference");
  }
});

test("guard: head snippet gate equals pb-metrics gate for GPC, DNT, opt-out, internal, pbtest, host", () => {
  function headBlocked(o) {
    const p = page({ ...o, scripts: [] });
    return p.requests.length === 0;
  }
  function metricsBlocked(o) {
    const p = page({ ...o, scripts: ["pb-metrics.js"] });
    // the head gate ran first in the same window; look only at GA
    return !p.requests.some((u) => /googletagmanager/.test(u));
  }
  const navs = [{}, { globalPrivacyControl: true }, { doNotTrack: "1" }];
  const locals = [{}, { pb_cookie: "decline" }, { pb_internal: "1" }];
  const sessions = [{}, { pb_test: "1" }, { pb_internal: "1" }];
  const searches = ["", "?pbtest=1", "?internal=1", "?pbtest=0", "?internal=0", "?utm_source=fb&pbtest=1"];
  const hosts = [PROD, "www.purebaric.com", PREVIEW, "localhost"];
  let n = 0;
  for (const nav of navs) for (const local of locals) for (const session of sessions) for (const search of searches) for (const host of hosts) {
    const o = { nav, local, session, search, host };
    assert.equal(headBlocked(o), metricsBlocked(o), JSON.stringify(o));
    n++;
  }
  assert.equal(n, 3 * 3 * 3 * 6 * 4);
  // The gate is the same text on every public page.
  const gates = new Set(PUBLIC.map(headGate));
  assert.equal(gates.size, 1, "one gate, byte for byte, on every page");
});

test("guard: pbtest submit never calls Measurement Protocol", async () => {
  process.env.GA4_API_SECRET = "s";
  const mp = [];
  const origFetch = global.fetch;
  global.fetch = async (url) => { if (/google-analytics\.com/.test(String(url))) mp.push(String(url)); return { ok: true, status: 204, json: async () => ({}) }; };
  try {
    const db = new Map();
    const h = loadWithStubs("booking-submit.js", {
      "_lib/storage": {
        getServiceArea: async () => ({ prefixes: ["840"], zips: [] }), getNotifications: async () => ({}), getTwilioConfig: async () => ({}),
        getBooking: async (id) => db.get(id) || null,
        createBooking: async (d) => { const b = { id: "bk-" + (db.size + 1), createdAt: new Date().toISOString(), ...d }; db.set(b.id, b); return b; },
        updateBooking: async (id, patch) => { const b = { ...db.get(id), ...patch, id }; db.set(id, b); return b; },
        getDeliveryAvailability: async () => ({ mode: "request" }), countAvailableToday: async () => ({ available: 1 }), listBookings: async () => [],
        createWaitlistEntry: async (d) => ({ id: "w", ...d }), getPricing: async () => ({}),
      },
      "_lib/email": new Proxy({}, { get: () => async () => ({}) }),
    }).handler;
    const consent = { analytics_consent: "true", analytics_client_id: "123.456", analytics_session_id: "789" };
    const step1 = { lead_stage: "step1", "first-name": "Jane", "last-name": "Doe", customer_email: "jane@example.com", zip_code: "84043", ...consent };
    const step2 = { "first-name": "Jane", "last-name": "Doe", customer_email: "jane@example.com", zip_code: "84043", phone: "8015550100", "street-address": "1 Main", city: "Lehi", state: "UT", "start-date": "2026-12-20", "rental-length": "1 month", "consent-terms": "on", "consent-medical": "on", ...consent };
    // Control: a real visitor's submit does reach Measurement Protocol (both steps).
    let r = await h(form(step1));
    const leadId = JSON.parse(r.body).id;
    r = await h(form({ ...step2, lead_id: leadId }));
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(mp.length, 2, "control: lead + request events sent");
    mp.length = 0;
    // pbtest, internal flag, preview host: never.
    for (const [extra, host] of [[{ pb_test: "1", pb_internal: "1" }, PROD], [{ pb_internal: "1" }, PROD], [{}, PREVIEW]]) {
      r = await h(form({ ...step1, ...extra }, host));
      const id = JSON.parse(r.body).id;
      assert.equal(db.get(id).internal, true);
      r = await h(form({ ...step2, ...extra, lead_id: id }, host));
      assert.equal(r.statusCode, 200, r.body);
      assert.equal(db.get(id).internal, true);
      assert.deepEqual(mp, [], JSON.stringify({ extra, host }));
    }
  } finally { global.fetch = origFetch; }
});

test("guard: pbtest submit never calls oaiq measure", () => {
  // Every ChatGPT conversion call site goes through the gated helper, never oaiq directly.
  const sites = { "book.html": ["lead_created", "appointment_scheduled"], "contact.html": ["lead_created"], "waitlist.html": ["lead_created"], "index.html": ["lead_created"] };
  for (const [f, events] of Object.entries(sites)) {
    const html = read(f);
    for (const ev of events) assert.match(html, new RegExp("window\\.trackPurebaricOai\\?\\.\\('" + ev + "'\\)"), f + " " + ev);
    const body = html.slice(html.indexOf("</head>"));
    assert.doesNotMatch(body, /\boaiq\(/, f + ": no direct oaiq call outside the head snippet");
  }
  // Run each call site's expression on a pbtest session, with a live (leaked) oaiq spy as well as the stub.
  for (const f of Object.keys(sites)) {
    const p = page({ file: f, pathname: pathOf(f), search: "?pbtest=1", scripts: ["pb-metrics.js", "pb-oai.js"] });
    assert.equal(p.window.oaiq.q, undefined, f + ": stub only");
    const calls = [];
    p.window.oaiq = function () { calls.push([...arguments]); };
    for (const ev of sites[f]) vm.runInContext(`window.trackPurebaricOai?.('${ev}')`, p.window);
    assert.deepEqual(calls, [], f);
  }
  // pb-oai.js reads the shared gate.
  assert.match(read("pb-oai.js"), /m\.isBlocked\(\)/);
});

test("guard: test record changes no portal metric", () => {
  const base = realStores();
  const a = everyPortalNumber(base);
  // Every kind of test marker, in every store.
  for (const source of ["pbtest", "internal_flag", "owner_email", "host", "admin"]) {
    const s = withTestRecords(base);
    for (const k of ["bookings", "waitlist", "contacts", "reviews"]) s[k] = s[k].map((r) => (r.internal ? { ...r, internalSource: source } : r));
    const b = everyPortalNumber(s);
    for (const k of Object.keys(a)) assert.deepEqual(b[k], a[k], `${source}: ${k}`);
  }
});

test("guard: every gtag, fbq, oaiq and trackPurebaric call site is on the gated allowlist", () => {
  // Files allowed to call a tag function, and why each call is behind the gate.
  const ALLOW = {
    "pb-metrics.js": "defines gtag/fbq; every call checks `blocked` (blockReason includes isTestRun)",
    "pb-oai.js": "trackPurebaricOai returns when PBMetrics.isBlocked()",
    "pb-personalize.js": "calls trackPurebaricEvent / gtag, which are no-ops when blocked",
    "book-funnel-events.js": "skips when PBMetrics.isBlocked(); calls trackPurebaricEvent",
    "script.js": "track() calls window.gtag, a no-op stub when blocked",
  };
  const CALL = /\b(gtag|fbq|oaiq|trackPurebaric[A-Za-z]*)\s*(\?\.)?\s*\(/;
  const jsFiles = fs.readdirSync(ROOT).filter((f) => f.endsWith(".js") && !/^admin|^dashboard|^vendor/.test(f));
  for (const f of jsFiles) {
    if (!CALL.test(read(f))) continue;
    assert.ok(ALLOW[f], f + " calls a tag function but is not on the allowlist");
  }
  // Inline page scripts: only the gated helpers (or the head snippet's own oaiq init).
  for (const f of PUBLIC) {
    const html = read(f).replace(headGate(f), "");
    const raw = [...html.matchAll(/(?<![\w.])(gtag|fbq|oaiq)\s*\(/g)].map((m) => m[1]);
    const rawWindow = [...html.matchAll(/window\.(gtag|fbq|oaiq)\s*\(/g)].map((m) => m[1]);
    assert.deepEqual(raw.concat(rawWindow), [], f + ": call trackPurebaricEvent / trackPurebaricMeta / trackPurebaricOai instead");
  }
  // The helpers themselves check the gate.
  const m = read("pb-metrics.js");
  assert.match(m, /window\.trackPurebaricEvent = function \(name, params\) \{\n    if \(blocked/);
  assert.match(m, /window\.trackPurebaricMeta = function \(name, params, opts\) \{\n    if \(blocked/);
  assert.match(m, /if \(t\) return 'test';/);
});

// ───────── browser/server rule stay equal ─────────
test("admin-utils mirrors internal-lead.js for every rule (write path, stored, possible test)", () => {
  const cases = [];
  for (const name of ["", "TEST", "Jane Doe", "Celeste Testa", "Dr. Test", "test test"]) for (const email of ["", "a@b.com", "qa.test@b.com", "test.smith@x.com", "matthewbailie@gmail.com", "matthew.bailie+x@gmail.com", "celeste@contest.com"])
    for (const createdAt of [undefined, "2026-11-20T12:00:00.000Z", "2026-12-20T12:00:00.000Z"]) for (const internal of [undefined, true, false])
      cases.push({ name, email, createdAt, internal });
  for (const c of cases) {
    assert.equal(adminUtils.isInternalLead(c), IL.isInternalLead(c), JSON.stringify(c));
    assert.equal(adminUtils.isStoredInternalLead(c), IL.isStoredInternalLead(c), JSON.stringify(c));
    assert.equal(adminUtils.isPossibleTest(c), IL.isPossibleTest(c), JSON.stringify(c));
  }
});
