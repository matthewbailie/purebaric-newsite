// ChatGPT Ads (OpenAI) measurement pixel, pixel id FSp642dhgNjrbx37b1BUvk.
//  - the official snippet sits once, near the top of <head>, on every public page and never on /admin
//  - it follows the SAME privacy gate as pb-metrics.js: GPC, DNT, or the /privacy opt-out means
//    no SDK load, no init, no measure, and oaiq is a harmless no-op stub
//  - only two events: lead_created and appointment_scheduled, each fired once, only after the
//    server confirmed success (2xx plus the code path the page already treats as success)
//  - no PII in event data, unique event_id per event, no debug:true, no order_created (Stripe is out)
//  - no opt-out / consent banner renders on any public page
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const PIXEL_ID = "FSp642dhgNjrbx37b1BUvk";
const SNIPPET = '!function(w,d,s,u){if(w.oaiq)return;var q=function(){q.q.push(arguments)};q.q=[];w.oaiq=q;var j=d.createElement(s);j.async=1;j.src=u;var f=d.getElementsByTagName(s)[0];f.parentNode.insertBefore(j,f);}(window,document,"script","https://bzrcdn.openai.com/sdk/oaiq.min.js");oaiq("init",{pixelId:"' + PIXEL_ID + '"});';

// Pages that are deliberately left out. /admin is private. _internal, design-previews and vendor are not
// served pages. /experiences/* are unlisted, noindex session players that have no analytics at all today.
const SKIP_DIRS = new Set(["node_modules", ".git", "_internal", "design-previews", "vendor", "build", "docs", "experiences", "netlify", "test", "scripts", "images", "media", ".claude"]);
const ADMIN = ["admin.html"];
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out); }
    else if (e.name.endsWith(".html")) out.push(path.relative(ROOT, path.join(dir, e.name)));
  }
  return out;
}
const ALL = walk(ROOT);
const PUBLIC = ALL.filter((f) => !ADMIN.includes(f) && !/^admin/.test(path.basename(f)));
const count = (s, sub) => s.split(sub).length - 1;

test("every public page has the OpenAI snippet exactly once, inside <head>, and admin pages have none", () => {
  assert.ok(PUBLIC.length >= 30, "found " + PUBLIC.length + " public pages");
  for (const f of PUBLIC) {
    const html = read(f);
    assert.equal(count(html, SNIPPET), 1, f + ": verbatim snippet once");
    assert.equal(count(html, PIXEL_ID), 1, f + ": pixel id once");
    assert.equal(count(html, "bzrcdn.openai.com"), 1, f + ": SDK host once");
    const head = html.slice(0, html.search(/<\/head>/i));
    assert.ok(head.includes(SNIPPET), f + ": snippet is in <head>");
    assert.ok(head.indexOf(SNIPPET) < 1500, f + ": snippet is near the top of <head>");
  }
  for (const f of ADMIN) {
    const html = read(f);
    assert.ok(!/oaiq|openai\.com|FSp642dhgNjrbx37b1BUvk|pb-oai/.test(html), f + " has no pixel, no helper");
  }
});

test("the public-page list covers the core pages", () => {
  for (const f of ["index.html", "book.html", "contact.html", "waitlist.html", "pricing.html", "privacy.html", "thank-you.html", "404.html"]) {
    assert.ok(PUBLIC.includes(f), f);
  }
  assert.ok(!PUBLIC.includes("admin.html"));
});

test("no debug:true anywhere near the pixel, and the pixel id is the one Matthew created", () => {
  const files = [...PUBLIC, "pb-oai.js"];
  for (const f of files) {
    const s = read(f);
    assert.ok(!/debug\s*:\s*(true|1|!0)/.test(s.split("oaiq").slice(1).join("oaiq")), f + " has no debug:true after oaiq");
  }
  const m = read("pb-oai.js");
  assert.ok(!/debug/.test(m), "pb-oai.js never mentions debug");
  for (const f of PUBLIC) assert.match(read(f), new RegExp('oaiq\\("init",\\{pixelId:"' + PIXEL_ID + '"\\}\\)'), f);
});

