// Local fixture for the Leads browser checks and screenshots: the real admin.html served from this
// repo on 127.0.0.1, every /api/admin/contacts and /api/admin/rentals call answered by the real
// handlers over the in-memory store (test/helpers/leads-mem.js), Identity stubbed, every other
// outside request refused. All people are fake (example.com, 801-555-01xx). Never a preview.
const fs = require("fs");
const http = require("http");
const path = require("path");
const L = require("../../netlify/functions/_lib/leads");
const { memStorage, loadLeadHandlers, call } = require("./leads-mem");

const ROOT = path.join(__dirname, "..", "..");
const DAY = 86400000;
const today = () => L.mtDay(Date.now());
const dayOff = (n) => L.mtDay(Date.now() + n * DAY);
const atOff = (n, hhmm = "10:05") => { // n days from today at hh:mm MT, as ISO
  const d = dayOff(n);
  const noon = Date.parse(L.mtNoonIso(d));
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(noon + ((h - 12) * 60 + m) * 60000).toISOString();
};

function people() {
  const note = (id, text, n) => ({ id, text, at: atOff(n, "15:20"), by: "Owner", editedAt: null });
  return [
    { id: "lead-riley", origin: "manual", manual: true, name: "Riley Brooks", type: "home", channel: "call", paid: "unknown", email: "riley.brooks@example.com", phone: "801-555-0192", link: "", serviceable: "yes", firstContactAt: atOff(-1, "9:40"), createdAt: atOff(-1, "9:40"), status: "active", followUpOn: dayOff(0), notes: [note("n-r1", "Wants a lying chamber after the holidays.", -1)], touches: [] },
    { id: "lead-jess", origin: "manual", manual: true, name: "Jess M.", type: "home", channel: "marketplace", paid: "unknown", email: "", phone: "", link: "https://www.facebook.com/marketplace/item/000000000000001", serviceable: "not_set", firstContactAt: atOff(-6, "18:12"), createdAt: atOff(-6, "18:12"), status: "active", followUpOn: dayOff(-3), messages: [{ at: atOff(-6, "18:12"), text: "(Marketplace) Is this still available? How much per month?" }], notes: [], touches: [] },
    { id: "lead-morgan", name: "Morgan Lee", email: "morgan.lee@example.com", phone: "801-555-0148", topic: "Home rental", message: "We rented in March and want to rent again for January.", createdAt: atOff(-2, "7:55"), sourcePage: "/pricing", pastCustomer: true },
    { id: "lead-pat", origin: "manual", manual: true, name: "Pat Rivera", type: "business", businessName: "Fake Wellness Studio", channel: "messenger", paid: "unknown", email: "", phone: "", link: "", serviceable: "yes", firstContactAt: atOff(-4, "11:30"), createdAt: atOff(-4, "11:30"), status: "active", followUpOn: dayOff(2), notes: [note("n-p1", "Studio opens in January; asked about a 3-month business rental.", -4)], touches: [] },
    { id: "lead-taylor", name: "Taylor Sample", email: "taylor.sample.longaddress@example.com", phone: "(801) 555-0177", topic: "Business rental", message: "Question about business rentals for a small studio. Do you deliver to Orem, and is setup included?", createdAt: atOff(-3, "9:12"), sourcePage: "/business", followUpOn: dayOff(5), businessName: "" },
    { id: "lead-sam", origin: "manual", manual: true, name: "Sam Ortiz", type: "home", channel: "text", paid: "unknown", email: "sam.ortiz@example.com", phone: "801-555-0163", link: "", serviceable: "yes", firstContactAt: atOff(-9, "13:00"), createdAt: atOff(-9, "13:00"), status: "active", followUpOn: dayOff(-5), doNotContact: true, notes: [], touches: [] },
    { id: "lead-kim", origin: "manual", manual: true, name: "Kim Tran", type: "home", channel: "email", paid: "unknown", email: "kim.tran@example.com", phone: "", link: "", serviceable: "no", firstContactAt: atOff(-5, "16:45"), createdAt: atOff(-5, "16:45"), status: "active", followUpOn: dayOff(7), notes: [], touches: [] },
    { id: "lead-casey", name: "Casey Fields", email: "casey.fields@example.com", phone: "801-555-0110", topic: "General", message: "Just looking for now.", createdAt: atOff(-20, "12:00"), status: "archived", archiveReason: "no_response", archivedAt: atOff(-10), followUpOn: null },
    { id: "lead-drew", origin: "manual", manual: true, name: "Drew Parker", type: "home", channel: "call", paid: "unknown", email: "drew.parker@example.com", phone: "801-555-0131", link: "", serviceable: "yes", firstContactAt: atOff(-15, "10:00"), createdAt: atOff(-15, "10:00"), status: "converted", convertedAt: atOff(-8), convertedRentalId: "r-drew", followUpOn: null, notes: [note("n-d1", "Gate code is on the rental notes; dog in the yard.", -12)], touches: [] },
    { id: "lead-ace", name: "Ace SEO Services", email: "ace.seo@example.com", topic: "General", message: "We can get your site to page one of Google!", createdAt: atOff(-12, "3:10"), status: "not_real", notRealReason: "spam", prevStatus: "active" },
  ];
}

