// Local Phase B fixture: the real admin.html from the worktree on 127.0.0.1, FAKE initials-only data,
// Identity stubbed, every outside request refused. Contacts go through the real admin-contacts handler
// over the in-memory store; bookings / waitlist PATCH apply the real adminMarkPatch in memory.
// Never a preview, never Blobs. Usage: const f = await startFixture(); f.mode = {...}
const fs = require("fs");
const http = require("http");
const path = require("path");
const ROOT = process.env.FX_ROOT || path.join(__dirname, "..", "..");
const { memStorage, loadLeadHandlers, call } = require("./leads-mem");
const IL = require("../../netlify/functions/_lib/internal-lead");
const mt = (day, hm = "10:00") => new Date(Date.parse(`${day}T${hm}:00-07:00`)).toISOString();

function seed() {
  const b = (id, first, last, created, over = {}) => ({ id, firstName: first, lastName: last, email: "", phone: "", city: "Lehi", zip: "84043", status: "new", bookingMode: "book",
    createdAt: created, chamberStyle: "lying", internal: false, internalSource: "", ...over });
  const bookings = [
    b("bk-a", "A.", "Q.", mt("2026-12-05"), { startDate: "2027-01-12", endDate: "2027-04-12", rentalLength: "1 month", leadSource: { channel: "Organic search" } }),
    b("bk-b", "M.", "T.", mt("2026-12-06", "09:30"), { startDate: "2027-01-15", endDate: "2027-07-15", rentalLength: "6 months", leadSource: { channel: "Facebook Marketplace" } }),
    b("bk-c", "R.", "K.", mt("2026-12-06", "12:00"), { status: "lead", bookingMode: "lead", city: "Saratoga Springs", zip: "84045", rentalLength: "1 month", leadSource: { channel: "Referral" } }),
    b("bk-d", "TEST", "", mt("2026-12-07", "10:00"), { startDate: "2027-01-20", endDate: "2027-02-20", rentalLength: "1 month", leadSource: { channel: "Direct" } }),
    b("bk-e", "TEST", "Weekly", mt("2026-12-07", "07:06"), { startDate: "2026-12-08", endDate: "2027-04-08", rentalLength: "4 months", internal: true, internalSource: "pbtest", leadSource: { channel: "Direct" } }),
  ];
  const w = (id, name, created, over = {}) => ({ id, name, email: "", phone: "", zip: "84043", status: "queued", createdAt: created, internal: false, internalSource: "", ...over });
  const waitlist = [
    w("wl-a", "C. P.", mt("2026-11-20")), w("wl-b", "D. S.", mt("2026-11-28"), { zip: "84045" }),
    w("wl-c", "TEST", mt("2026-12-06")), w("wl-d", "TEST Pixel", mt("2026-12-05"), { internal: true, internalSource: "pbtest" }),
  ];
  const contacts = [
    { id: "ld-a", name: "B. L.", customerType: "home", createdAt: mt("2026-12-04"), firstContactAt: mt("2026-12-04"), followUpOn: "2026-12-06", topic: "General", message: "", internal: false, internalSource: "" },
    { id: "ld-b", origin: "manual", manual: true, name: "E. R.", type: "home", channel: "marketplace", createdAt: mt("2026-12-05"), firstContactAt: mt("2026-12-05"), followUpOn: "2026-12-07", status: "active", internal: false },
    { id: "ld-c", name: "TEST", customerType: "home", createdAt: mt("2026-12-06"), firstContactAt: mt("2026-12-06"), followUpOn: "2026-12-08", topic: "General", message: "", internal: false, internalSource: "" },
    { id: "ld-d", origin: "manual", manual: true, name: "TEST Lead", type: "home", channel: "email", createdAt: mt("2026-12-06", "11:00"), firstContactAt: mt("2026-12-06", "11:00"), followUpOn: "2026-12-08", status: "active", internal: true, internalSource: "pbtest" },
  ];
  const pr = (email, created, over = {}) => ({ id: email, email, name: "", source: "homepage", createdAt: created, internal: false, internalSource: "", ...over });
  const promo = [
    pr("a@example.com", mt("2026-12-03")), pr("b@example.com", mt("2026-12-05"), { source: "waitlist" }),
    pr("tester@example.com", mt("2026-12-07"), { internal: true, internalSource: "pbtest" }),
  ];
  return { bookings, waitlist, contacts, promo };
}
const CHAMBERS = [{ id: "ch1", name: "Lying chamber A (fake)", type: "lying", status: "active" }];
const IDENTITY_STUB = `(function(){var h={};var user={email:'owner@example.com',user_metadata:{full_name:'Owner'},jwt:async function(){return 'fixture'},token:{access_token:'fixture'}};
window.netlifyIdentity={on:function(e,cb){(h[e]=h[e]||[]).push(cb);if(e==='init')setTimeout(function(){cb(user)},30)},
currentUser:function(){return user},open:function(){},close:function(){},logout:function(){},init:function(){}};
window.__errs=[];window.addEventListener('error',function(e){window.__errs.push(String(e.message))});window.addEventListener('unhandledrejection',function(e){window.__errs.push('rej '+String(e.reason&&e.reason.message||e.reason))});})();`;
const TYPES = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".webp": "image/webp", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".webmanifest": "application/json" };