// ───────── The head snippet, run in a fake browser ─────────
function headScript(file = "index.html") {
  const html = read(file);
  const i = html.indexOf(SNIPPET);
  const start = html.lastIndexOf("<script>", i);
  const end = html.indexOf("</script>", i);
  return html.slice(start + "<script>".length, end);
}
function store(init) {
  const m = new Map(Object.entries(init || {}));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
function runHead({ nav = {}, win = {}, local = {}, session = {}, location = { search: "", hostname: "purebaric.com" }, throwStorage = false, file } = {}) {
  const created = [];
  const document = {
    createElement: (t) => { const el = { tag: t }; created.push(el); return el; },
    getElementsByTagName: () => [{ parentNode: { insertBefore: (el) => { el.inserted = true; } } }],
  };
  const boom = () => { throw new Error("storage denied"); };
  // In a browser window is the global object, so oaiq is reachable both as window.oaiq and as a bare name.
  const window = { navigator: { ...nav }, document, ...win };
  window.localStorage = throwStorage ? { getItem: boom, setItem: boom, removeItem: boom } : store(local);
  // Test-exclusion R2: the head gate also reads the URL, host and sessionStorage (production host by default).
  window.sessionStorage = throwStorage ? { getItem: boom, setItem: boom, removeItem: boom } : store(session);
  if (!("location" in win)) window.location = location;
  window.window = window;
  window.document = document;
  vm.runInContext(headScript(file), vm.createContext(window));
  return { window, created };
}
const loaded = (r) => r.created.filter((e) => e.tag === "script" && /oaiq\.min\.js/.test(e.src));

test("pixel gate: a normal visitor loads the SDK once and queues init with the pixel id", () => {
  const r = runHead();
  assert.equal(loaded(r).length, 1);
  assert.equal(loaded(r)[0].src, "https://bzrcdn.openai.com/sdk/oaiq.min.js");
  assert.equal(loaded(r)[0].async, 1);
  assert.equal(typeof r.window.oaiq, "function");
  assert.deepEqual(JSON.parse(JSON.stringify(r.window.oaiq.q.map((a) => [...a]))), [["init", { pixelId: PIXEL_ID }]]);
});

test("pixel gate: skipped on GPC (no SDK, no init, no measure, no-op stub)", () => {
  const r = runHead({ nav: { globalPrivacyControl: true } });
  assert.equal(r.created.length, 0);
  assert.equal(typeof r.window.oaiq, "function");
  assert.equal(r.window.oaiq.q, undefined, "stub queues nothing");
  assert.doesNotThrow(() => { r.window.oaiq("init", { pixelId: "x" }); r.window.oaiq("measure", "lead_created", { type: "customer_action" }, { event_id: "e" }); });
  assert.equal(r.created.length, 0);
});

test("pixel gate: skipped on DNT in every spelling the analytics gate honors", () => {
  for (const nav of [{ doNotTrack: "1" }, { doNotTrack: "yes" }, { msDoNotTrack: "1" }]) {
    const r = runHead({ nav });
    assert.equal(r.created.length, 0, JSON.stringify(nav));
    assert.equal(r.window.oaiq.q, undefined);
    assert.doesNotThrow(() => r.window.oaiq("measure", "lead_created", { type: "customer_action" }, { event_id: "e" }));
  }
  const w = runHead({ win: { doNotTrack: "1" } });
  assert.equal(w.created.length, 0);
});

test("pixel gate: skipped after the /privacy opt-out (pb_cookie=decline) and the legacy decline key", () => {
  for (const local of [{ pb_cookie: "decline" }, { purebaric_cookie_consent: "declined" }]) {
    const r = runHead({ local });
    assert.equal(r.created.length, 0, JSON.stringify(local));
    assert.equal(r.window.oaiq.q, undefined);
    assert.doesNotThrow(() => r.window.oaiq("measure", "appointment_scheduled", { type: "customer_action" }, { event_id: "e" }));
  }
});

test("pixel gate: other signals do not block, and a throwing localStorage does not hide the pixel (same as pb-metrics)", () => {
  assert.equal(loaded(runHead({ nav: { globalPrivacyControl: false, doNotTrack: "0" } })).length, 1);
  assert.equal(loaded(runHead({ local: { pb_cookie: "accept" } })).length, 1);
  assert.equal(loaded(runHead({ throwStorage: true })).length, 1);
  assert.equal(runHead({ throwStorage: true, nav: { globalPrivacyControl: true } }).created.length, 0, "GPC still wins");
});

test("pixel gate is identical to pb-metrics.js for every GPC / DNT / opt-out combination", () => {
  const SRC = read("pb-metrics.js");
  function metricsBlocked({ nav, win, local }) {
    const scripts = [];
    const window = {
      navigator: { ...nav }, localStorage: store(local), sessionStorage: store(), location: { search: "", pathname: "/", hostname: "purebaric.com" },
      innerWidth: 1280, innerHeight: 800, pageYOffset: 0, addEventListener() {},
      document: { referrer: "", head: { appendChild: (s) => scripts.push(s.src) }, createElement: () => ({}), documentElement: { scrollHeight: 4000, clientHeight: 800, clientWidth: 1280, scrollTop: 0 }, body: { scrollHeight: 4000 } },
      setTimeout: (fn) => { fn(); return 1; }, clearTimeout() {}, ...win,
    };
    vm.runInContext(SRC, vm.createContext({ window, URLSearchParams, URL, JSON, Date, Math, Promise, setTimeout: window.setTimeout, clearTimeout() {} }));
    return !scripts.some((s) => /googletagmanager/.test(s));
  }
  const gpc = [{}, { globalPrivacyControl: true }];
  const dnt = [{}, { doNotTrack: "1" }, { doNotTrack: "yes" }, { msDoNotTrack: "1" }];
  const wdnt = [{}, { doNotTrack: "1" }];
  const loc = [{}, { pb_cookie: "decline" }, { purebaric_cookie_consent: "declined" }, { pb_cookie: "accept" }];
  let n = 0;
  for (const g of gpc) for (const d of dnt) for (const wd of wdnt) for (const l of loc) {
    const nav = { ...g, ...d };
    const pixelBlocked = runHead({ nav, win: wd, local: l }).created.length === 0;
    assert.equal(pixelBlocked, metricsBlocked({ nav, win: wd, local: l }), JSON.stringify({ nav, wd, l }));
    n++;
  }
  assert.equal(n, 64);
});

// ───────── The event helper, pb-oai.js ─────────
function helper({ nav = {}, withCrypto = "uuid", declineFn = true } = {}) {
  const calls = [];
  const consentCalls = [];
  const window = { navigator: nav };
  window.oaiq = function () { calls.push(JSON.parse(JSON.stringify([...arguments]))); };
  if (withCrypto === "uuid") { let i = 0; window.crypto = { randomUUID: () => "uuid-0000-" + (++i) }; }
  else if (withCrypto === "values") window.crypto = { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; } };
  let declined = 0;
  if (declineFn) window.declinePurebaricAnalytics = function () { declined++; };
  const ctx = vm.createContext({ window, Math, Date, Uint8Array, String, Array, JSON });
  vm.runInContext(read("pb-oai.js"), ctx);
  return { window, calls, declined: () => declined };
}