function seed(kind = "full") {
  if (kind === "empty") return { contacts: [] };
  const contacts = people();
  if (kind === "long") {
    contacts.push({ id: "lead-long", origin: "manual", manual: true, name: "Alexandria Bartholomew-Featherstonehaugh Montgomery-Smythe", type: "business", businessName: "The Very Long Name Recovery and Wellness Studio of Utah County LLC", channel: "email", paid: "unknown", email: "alexandria.bartholomew.featherstone@example.com", phone: "(801) 555-0199", link: "", serviceable: "yes", firstContactAt: atOff(-1, "8:00"), createdAt: atOff(-1, "8:00"), status: "active", followUpOn: dayOff(-1), messages: [{ at: atOff(-1, "8:00"), text: "Long message. ".repeat(140).trim() }], notes: [{ id: "n-long", text: "Long note. ".repeat(181).trim().slice(0, 2000), at: atOff(-1, "8:30"), by: "Owner", editedAt: null }], touches: [] });
  }
  return {
    contacts,
    rentals: [{ id: "r-drew", chamberId: "ch1", startDate: dayOff(-7), endDate: dayOff(83), status: "active", sourceLeadId: "lead-drew", renter: { name: "Drew Parker", email: "drew.parker@example.com", phone: "801-555-0131" }, monthlyRate: 0, rentalType: "residential" },
      { id: "r-morgan", chamberId: "ch2", startDate: "2026-03-02", endDate: "2026-05-31", status: "completed", renter: { name: "Morgan Lee", email: "morgan.lee@example.com", phone: "801-555-0148" }, monthlyRate: 0, rentalType: "residential" }],
    bookings: [{ id: "b-riley", firstName: "Riley", lastName: "Brooks", name: "Riley Brooks", email: "riley.brooks@example.com", phone: "801-555-0192", status: "new", createdAt: atOff(-1, "9:00"), chamberType: "lying" }],
    waitlist: [{ id: "w-kim", name: "Kim Tran", email: "kim.tran@example.com", status: "waiting", createdAt: atOff(-5, "16:00") }],
    customers: [{ key: "c-morgan", name: "Morgan Lee", email: "morgan.lee@example.com", phone: "801-555-0148" }],
  };
}

// Fake Pricing tab tables for the fixture (made-up numbers, generated so they can't be mistaken for live rates).
const fakeTable = (first, step) => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, first - step * i]));
const PRICING = { months: fakeTable(900, 10), business: fakeTable(1200, 15) };
const CHAMBERS = [{ id: "ch1", name: "Sitting chamber A (fake)", type: "sitting", status: "active" }, { id: "ch2", name: "Lying chamber B (fake)", type: "lying", status: "active" },
  { id: "ch3", name: "Sitting chamber C (fake)", type: "sitting", status: "active" }];

const IDENTITY_STUB = `(function(){var h={};var user={email:'owner@example.com',user_metadata:{full_name:'Owner'},jwt:async function(){return 'fixture'},token:{access_token:'fixture'}};
window.netlifyIdentity={on:function(e,cb){(h[e]=h[e]||[]).push(cb);if(e==='init')setTimeout(function(){cb(user)},30)},
currentUser:function(){return user},open:function(){},close:function(){},logout:function(){},init:function(){}};})();`;

const TYPES = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".webp": "image/webp", ".jpg": "image/jpeg", ".woff2": "font/woff2" };

