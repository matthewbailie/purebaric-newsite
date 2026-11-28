// In-memory stand-in for netlify/functions/_lib/storage.js, used by the Leads tests and the
// local screenshot fixture. Nothing here touches Netlify Blobs: localhost and previews write the
// PRODUCTION store, so the Leads handlers are only ever run against this map in tests.
const path = require("path");
const Module = require("module");

const FN = path.join(__dirname, "..", "..", "netlify", "functions");

function memStorage(seed = {}) {
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const db = {
    contacts: new Map((seed.contacts || []).map((r) => [r.id, clone(r)])),
    history: (seed.history || []).map(clone),
    waitlist: (seed.waitlist || []).map(clone),
    bookings: (seed.bookings || []).map(clone),
    customers: (seed.customers || []).map(clone),
    rentals: new Map((seed.rentals || []).map((r) => [r.id, clone(r)])),
    promo: new Map((seed.promo || []).map((e) => [e, { email: e }])),
    suppress: new Map(),
    calls: [],
    fail: {}, // name -> true makes that storage call throw (failure-state tests)
  };
  let seq = 0;
  const guard = (name, fn) => async (...args) => {
    db.calls.push(name);
    if (db.fail[name]) throw new Error(`${name} failed (test)`);
    return fn(...args);
  };
  const api = {
    STORES: { rentals: "rentals" },
    listContactMessages: guard("listContactMessages", async () => [...db.contacts.values()].map(clone)),
    getContactRecord: guard("getContactRecord", async (id) => clone(db.contacts.get(id)) || null),
    putContactRecord: guard("putContactRecord", async (rec) => { db.contacts.set(rec.id, clone(rec)); return clone(rec); }),
    appendLeadHistory: guard("appendLeadHistory", async (leadId, entry) => {
      const row = { leadId, at: new Date(Date.now() + seq++).toISOString(), by: entry.by || "Owner", text: entry.text };
      db.history.push(row);
      return row;
    }),
    listLeadHistory: guard("listLeadHistory", async (leadId) => db.history.filter((h) => h.leadId === leadId).slice().reverse().map(clone)),
    listWaitlist: guard("listWaitlist", async () => db.waitlist.map(clone)),
    listBookings: guard("listBookings", async () => db.bookings.map(clone)),
    updateBooking: guard("updateBooking", async (id, patch) => { const b = db.bookings.find((x) => x.id === id); if (b) Object.assign(b, patch); return clone(b); }),
    listManualCustomers: guard("listManualCustomers", async () => db.customers.map(clone)),
    listRentals: guard("listRentals", async () => [...db.rentals.values()].map(clone)),
    getRental: guard("getRental", async (id) => clone(db.rentals.get(id)) || null),
    createRental: guard("createRental", async (data) => {
      const r = { id: `r-${++seq}`, status: "scheduled", createdAt: new Date().toISOString(), ...clone(data) };
      db.rentals.set(r.id, r);
      return clone(r);
    }),
    updateRental: guard("updateRental", async (id, patch) => {
      const r = db.rentals.get(id);
      if (!r) return null;
      Object.assign(r, clone(patch));
      return clone(r);
    }),
    findRentalConflict: guard("findRentalConflict", async ({ chamberId, machineId, startDate, endDate }) => {
      for (const r of db.rentals.values()) {
        if (r.status === "cancelled") continue;
        if (chamberId && r.chamberId !== chamberId) continue;
        if (machineId && r.machineId !== machineId) continue;
        if (r.startDate <= endDate && startDate <= r.endDate) return clone(r);
      }
      return null;
    }),
    store: () => ({ delete: async (id) => { db.calls.push("store.delete"); db.rentals.delete(id); } }),
    removePromoSubscriber: guard("removePromoSubscriber", async (email) => { db.promo.delete(String(email).toLowerCase()); }),
    addPromoSuppression: guard("addPromoSuppression", async (email, reason) => { db.suppress.set(String(email).toLowerCase(), { id: String(email).toLowerCase(), reason }); }),
    listPromoSuppressions: guard("listPromoSuppressions", async () => [...db.suppress.values()].map(clone)),
    isPromoSuppressed: guard("isPromoSuppressed", async (email) => db.suppress.has(String(email).toLowerCase())),
    addPromoSubscriber: guard("addPromoSubscriber", async (email) => {
      const e = String(email).toLowerCase();
      if (db.suppress.has(e)) return null;
      db.promo.set(e, { email: e });
      return { email: e };
    }),
  };
  return { db, api };
}

const adminStub = (authorized = true) => ({
  requireAuth: async () => (authorized ? null : { statusCode: 401, body: JSON.stringify({ error: "unauthorized" }) }),
  parseBody: (e) => (e.body ? JSON.parse(e.body) : {}),
  parsePathSegments: (e, seg) => {
    const parts = String(e.path || "").split("/").filter(Boolean);
    const i = parts.indexOf(seg);
    return { id: i >= 0 ? parts[i + 1] || null : null, action: i >= 0 ? parts[i + 2] || null : null };
  },
  json: (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
});

// Load a function file with its _lib modules swapped for the given stubs.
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
  try {
    const file = path.join(FN, handlerFile);
    delete require.cache[file];
    return require(file);
  } finally { Module._load = orig; }
}

function loadLeadHandlers(mem, { authorized = true } = {}) {
  const admin = adminStub(authorized);
  const contacts = loadWithStubs("admin-contacts.js", { "_lib/storage": mem.api, "_lib/admin": admin });
  const rentals = loadWithStubs("admin-rentals.js", {
    "_lib/storage": mem.api,
    "_lib/admin": admin,
    "_lib/stripe-billing-job": { isStale: async () => false, runBillingSync: async () => {} },
  });
  const submit = loadWithStubs("contact-submit.js", {
    "_lib/storage": mem.api,
    "_lib/email": { send: async () => ({ ok: true }) },
  });
  return { contacts, rentals, submit };
}

// Call a handler like Netlify would.
async function call(handler, method, p, body, query = {}) {
  const res = await handler({ httpMethod: method, path: p, body: body === undefined ? undefined : JSON.stringify(body), queryStringParameters: query, headers: { "content-type": "application/json" } }, {});
  let parsed = null;
  try { parsed = res.body ? JSON.parse(res.body) : null; } catch { parsed = res.body; }
  return { status: res.statusCode, headers: res.headers || {}, body: parsed, raw: res.body };
}

module.exports = { memStorage, adminStub, loadWithStubs, loadLeadHandlers, call };