test("helper: measure goes through oaiq('measure', event, {type:'customer_action'}, {event_id}) for the two events only", () => {
  const h = helper();
  h.window.trackPurebaricOai("lead_created");
  h.window.trackPurebaricOai("appointment_scheduled");
  assert.deepEqual(h.calls[0], ["measure", "lead_created", { type: "customer_action" }, { event_id: "uuid-0000-1" }]);
  assert.deepEqual(h.calls[1], ["measure", "appointment_scheduled", { type: "customer_action" }, { event_id: "uuid-0000-2" }]);
  for (const bad of ["order_created", "page_viewed", "custom", "", undefined, "contact_submit"]) h.window.trackPurebaricOai(bad);
  assert.equal(h.calls.length, 2, "nothing else, in particular no order_created");
});

test("helper: event_id is unique per event, with crypto.randomUUID, getRandomValues, or no crypto at all", () => {
  for (const withCrypto of ["uuid", "values", "none"]) {
    const h = helper({ withCrypto });
    for (let i = 0; i < 300; i++) h.window.trackPurebaricOai(i % 2 ? "lead_created" : "appointment_scheduled");
    const ids = h.calls.map((c) => c[3].event_id);
    assert.equal(new Set(ids).size, 300, withCrypto);
    for (const id of ids) assert.match(id, /^[A-Za-z0-9-]{8,}$/, withCrypto);
  }
});