// mode: { failLeads, failDetail, failWrites, failRentalWrites, failCustomerWrite, pricingMissing, pricingFail, layout, delayMs }
async function startFixture(kind = "full") {
  const fixture = { mode: {}, mem: memStorage(seed(kind)), requests: [], bodies: [] };
  fixture.reset = (k = kind) => { fixture.mem = memStorage(seed(k)); fixture.handlers = loadLeadHandlers(fixture.mem); fixture.mode = {}; fixture.requests = []; fixture.bodies = []; };
  fixture.reset(kind);

  async function api(method, url, body) {
    const u = new URL(url, "http://x");
    const p = u.pathname;
    const q = Object.fromEntries(u.searchParams);
    const m = fixture.mode;
    fixture.requests.push(`${method} ${p}`);
    if (m.delayMs) await new Promise((r) => setTimeout(r, m.delayMs));
    const parsed = body ? JSON.parse(body) : undefined;
    fixture.bodies.push({ method, p, body: parsed });
    if (p.startsWith("/api/admin/contacts")) {
      if (method === "GET" && p === "/api/admin/contacts" && m.failLeads) return { status: 500, body: { error: "internal_error" } };
      if (method === "GET" && p !== "/api/admin/contacts" && m.failDetail) return { status: 500, body: { error: "internal_error" } };
      if (method !== "GET" && m.failWrites) return { status: 500, body: { error: "internal_error" } };
      const r = await call(fixture.handlers.contacts.handler, method, p, parsed, q);
      return { status: r.status, body: r.body };
    }
    if (p.startsWith("/api/admin/rentals")) {
      if (method !== "GET" && m.failRentalWrites) return { status: 500, body: { error: "internal_error" } };
      const r = await call(fixture.handlers.rentals.handler, method, p, parsed, q);
      return { status: r.status, body: r.body };
    }
    // The one customer write the convert flow makes (T10h): kept in memory, never a real record.
    if (method === "POST" && p === "/api/admin/customers") {
      if (m.failCustomerWrite) return { status: 500, body: { error: "internal_error" } };
      const c = { key: `c-${(parsed.email || parsed.phone || parsed.name || "x").toLowerCase()}`, name: parsed.name, email: parsed.email || "", phone: parsed.phone || "", rentals: [], bookings: [], waitlist: [], tags: [] };
      fixture.mem.db.customers.push(c);
      return { status: 201, body: { customer: c } };
    }
    if (method !== "GET") return { status: 403, body: { error: "fixture_read_only" } };
    if (p === "/api/admin/pricing" && m.pricingFail) return { status: 500, body: { error: "internal_error" } };
    if (p === "/api/admin/pricing") return { status: 200, body: m.pricingMissing ? { months: {}, business: {} } : PRICING };
    if (p === "/api/admin/chambers") return { status: 200, body: { chambers: CHAMBERS } };
    if (p === "/api/admin/customers") return { status: 200, body: { customers: fixture.mem.db.customers.map((c) => ({ rentals: [], bookings: [], waitlist: [], tags: [], ...c })) } };
    if (p === "/api/admin/bookings") return { status: 200, body: { bookings: fixture.mem.db.bookings } };
    if (p === "/api/admin/waitlist") return { status: 200, body: { waitlist: fixture.mem.db.waitlist } };
    if (p === "/api/admin/layout") return { status: 200, body: { orders: m.layout || {} } };
    for (const k of ["machines", "reviews", "routes", "campaigns", "notifications"]) if (p === `/api/admin/${k}`) return { status: 200, body: { [k]: [] } };
    return { status: 200, body: {} };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = req.url;
      if (url.startsWith("/api/")) {
        let body = "";
        for await (const c of req) body += c;
        const r = await api(req.method, url, body || undefined);
        res.writeHead(r.status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        return res.end(JSON.stringify(r.body));
      }
      let p = decodeURIComponent(new URL(url, "http://x").pathname);
      if (p === "/" || p === "/admin") p = "/admin.html";
      const file = path.join(ROOT, p);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
      fs.createReadStream(file).pipe(res);
    } catch (err) {
      res.writeHead(500); res.end();
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  fixture.origin = origin;
  fixture.url = `${origin}/admin.html`;
  // CDP request filter: Identity is stubbed, this server is allowed, everything else is refused.
  fixture.onRequest = (request) => {
    if (request.url.includes("identity.netlify.com")) return { status: 200, contentType: "application/javascript", body: "" };
    if (request.url.startsWith(origin)) return "continue";
    if (request.url.startsWith("data:")) return "continue";
    return "fail";
  };
  fixture.initScript = IDENTITY_STUB;
  fixture.close = () => new Promise((r) => server.close(r));
  return fixture;
}

module.exports = { startFixture, seed, people, PRICING, today, dayOff, atOff };
