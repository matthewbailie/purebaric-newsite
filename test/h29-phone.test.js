// H-29 home-page phone number (hero + footer) and its contact_click tracking.
// Copy signed by Demand Gen (proofreading-log 2026-11-30 07:15); number set site-wide to (801) 901-0873 by
// Matthew 2026-11-30 8:29 AM MT (Demand Gen re-signed 8:35 AM MT). Strings below must match exactly.
// Fixtures only; no network.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const html = read("index.html");
const METRICS_SRC = read("pb-metrics.js");
const text = (s) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

const HERO_LINE = "Questions? Call or text (801) 901-0873. Mon–Sat, 8:00 AM – 6:00 PM MT.";
const FOOT_LINE = "Call or text (801) 901-0873";
const TEL = 'href="tel:\\+18019010873"';

function heroBelow() {
  const m = html.match(/<div class="hero-below">([\s\S]*?)<script>window\.__pzHero/);
  assert.ok(m, "hero-below block found");
  return m[1];
}
function footer() {
  const m = html.match(/<footer class="footer">([\s\S]*?)<\/footer>/);
  assert.ok(m, "footer found");
  return m[1];
}

test("hero: the signed phone line sits under the CTAs, with a tel: link tagged placement hero", () => {
  const hb = heroBelow();
  const m = hb.match(/<\/div>\s*(<p class="hero-phone">[\s\S]*?<\/p>)/);
  assert.ok(m && hb.indexOf(m[1]) > hb.indexOf('class="hero-ctas"'), "phone line follows the CTA row");
  assert.equal(text(m[1]), HERO_LINE);
  assert.match(m[1], new RegExp(`<a ${TEL} data-pb-placement="hero">\\(801\\) 901-0873</a>`));
  assert.equal((html.match(/data-pb-placement="hero"/g) || []).length, 1);
});

test("footer: the signed line sits next to hello@purebaric.com, with a tel: link tagged placement footer", () => {
  const f = footer();
  const m = f.match(/<li><a href="mailto:hello@purebaric\.com">hello@purebaric\.com<\/a><\/li>\s*(<li[^>]*>[\s\S]*?<\/li>)/);
  assert.ok(m, "phone item is right after the email item");
  assert.equal(text(m[1]), FOOT_LINE);
  assert.match(m[1], new RegExp(`<a ${TEL} data-pb-placement="footer">\\(801\\) 901-0873</a>`));
});

test("the home page uses only the site-wide number (801) 901-0873", () => {
  assert.ok(!/602[-. ]?2134|6022134/.test(html), "old number gone");
  assert.equal((html.match(/href="tel:\+18019010873"/g) || []).length, 2);
});

test("no health or oxygen wording in the phone lines", () => {
  const lines = [heroBelow().match(/<p class="hero-phone">[\s\S]*?<\/p>/)[0], footer().match(/<li>Call or text[\s\S]*?<\/li>/)[0]];
  for (const l of lines) assert.doesNotMatch(text(l), /oxygen|o2|health|heal|treat|therap|medical|cure/i);
});

// ── contact_click through the real pb-metrics gate (same harness shape as event-pzcheck-contact-click) ──
function storage(init = {}) { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }
function browser({ nav = {}, local = {}, search = "", pathname = "/" } = {}) {
  const docListeners = {}; const dataLayer = [];
  const window = {
    navigator: { ...nav }, localStorage: storage(local), sessionStorage: storage(), location: { search, pathname, hostname: "purebaric.com" },
    innerWidth: 1280, innerHeight: 800, pageYOffset: 0, dataLayer, addEventListener() {},
    document: { referrer: "", head: { appendChild() {} }, createElement: () => ({}), documentElement: { scrollHeight: 4000, clientHeight: 800, clientWidth: 1280, scrollTop: 0 }, body: { scrollHeight: 4000 }, addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); } },
    setTimeout: (fn) => { fn(); return 1; }, clearTimeout() {},
  };
  window.gtag = function () { dataLayer.push(Array.from(arguments)); };
  vm.runInContext(METRICS_SRC, vm.createContext({ window, document: window.document, URLSearchParams, URL, JSON, Date, Math, Promise, setTimeout: window.setTimeout, clearTimeout() {} }));
  return { docListeners, dataLayer };
}
// The anchors exactly as index.html marks them up.
function anchorFromHtml(placement) {
  const m = html.match(new RegExp(`<a href="(tel:[^"]+)" data-pb-placement="${placement}">([^<]+)</a>`));
  assert.ok(m, placement + " anchor in index.html");
  const el = { href: m[1], textContent: m[2], getAttribute: (n) => (n === "href" ? m[1] : n === "data-pb-placement" ? placement : null), closest: (sel) => (sel.includes("tel:") ? el : null) };
  return el;
}
function click(b, el) {
  let prevented = false;
  for (const fn of b.docListeners.click || []) fn({ target: el, preventDefault() { prevented = true; }, stopPropagation() {}, stopImmediatePropagation() {} });
  return prevented;
}
const events = (dl) => dl.filter((a) => a[0] === "event" && a[1] === "contact_click").map((a) => JSON.parse(JSON.stringify(a[2] || {})));

test("contact_click fires once per tap with the page and placement (hero / footer) and no phone digits", () => {
  for (const placement of ["hero", "footer"]) {
    const b = browser({ pathname: "/" });
    assert.equal(click(b, anchorFromHtml(placement)), false, "never blocks the call");
    const ev = events(b.dataLayer);
    assert.equal(ev.length, 1, placement);
    // The existing event's allowlisted params: page = page_path, placement = source; method and def_v are the event's own constants.
    assert.deepEqual(ev[0], { method: "tel", source: placement, page_path: "/", def_v: 1 });
    for (const [k, v] of Object.entries(ev[0])) if (k !== "def_v") assert.doesNotMatch(String(v), /\d/, k + " carries no digits");
  }
});

test("contact_click is skipped under GPC, DNT and the /privacy opt-out, and the link still opens", () => {
  for (const c of [{ nav: { globalPrivacyControl: true } }, { nav: { doNotTrack: "1" } }, { local: { pb_cookie: "decline" } }]) {
    for (const placement of ["hero", "footer"]) {
      const b = browser({ pathname: "/", ...c });
      assert.equal(click(b, anchorFromHtml(placement)), false);
      assert.equal(events(b.dataLayer).length, 0, JSON.stringify(c) + " " + placement);
    }
  }
});