test("helper: no PII keys, only type, in event data; options carry only event_id", () => {
  const h = helper();
  h.window.trackPurebaricOai("lead_created");
  const [, , data, opts] = h.calls[0];
  assert.deepEqual(Object.keys(data), ["type"]);
  assert.deepEqual(Object.keys(opts), ["event_id"]);
  const blob = JSON.stringify(h.calls);
  assert.ok(!/email|phone|name|address|zip|city|notes|message|user|sha256/i.test(blob.replace(/customer_action|appointment_scheduled|lead_created|event_id/g, "")), blob);
  const src = read("pb-oai.js");
  assert.ok(!/(email|phone|first[-_]?name|last[-_]?name|zip|street|address|_sha256|"user"|'user')/i.test(src.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")), "helper code touches no personal fields");
});

test("helper: never throws, even when oaiq is missing or throws", () => {
  const h = helper();
  h.window.oaiq = function () { throw new Error("boom"); };
  assert.doesNotThrow(() => h.window.trackPurebaricOai("lead_created"));
  delete h.window.oaiq;
  assert.doesNotThrow(() => h.window.trackPurebaricOai("lead_created"));
});

test("helper: opting out on /privacy mid-page turns the pixel's consent off and stops later events", () => {
  const h = helper();
  h.window.declinePurebaricAnalytics();
  assert.equal(h.declined(), 1, "the original decline handler still runs");
  assert.deepEqual(h.calls[0], ["consent", false]);
  h.window.trackPurebaricOai("lead_created");
  assert.equal(h.calls.length, 1, "no measure after opt-out");
});

// ───────── Where each event fires ─────────
const slice = (s, from, to) => {
  const a = s.indexOf(from);
  assert.ok(a >= 0, "missing: " + from);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, "missing end: " + to);
  return s.slice(a, b);
};
const LEAD = "window.trackPurebaricOai?.('lead_created')";
const APPT = "window.trackPurebaricOai?.('appointment_scheduled')";

test("contact.html: lead_created once, only in the confirmed-success branch (2xx and ok/success)", () => {
  const s = read("contact.html");
  assert.equal(count(s, LEAD), 1);
  assert.equal(count(s, "trackPurebaricOai"), 1);
  const ok = slice(s, "if(j&&(j.ok||j.success)){", "}else{");
  assert.ok(ok.includes(LEAD));
  assert.match(s, /j\._httpOk=ok/);
  assert.match(ok, /j\._httpOk!==false/);
  const rest = s.replace(ok, "");
  assert.ok(!rest.includes("trackPurebaricOai?.("));
});

test("waitlist.html: lead_created once, only in the confirmed-success branch", () => {
  const s = read("waitlist.html");
  assert.equal(count(s, LEAD), 1);
  assert.equal(count(s, "trackPurebaricOai"), 1);
  const ok = slice(s, "if(j&&(j.ok||j.success)){", "}else{");
  assert.ok(ok.includes(LEAD));
  assert.match(ok, /j\._httpOk!==false/);
  assert.match(s, /j\._httpOk=ok/);
});

test("book.html: appointment_scheduled once on the step-2 confirmation; lead_created once for the area waitlist; nothing on step 1, out-of-area or errors", () => {
  const s = read("book.html");
  assert.equal(count(s, APPT), 1);
  assert.equal(count(s, LEAD), 1);
  assert.equal(count(s, "trackPurebaricOai"), 2);
  // step 2: the branch the page already treats as a confirmed request
  const step2 = slice(s, "}else if(j&&(j.success||j.ok)){", "}else{\n       pbTrack('booking_request_error',{error_type:'api_rejected'");
  assert.ok(step2.includes(APPT));
  assert.match(step2, /j\._httpOk!==false/);
  assert.ok(step2.indexOf("PBBookFunnel.markSubmitted") < step2.indexOf(APPT), "fires after the success path is entered");
  assert.ok(!step2.includes(LEAD), "a booking is an appointment_scheduled only; no lead_created double count");
  // step 1 partial, out-of-area, date_unavailable: none
  const step1 = slice(s, "document.getElementById('leadForm').addEventListener('submit'", "document.getElementById('backBtn')");
  assert.ok(!step1.includes("trackPurebaricOai"));
  const oa = slice(s, "if(j&&j.outOfArea){", "}else if(j&&j.error==='date_unavailable')");
  assert.ok(!oa.includes("trackPurebaricOai"));
  // area waitlist: success branch only
  const wl = slice(s, "document.getElementById('waitlistBtn').addEventListener('click'", "var _submitting=false;");
  const wlOk = slice(wl, "if(j&&j.ok){", "}else{");
  assert.ok(wlOk.includes(LEAD));
  assert.match(wlOk, /j\._httpOk!==false/);
  assert.equal(count(wl, "trackPurebaricOai"), 1);
  // never in a catch handler
  assert.ok(!/\.catch\(function\(\)\{[^}]*trackPurebaricOai/.test(s));
});

test("index.html: lead_created once, in the ZIP-checker waitlist success branch only; the promo email list is not a lead", () => {
  const s = read("index.html");
  assert.equal(count(s, LEAD), 1);
  assert.equal(count(s, "trackPurebaricOai"), 1);
  const fn = slice(s, "function submitAreaWaitlist(s){", "/* promotions sign-up");
  const ok = slice(fn, "if(j&&j.ok){", "}else{");
  assert.ok(ok.includes(LEAD));
  assert.match(ok, /j\._httpOk!==false/);
  const promo = slice(s, "/* promotions sign-up", "/* photo lightbox */");
  assert.ok(!promo.includes("trackPurebaricOai"));
});

test("no other page or script fires a pixel event or calls oaiq('measure'), and order_created is not wired anywhere", () => {
  const withHelper = new Set(["contact.html", "waitlist.html", "book.html", "index.html"]);
  for (const f of PUBLIC) {
    const s = read(f);
    assert.ok(!/oaiq\(\s*["']measure/.test(s), f + " calls measure directly");
    if (!withHelper.has(f)) assert.ok(!s.includes("trackPurebaricOai?.("), f);
    assert.ok(!/order_created/.test(s), f);
  }
  assert.ok(!/order_created/.test(read("pb-oai.js").replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")), "pb-oai.js has no order_created");
  for (const f of ["pb-metrics.js", "script.js", "warm.js", "pb-personalize.js", "book-funnel-events.js"]) assert.ok(!/oaiq/.test(read(f)), f);
});

test("pages that fire an event or can be opted out of load pb-oai.js after pb-metrics.js", () => {
  for (const f of ["contact.html", "waitlist.html", "book.html", "index.html", "privacy.html"]) {
    const s = read(f);
    assert.equal(count(s, '<script src="/pb-oai.js"></script>'), 1, f);
    assert.ok(s.indexOf('src="/pb-metrics.js"') < s.indexOf('src="/pb-oai.js"'), f + ": after pb-metrics");
  }
});

test("the analytics gate and the /privacy opt-out are untouched: pb-metrics.js, pb-personalize.js and privacy.html have no gate edits", () => {
  const m = read("pb-metrics.js");
  assert.match(m, /function gpc\(\) \{ return navigator\.globalPrivacyControl === true; \}/);
  assert.match(m, /if \(gpc\(\)\) return 'gpc';\n    if \(dnt\(\)\) return 'dnt';\n    if \(declinedFlag\(\)\) return 'opt_out';/);
  const p = read("privacy.html");
  assert.match(p, /id="gaOptOut"/);
  assert.match(p, /We honor Global Privacy Control and Do Not Track\./);
});

// ───────── CSP ─────────

test("privacy.html carries Demand Gen's signed OpenAI (ChatGPT ads) wording verbatim", () => {
  const p = read("privacy.html");
  const li = '      <li><strong>OpenAI (ChatGPT ads)</strong>, through its pixel, unless you opt out, so we can measure whether our ChatGPT ads led to a request. It doesn\'t receive your name, email, phone, address, ZIP, city, or the contents of your messages.</li>';
  const para = '    <p>We honor Global Privacy Control and Do Not Track. If your browser sends either signal, or you turn off analytics on this device, Google Analytics, the Meta (Facebook) pixel, and the OpenAI (ChatGPT ads) pixel don\'t load at all.</p>';
  assert.equal((p.split(li).length - 1), 1, "signed OpenAI list item once");
  assert.equal((p.split(para).length - 1), 1, "signed GPC/DNT sentence once");
  assert.ok(!p.includes("Google Analytics and the Meta (Facebook) pixel don't load at all."), "old gate sentence is gone");
});

test("CSP: the site sets none today; if one is ever added it must allow the pixel hosts", () => {
  const toml = read("netlify.toml");
  const headersFile = fs.existsSync(path.join(ROOT, "_headers")) ? read("_headers") : "";
  const metas = PUBLIC.map((f) => [f, (read(f).match(/<meta[^>]+http-equiv=["']?content-security-policy[^>]*>/gi) || [])]).filter(([, m]) => m.length);
  const edge = fs.existsSync(path.join(ROOT, "netlify", "edge-functions"));
  const fnCsp = fs.readdirSync(path.join(ROOT, "netlify", "functions")).filter((f) => f.endsWith(".js") && /content-security-policy/i.test(read("netlify/functions/" + f)));
  const sources = [toml, headersFile, ...metas.flat()].filter((t) => /content-security-policy/i.test(t));
  assert.equal(edge, false, "no edge functions");
  assert.deepEqual(fnCsp, [], "no function sets a CSP");
  for (const t of sources) {
    for (const h of ["https://bzrcdn.openai.com", "https://bzr.openai.com"]) assert.ok(t.includes(h), "CSP must allow " + h);
  }
});

// ───────── No page-load opt-out or consent banner ─────────
test("no public page or script renders an opt-out / consent / cookie banner, modal or toast on page load", () => {
  const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
  const stripHtml = (s) => s.replace(/<!--[\s\S]*?-->/g, "");
  const banner = /(cookie|consent|gdpr|privacy|opt-?out|tracking)[-_ ]?(banner|bar|notice|popup|pop-up|modal|toast|dialog|prompt|wall|choices)/i;
  const vendors = /cookiebot|onetrust|osano|iubenda|termly|cookieconsent|cookie-?law|quantcast|trustarc|usercentrics|klaro|complianz/i;
  const files = [...PUBLIC, ...fs.readdirSync(ROOT).filter((f) => /\.(js|css)$/.test(f) && !/^admin/.test(f))];
  for (const f of files) {
    const raw = read(f);
    const s = f.endsWith(".html") ? stripJs(stripHtml(raw)) : f.endsWith(".js") ? stripJs(raw) : raw.replace(/\/\*[\s\S]*?\*\//g, "");
    assert.ok(!banner.test(s), f + " has a banner-like element: " + (banner.exec(s) || [])[0]);
    assert.ok(!vendors.test(raw), f + " loads a consent vendor");
  }
  // The only opt-out control is the button on /privacy; no other public page references it.
  for (const f of PUBLIC) if (f !== "privacy.html") assert.ok(!/id="gaOptOut"|declinePurebaricAnalytics\(/.test(read(f)), f);
  // pb-metrics.js never injects UI.
  assert.ok(!/createElement\((['"])(div|aside|dialog|section)\1\)/.test(read("pb-metrics.js")));
  // toastr is only configured on two pages and is never called.
  for (const f of ["practitioners.html", "instructions.html"]) assert.ok(!/toastr\.(info|success|warning|error)\(/.test(read(f)), f);
});
