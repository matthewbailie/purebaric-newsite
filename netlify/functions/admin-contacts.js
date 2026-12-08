// Leads (admin): every route behind admin auth (NF1), Cache-Control: no-store, no stack in a 500 (NF3).
//   GET    /api/admin/contacts[?view=active|archived|converted|not_real]   rows + counts (R4)
//   POST   /api/admin/contacts                                              add a lead (R1, R2)
//   GET    /api/admin/contacts/:id                                          lead + history + related (R5)
//   PATCH  /api/admin/contacts/:id                                          edit, Clear follow-up, Do not contact (R6, R8, R13)
//   POST   /api/admin/contacts/:id/notes          PATCH|DELETE .../notes/:noteId   (R7)
//   POST   /api/admin/contacts/:id/touches                                  log contact (R8)
//   POST   /api/admin/contacts/:id/archive | unarchive | not-real | real     (R9, R18)
// Rules live in _lib/leads.js. List reads never write.
const storage = require("./_lib/storage");
const { requireAuth } = require("./_lib/admin");
const L = require("./_lib/leads");
const IL = require("./_lib/internal-lead");

function json(statusCode, body) {
  return { statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) };
}
function parseJson(event) {
  if (!event.body) return {};
  try { const v = JSON.parse(event.body); return v && typeof v === "object" ? v : {}; } catch { return null; }
}
// /api/admin/contacts/<id>/<action>/<sub>  or  /.netlify/functions/admin-contacts/<id>/...
function route(event) {
  const parts = String(event.path || "").split("/").filter(Boolean);
  const i = parts.findIndex((s) => s === "contacts" || s === "admin-contacts");
  const rest = i >= 0 ? parts.slice(i + 1).map(decodeURIComponent) : [];
  return { id: rest[0] || null, action: rest[1] || null, sub: rest[2] || null };
}