async function startFixture() {
  const f = { mode: {}, requests: [] };
  f.reset = () => { const s = seed(); f.db = s; f.mem = memStorage({ contacts: s.contacts, bookings: s.bookings, waitlist: s.waitlist }); f.handlers = loadLeadHandlers(f.mem); f.mode = {}; f.requests = []; };
  f.reset();
  async function api(method, url, body) {
    const u = new URL(url, "http://x"); const p = u.pathname; const q = Object.fromEntries(u.searchParams); const m = f.mode;
    f.requests.push(`${method} ${p}`);
    const parsed = body ? JSON.parse(body) : undefined;
    if (method !== "GET" && m.failWrites) return { status: 500, body: { error: "internal_error" } };
    if (p.startsWith("/api/admin/contacts")) {
      if (method === "GET" && p === "/api/admin/contacts" && m.leadsError) return { status: 500, body: { error: "internal_error" } };
      if (method === "GET" && p === "/api/admin/contacts" && m.leadsLoading) return null;
      const r = await call(f.handlers.contacts.handler, method, p, parsed, q);
      return { status: r.status, body: r.body };
    }
    const mark = (list, id) => { const rec = list.find((x) => x.id === id); if (!rec) return null; Object.assign(rec, IL.adminMarkPatch(parsed.internal)); return rec; };
    let mm;
    if ((mm = /^\/api\/admin\/bookings\/([^/]+)$/.exec(p)) && method === "PATCH") { const r = mark(f.db.bookings, mm[1]); return r ? { status: 200, body: { booking: r } } : { status: 404, body: {} }; }
    if ((mm = /^\/api\/admin\/waitlist\/([^/]+)$/.exec(p)) && method === "PATCH") { const r = mark(f.db.waitlist, mm[1]); return r ? { status: 200, body: { entry: r } } : { status: 404, body: {} }; }
    if (method !== "GET") return { status: 403, body: { error: "fixture_read_only" } };
    if (m.allError && p !== "/api/admin/layout") return { status: 500, body: {} };
    if (m.bookingsEmptyBody && p === "/api/admin/bookings") return { status: 200, body: {} };
    if (p === "/api/admin/bookings" && m.noTestBookings) return { status: 200, body: { bookings: f.db.bookings.filter((b) => !IL.isStoredInternalLead(b)) } };
    if (p === "/api/admin/bookings") { if (m.bookingsError) return { status: 500, body: {} }; if (m.bookingsLoading) return null; return { status: 200, body: { bookings: f.db.bookings } }; }
    if (p === "/api/admin/promo-list") return { status: 200, body: { subscribers: f.db.promo } };
    if (p === "/api/admin/waitlist") return { status: 200, body: { waitlist: f.db.waitlist } };
    if (p === "/api/admin/chambers") return { status: 200, body: { chambers: CHAMBERS } };
    if (p === "/api/admin/rentals") return { status: 200, body: { rentals: [] } };
    if (p === "/api/admin/layout") return { status: 200, body: { orders: {} } };
    if (p === "/api/admin/customers") return { status: 200, body: { customers: [] } };
    for (const k of ["machines", "reviews", "routes", "campaigns", "notifications"]) if (p === `/api/admin/${k}`) return { status: 200, body: { [k]: [] } };
    return { status: 200, body: {} };
  }
  const server = http.createServer(async (req, res) => {
    try {
      const url = req.url;
      if (url.startsWith("/api/")) {
        let body = ""; for await (const c of req) body += c;
        const r = await api(req.method, url, body || undefined);
        if (!r) return; // never answers (loading state)
        res.writeHead(r.status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        return res.end(JSON.stringify(r.body));
      }
      let p = decodeURIComponent(new URL(url, "http://x").pathname);
      if (p === "/" || p === "/admin") p = "/admin.html";
      const file = path.join(ROOT, p);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
      fs.createReadStream(file).pipe(res);
    } catch (err) { res.writeHead(500); res.end(); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  f.origin = `http://127.0.0.1:${server.address().port}`;
  f.url = `${f.origin}/admin.html`;
  f.onRequest = (rq) => rq.url.includes("identity.netlify.com") ? { status: 200, contentType: "application/javascript", body: "" } : (rq.url.startsWith(f.origin) || rq.url.startsWith("data:")) ? "continue" : "fail";
  f.initScript = IDENTITY_STUB;
  f.close = () => { server.closeAllConnections && server.closeAllConnections(); return new Promise((r) => server.close(r)); };
  return f;
}
module.exports = { startFixture, seed };