// Kept for test/admin-contacts.test.js (the #43 list shape).
function mapContact(row) {
  if (!row || typeof row !== "object") return null;
  const phone = String(row.phone || "").trim();
  const landing = (row.leadSource && row.leadSource.landingPath) || row.sourcePage || "";
  const out = {
    id: row.id ? String(row.id) : "",
    name: String(row.name || ""),
    email: String(row.email || ""),
    message: String(row.message || ""),
    createdAt: row.createdAt ? String(row.createdAt) : "",
    sourcePage: String(landing || ""),
    topic: String(row.topic || ""),
    internal: !!row.internal,
  };
  if (phone) out.phone = phone;
  return out;
}
function normalizeContactList(rows) {
  const list = Array.isArray(rows) ? rows.map(mapContact).filter(Boolean) : [];
  return list.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

async function safe(fn, fallback) {
  try { return await fn(); } catch (err) { console.error("admin-contacts read", err && err.message); return fallback; }
}
async function others() {
  const [rows, waitlist, bookings, customers, rentals] = await Promise.all([
    storage.listContactMessages(),
    safe(() => storage.listWaitlist(), []),
    safe(() => storage.listBookings(), []),
    safe(() => storage.listManualCustomers(), []),
    safe(() => storage.listRentals(), []),
  ]);
  return { rows: rows.filter((r) => r && typeof r === "object" && r.id), waitlist, bookings, customers, rentals };
}
async function suppressedSet() {
  const list = await safe(() => storage.listPromoSuppressions(), []);
  return new Set(list.map((s) => s && s.id).filter(Boolean));
}
function present(row, ctx, suppressed) {
  const lead = L.deriveFromRentals(L.normalizeLead(row), ctx.rentals, ctx.customers);
  if (!lead) return null;
  const email = L.normEmail(lead.email);
  lead.unsubscribed = !lead.doNotContact && !!email && suppressed.has(email);
  return lead;
}
async function history(leadId, text, by) {
  try { await storage.appendLeadHistory(leadId, { text, by }); } catch (err) { console.error("lead history", err && err.message); }
}
function duplicateFrom(candidate, ctx, selfId) {
  return L.findDuplicate(candidate, { leads: ctx.rows.map(L.normalizeLead).filter(Boolean), waitlist: ctx.waitlist, bookings: ctx.bookings, customers: ctx.customers, rentals: ctx.rentals }, { selfId });
}
const notFound = () => json(404, { error: "not_found" });

exports.handler = async (event, context) => {
  const authErr = await requireAuth(event, context);
  if (authErr) return { ...authErr, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } };

  const method = event.httpMethod;
  const { id, action, sub } = route(event);
  const q = event.queryStringParameters || {};
  const nowMs = Date.now();
  try {
    const by = "Owner";
    if (method === "GET" && !id) {
      const ctx = await others();
      const suppressed = await suppressedSet();
      const all = ctx.rows.map((r) => present(r, ctx, suppressed)).filter(Boolean);
      const today = L.mtDay(nowMs);
      const view = L.STATUSES.includes(q.view) ? q.view : null;
      const leads = view ? L.listView(all, { view, q: q.q, sort: q.sort, due: q.due === "1", today }) : L.sortLeads(all, { today });
      return json(200, { leads, counts: L.viewCounts(all), due: L.dueCount(all, today), today, updatedAt: new Date(nowMs).toISOString() });
    }

    if (method === "POST" && !id) {
      const body = parseJson(event);
      if (!body) return json(400, { error: "invalid_json" });
      const { errors, value } = L.validateLead(body, { nowMs });
      if (Object.keys(errors).length) return json(400, { error: "validation", fields: errors });
      const ctx = await others();
      const dup = duplicateFrom(value, ctx, null);
      if (dup && dup.block) return json(409, dup.block);
      if (dup && dup.warn && body.confirm !== true) return json(200, { saved: false, ...dup.warn });
      const lead = L.createManualLead(value, { nowMs, by, pastCustomer: !!(dup && dup.warn && dup.warn.pastCustomer) });
      await storage.putContactRecord(lead);
      await history(lead.id, "Added by hand", by);
      return json(201, { saved: true, lead: L.normalizeLead(lead) });
    }

    if (!id) return json(405, { error: "method_not_allowed" });
    const row = await storage.getContactRecord(id);
    if (!row) return notFound();

    if (method === "GET" && !action) {
      const ctx = await others();
      const lead = present(row, ctx, await suppressedSet());
      const hist = await safe(() => storage.listLeadHistory(id), []);
      const related = {
        bookings: ctx.bookings.filter((b) => b && L.sharedIdentity(lead, b)).map((b) => ({ id: b.id, createdAt: b.createdAt || "", status: b.status || "" })),
        waitlist: ctx.waitlist.filter((w) => w && L.sharedIdentity(lead, w)).map((w) => ({ id: w.id, createdAt: w.createdAt || "", status: w.status || "" })),
      };
      return json(200, { lead, history: hist, related });
    }

    if (method === "PATCH" && !action) {
      const body = parseJson(event);
      if (!body) return json(400, { error: "invalid_json" });
      if (typeof body.internal === "boolean") { // R9 Mark as test / Not a test
        const next = { ...row, ...IL.adminMarkPatch(body.internal, new Date(nowMs).toISOString()), updatedAt: new Date(nowMs).toISOString() };
        await storage.putContactRecord(next);
        await history(id, body.internal ? IL.HISTORY_MARKED_TEST : IL.HISTORY_MARKED_REAL, by);
        return json(200, { lead: L.normalizeLead(next) });
      }
      if ("doNotContact" in body) {
        const on = body.doNotContact === true;
        const next = { ...row, doNotContact: on, updatedAt: new Date(nowMs).toISOString() };
        const email = L.normEmail(row.email);
        if (on && email) {
          await storage.removePromoSubscriber(email);
          await storage.addPromoSuppression(email, "do_not_contact");
        }
        await storage.putContactRecord(next);
        await history(id, on ? "Marked Do not contact" : "Contact allowed again", by);
        return json(200, { lead: L.normalizeLead(next) });
      }
      const res = L.applyEdit(row, body, { nowMs });
      if (res.errors) return json(400, { error: "validation", fields: res.errors });
      if (!res.changed.length) return json(200, { lead: L.normalizeLead(row), changed: [] });
      // Re-check duplicates only for what changed: his own unchanged email must not match his own
      // rental request or waitlist entry (that link is shown on the detail, not blocked).
      const idChanged = res.changed.filter((k) => ["email", "phone", "link"].includes(k));
      const nameChanged = res.changed.some((k) => ["name", "channel"].includes(k));
      const edited = L.normalizeLead(res.lead);
      if (idChanged.length || (nameChanged && !L.hasIdentifier(edited))) {
        const ctx = await others();
        const candidate = { ...edited };
        for (const k of ["email", "phone", "link"]) if (!idChanged.includes(k)) candidate[k] = "";
        const dup = duplicateFrom(candidate, ctx, id);
        if (dup && dup.block) return json(409, dup.block);
        if (dup && dup.warn && body.confirm !== true) return json(200, { saved: false, ...dup.warn });
      }
      await storage.putContactRecord(res.lead);
      await history(id, L.editHistoryText(res.changed, res.lead), by);
      return json(200, { lead: L.normalizeLead(res.lead), changed: res.changed });
    }

    if (action === "notes") {
      const lead = L.normalizeLead(row);
      const body = method === "DELETE" ? {} : parseJson(event);
      if (!body) return json(400, { error: "invalid_json" });
      const stamp = new Date(nowMs).toISOString();
      if (method === "POST" && !sub) {
        const err = L.validateNote(body.text);
        if (err) return json(400, { error: "validation", fields: { text: err } });
        const r = body.restore && typeof body.restore === "object" ? body.restore : null; // Undo after a delete
        const note = { id: r && r.id ? String(r.id) : L.newId(), text: String(body.text).trim(), at: r && r.at ? String(r.at) : stamp, by: r && r.by ? String(r.by) : by, editedAt: r && r.editedAt ? String(r.editedAt) : null };
        const notes = [...lead.notes.filter((n) => n.id !== note.id), note].sort((a, b) => String(a.at).localeCompare(String(b.at)));
        await storage.putContactRecord({ ...row, notes, updatedAt: stamp });
        return json(201, { note });
      }
      const idx = lead.notes.findIndex((n) => n.id === sub);
      if (!sub || idx < 0) return notFound();
      if (method === "PATCH") {
        const err = L.validateNote(body.text);
        if (err) return json(400, { error: "validation", fields: { text: err } });
        const note = { ...lead.notes[idx], text: String(body.text).trim(), editedAt: stamp };
        const notes = lead.notes.map((n, i) => (i === idx ? note : n));
        await storage.putContactRecord({ ...row, notes, updatedAt: stamp });
        return json(200, { note });
      }
      if (method === "DELETE") {
        const removed = lead.notes[idx];
        await storage.putContactRecord({ ...row, notes: lead.notes.filter((_, i) => i !== idx), updatedAt: stamp });
        return json(200, { deleted: removed.id, note: removed });
      }
      return json(405, { error: "method_not_allowed" });
    }

    if (method !== "POST") return json(405, { error: "method_not_allowed" });
    const body = parseJson(event);
    if (!body) return json(400, { error: "invalid_json" });

    if (action === "touches") {
      const res = L.applyTouch(row, body, { nowMs, by });
      if (res.errors) return json(400, { error: "validation", fields: res.errors });
      await storage.putContactRecord(res.lead);
      await history(id, `Contact logged · ${touchLabel(res.touch.how)}`, by);
      return json(201, { lead: L.normalizeLead(res.lead), touch: res.touch });
    }
    const ops = {
      archive: () => L.archive(row, body, { nowMs }),
      unarchive: () => L.unarchive(row, { nowMs }),
      "not-real": () => L.markNotReal(row, body, { nowMs }),
      real: () => L.markReal(row, { nowMs }),
    };
    const texts = { archive: "Archived", unarchive: "Unarchived", "not-real": "Marked not a real lead", real: "Marked as a real lead again" };
    if (!ops[action]) return notFound();
    const res = ops[action]();
    if (res.errors) return json(400, { error: "validation", fields: res.errors });
    await storage.putContactRecord(res.lead);
    await history(id, texts[action], by);
    return json(200, { lead: L.normalizeLead(res.lead) });
  } catch (err) {
    console.error("admin-contacts error", err && err.message);
    return json(500, { error: "internal_error" });
  }
};

function touchLabel(how) {
  return { call: "Call", text: "Text", email: "Email", messenger: "Messenger", in_person: "In person", other: "Other" }[how] || "Other";
}

exports.mapContact = mapContact;
exports.normalizeContactList = normalizeContactList;
exports.route = route;
