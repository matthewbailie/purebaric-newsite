// Leads (spec: product/leads-management/spec.md v4, R1-R28). Pure rules only, no storage, so every
// rule is unit tested (test/leads-acceptance.test.js). Records live in the `contacts` Blobs store;
// contact-form rows written before this change are read through normalizeLead() and never rewritten
// on a read (R3: list reads never write). History stores field names, never values (R6).
const crypto = require("crypto");
const { isStoredInternalLead, isPossibleTest } = require("./internal-lead");

const TZ = "America/Denver";
// Rows saved before the Leads release have no followUpOn. Only those that arrived on or after this literal day
// (14 days before the 2026-11-28 deploy day) start due, on their arrival day; older ones start with no date, so
// the Home count and the nav badge don't jump with old, mostly handled messages (T17d). A stored value, even null, is never changed.
const LEGACY_FOLLOW_UP_CUTOFF = "2026-11-14";
const CHANNELS = ["messenger", "email", "text", "call", "marketplace", "other"];
const NAME_ONLY_CHANNELS = ["marketplace", "messenger", "call"];
const TYPES = ["home", "business"];
const PAID = ["paid", "organic", "unknown"];
const SERVICEABLE = ["yes", "no", "not_set"];
const STATUSES = ["active", "archived", "converted", "not_real"];
const ARCHIVE_REASONS = ["no_response", "not_interested", "other_provider", "out_of_area", "other"];
const NOT_REAL_REASONS = ["spam", "bot_junk", "duplicate", "internal"];
const TOUCH_HOW = ["call", "text", "email", "messenger", "in_person", "other"];
const NOTE_MAX = 2000;
const NAME_MAX = 120;
const BUSINESS_MAX = 120;
const LINK_MAX = 500;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Fields a PATCH may change. firstContactAt is deliberately absent (R6: it sets the count week).
const EDITABLE = ["name", "type", "channel", "paid", "email", "phone", "link", "businessName", "serviceable", "followUpOn"];
const FIELD_LABEL = {
  name: "Name", type: "Home or Business", channel: "Channel", paid: "Paid or organic", email: "Email",
  phone: "Phone", link: "Link", businessName: "Business name", serviceable: "Serviceable", followUpOn: "Follow-up date",
};

// ───────── Dates (America/Denver) ─────────
function mtParts(ms) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
}
function mtDay(input) {
  const ms = typeof input === "number" ? input : Date.parse(input);
  if (!Number.isFinite(ms)) return "";
  const p = mtParts(ms);
  return `${p.year}-${p.month}-${p.day}`;
}
// Noon MT on a calendar day, as an ISO instant (DST-safe: noon never crosses a day boundary).
function mtNoonIso(day) {
  for (const off of [7, 6]) {
    const ms = Date.parse(`${day}T${String(12 + off).padStart(2, "0")}:00:00.000Z`);
    const p = mtParts(ms);
    if (`${p.year}-${p.month}-${p.day}` === day && p.hour === "12") return new Date(ms).toISOString();
  }
  return new Date(Date.parse(`${day}T19:00:00.000Z`)).toISOString();
}
function isDay(s) {
  if (!DATE_RE.test(String(s || ""))) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// ───────── Identity (R2) ─────────
function normEmail(e) {
  const s = String(e || "").trim().toLowerCase();
  return EMAIL_RE.test(s) ? s : "";
}
function phoneKey(p) {
  const d = String(p || "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
}
function normLink(u) {
  let s = String(u || "").trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").replace(/^m\./, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
  return s;
}
function identityOf(rec) {
  return { email: normEmail(rec && rec.email), phone: phoneKey(rec && rec.phone), link: normLink(rec && rec.link) };
}
function hasIdentifier(rec) {
  const i = identityOf(rec);
  return !!(i.email || i.phone || i.link);
}
function sameName(a, b) {
  const n = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
  return !!n(a) && n(a) === n(b);
}
// Which identifier two records share, or "".
function sharedIdentity(a, b) {
  const x = identityOf(a), y = identityOf(b);
  if (x.phone && x.phone === y.phone) return "phone";
  if (x.email && x.email === y.email) return "email";
  if (x.link && x.link === y.link) return "link";
  return "";
}

// ───────── Normalizing stored rows ─────────
function typeFromAnswer(row) {
  const t = String(row.type || row.rentalType || row.customerType || "").toLowerCase();
  if (t === "home" || t === "residential") return "home";
  if (t === "business") return "business";
  return "unset";
}
// TEST/internal: one shared helper with constellation (T17e, T17g). An explicit flag wins either way;
// with no flag, a "test" name, a test email, or the owner's own address.
// Every stored row (contact-form or manual) as a lead. Pure: never writes back.
function normalizeLead(row) {
  if (!row || typeof row !== "object" || !row.id) return null;
  const createdAt = row.createdAt ? String(row.createdAt) : "";
  const firstContactAt = row.firstContactAt ? String(row.firstContactAt) : createdAt;
  const messages = Array.isArray(row.messages)
    ? row.messages.filter((m) => m && m.text).map((m) => ({ at: String(m.at || ""), text: String(m.text) }))
    : row.message ? [{ at: createdAt, text: String(row.message) }] : [];
  const origin = row.origin === "manual" || row.manual ? "manual" : "form";
  const status = STATUSES.includes(row.status) ? row.status : "active";
  let followUpOn = row.followUpOn;
  // Every new lead starts due on the day it arrived (T17c). Rows saved before this field existed read the same way,
  // but only if they arrived on or after the cutoff day (T17d).
  if (followUpOn === undefined) {
    const arrival = firstContactAt ? mtDay(firstContactAt) : null;
    followUpOn = arrival && arrival >= LEGACY_FOLLOW_UP_CUTOFF ? arrival : null;
  }
  const landing = (row.leadSource && row.leadSource.landingPath) || row.sourcePage || "";
  return {
    id: String(row.id),
    name: String(row.name || ""),
    email: String(row.email || "").trim(),
    phone: String(row.phone || "").trim(),
    link: String(row.link || "").trim(),
    type: typeFromAnswer(row),
    businessName: typeFromAnswer(row) === "business" ? String(row.businessName || "") : "",
    channel: CHANNELS.includes(row.channel) ? row.channel : origin === "form" ? "email" : "other",
    paid: PAID.includes(row.paid) ? row.paid : "unknown",
    serviceable: SERVICEABLE.includes(row.serviceable) ? row.serviceable : "not_set",
    origin,
    manual: origin === "manual",
    topic: String(row.topic || ""),
    sourcePage: String(landing || ""),
    internal: isStoredInternalLead(row),
    // "Possible test" tag (test-exclusion R6/R10): looks like a test, still counts until he marks it.
    possibleTest: !isStoredInternalLead(row) && isPossibleTest(row),
    createdAt,
    firstContactAt,
    status,
    prevStatus: STATUSES.includes(row.prevStatus) ? row.prevStatus : null,
    archiveReason: row.archiveReason || null,
    archivedAt: row.archivedAt || null,
    notRealReason: row.notRealReason || null,
    convertedAt: row.convertedAt || null,
    convertedRentalId: row.convertedRentalId || null,
    followUpOn: followUpOn && isDay(followUpOn) ? followUpOn : null,
    lastContactedAt: row.lastContactedAt || null,
    lastContactedHow: row.lastContactedHow || null,
    doNotContact: !!row.doNotContact,
    pastCustomer: !!row.pastCustomer,
    messages,
    lastMessageAt: messages.length ? messages[messages.length - 1].at : "",
    notes: Array.isArray(row.notes) ? row.notes.filter((n) => n && n.id) : [],
    touches: Array.isArray(row.touches) ? row.touches.filter(Boolean) : [],
    updatedAt: row.updatedAt || createdAt,
  };
}

// ───────── Validation (R1, R6, R19, R20) ─────────
// Returns { errors: { field: code }, value }. Codes: required, invalid, future, too_long, identifier.
function validateLead(input, { nowMs = Date.now(), partial = false, existing = null } = {}) {
  const src = input && typeof input === "object" ? input : {};
  const errors = {};
  const value = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(src, k);
  const take = (k) => (has(k) ? src[k] : existing ? existing[k] : undefined);
  const str = (v) => (v == null ? "" : String(v).trim());

  if (!partial || has("name")) {
    const name = str(src.name);
    if (!name) errors.name = "required";
    else if (name.length > NAME_MAX) errors.name = "too_long";
    value.name = name;
  }
  if (!partial || has("type")) {
    if (!TYPES.includes(src.type)) errors.type = "required";
    value.type = src.type;
  }
  if (!partial || has("channel")) {
    if (!CHANNELS.includes(src.channel)) errors.channel = "required";
    value.channel = src.channel;
  }
  if (!partial || has("paid")) {
    const p = src.paid == null || src.paid === "" ? "unknown" : src.paid;
    if (!PAID.includes(p)) errors.paid = "invalid";
    value.paid = p;
  }
  for (const k of ["email", "phone", "link"]) {
    if (!partial || has(k)) value[k] = str(src[k]);
  }
  if (value.email && !normEmail(value.email)) errors.email = "invalid";
  if (value.phone && !phoneKey(value.phone)) errors.phone = "invalid";
  if (value.link && (value.link.length > LINK_MAX || !/^https?:\/\/\S+$/i.test(value.link))) errors.link = "invalid";
  // Identifier group: an email, phone or link, except name-only for Marketplace, Messenger and Call.
  const channel = take("channel");
  const merged = { email: take("email"), phone: take("phone"), link: take("link") };
  if (!errors.channel && !hasIdentifier(merged) && !NAME_ONLY_CHANNELS.includes(channel) && !errors.email && !errors.phone && !errors.link) {
    errors.identifier = "identifier";
  }
  const type = take("type");
  if (!partial || has("businessName") || has("type")) {
    const biz = type === "business" ? str(take("businessName")) : "";
    if (biz.length > BUSINESS_MAX) errors.businessName = "too_long";
    value.businessName = biz; // R20: hidden and not sent for Home
  }
  if (!partial || has("serviceable")) {
    const s = src.serviceable == null || src.serviceable === "" ? "not_set" : src.serviceable;
    if (!SERVICEABLE.includes(s)) errors.serviceable = "invalid";
    value.serviceable = s;
  }
  if (!partial || has("followUpOn")) {
    const f = src.followUpOn == null || src.followUpOn === "" ? null : String(src.followUpOn);
    if (f && !isDay(f)) errors.followUpOn = "invalid";
    value.followUpOn = f;
  }
  if (!partial) {
    const today = mtDay(nowMs);
    const d = src.firstContactOn == null || src.firstContactOn === "" ? today : String(src.firstContactOn);
    if (!isDay(d)) errors.firstContactOn = "invalid";
    else if (d > today) errors.firstContactOn = "future";
    value.firstContactOn = d;
    const note = str(src.note);
    if (note.length > NOTE_MAX) errors.note = "too_long";
    value.note = note;
  }
  return { errors, value };
}

// ───────── Duplicates (R2) ─────────
// others: { leads, waitlist, bookings, customers, rentals }. selfId is skipped (edit).
// Returns null, { block: {...409 body} } or { warn: {...200 body} }. Bodies carry ids only, never
// another person's details.
function findDuplicate(candidate, others = {}, { selfId = null } = {}) {
  const leads = (others.leads || []).filter((l) => l && l.id !== selfId);
  for (const l of leads) {
    const m = sharedIdentity(candidate, l);
    if (m) return { block: { error: "duplicate", match: m, recordType: "lead", leadId: l.id } };
  }
  const cand = identityOf(candidate);
  const emailOrPhone = (r) => {
    const i = identityOf(r);
    if (cand.email && i.email === cand.email) return "email";
    if (cand.phone && i.phone === cand.phone) return "phone";
    return "";
  };
  for (const w of others.waitlist || []) {
    const m = w && emailOrPhone(w);
    if (m) return { block: { error: "duplicate", match: m, recordType: "waitlist", id: w.id } };
  }
  for (const b of others.bookings || []) {
    if (!b || b.status === "lead" || b.bookingMode === "lead" || b.status === "converted") continue;
    const m = emailOrPhone(b);
    if (m) return { block: { error: "duplicate", match: m, recordType: "booking", id: b.id } };
  }
  const cust = findCustomerMatch(candidate, others);
  if (cust) return { warn: { warning: "past_customer", recordType: "customer", pastCustomer: true, id: cust.id || null } };
  if (!hasIdentifier(candidate)) {
    const same = leads.find((l) => !hasIdentifier(l) && sameName(l.name, candidate.name) && l.channel === candidate.channel);
    if (same) return { warn: { warning: "name_channel", match: "name_channel", leadId: same.id } };
  }
  return null;
}
// A customer record (manual customer or a stored rental's renter) with the same email or phone.
function findCustomerMatch(candidate, { customers = [], rentals = [] } = {}) {
  const cand = identityOf(candidate);
  if (!cand.email && !cand.phone) return null;
  const hit = (r) => {
    const i = identityOf(r);
    return (cand.email && i.email === cand.email) || (cand.phone && i.phone === cand.phone);
  };
  const c = customers.find((x) => x && hit(x));
  if (c) return { id: c.id || c.manualId || null };
  const r = rentals.find((x) => x && x.renter && hit(x.renter));
  if (r) return { id: null, rentalId: r.id };
  return null;
}

// ───────── Build and change records ─────────
function newId() { return crypto.randomUUID(); }

function createManualLead(value, { nowMs = Date.now(), by = "Owner", pastCustomer = false } = {}) {
  const nowIso = new Date(nowMs).toISOString();
  const today = mtDay(nowMs);
  const firstContactAt = value.firstContactOn === today ? nowIso : mtNoonIso(value.firstContactOn);
  const lead = {
    id: newId(),
    createdAt: nowIso,
    updatedAt: nowIso,
    manual: true,
    origin: "manual",
    name: value.name,
    type: value.type,
    channel: value.channel,
    paid: value.paid,
    email: value.email || "",
    phone: value.phone || "",
    link: value.link || "",
    businessName: value.type === "business" ? value.businessName || "" : "",
    serviceable: value.serviceable,
    firstContactAt,
    status: "active",
    followUpOn: value.followUpOn || mtDay(firstContactAt), // T17c
    lastContactedAt: null,
    lastContactedHow: null,
    doNotContact: false,
    pastCustomer: !!pastCustomer,
    messages: [],
    notes: value.note ? [{ id: newId(), text: value.note, at: nowIso, by, editedAt: null }] : [],
    touches: [],
  };
  return lead;
}

// A contact-form message (R3): append to the matching lead, else a new lead.
// Returns { lead, created, history: [text] }.
function applyFormMessage(rows, incoming, { nowMs = Date.now(), customers = [], rentals = [] } = {}) {
  const nowIso = new Date(nowMs).toISOString();
  const msg = { at: nowIso, text: String(incoming.message || "") };
  const leads = (rows || []).filter((r) => r && typeof r === "object" && r.id);
  const match = leads.find((r) => sharedIdentity(incoming, r));
  if (match) {
    const cur = normalizeLead(match);
    const lead = { ...match, messages: [...cur.messages, msg], message: match.message || msg.text, updatedAt: nowIso };
    // A test message from a lead already in Leads carries the test flag onto that lead, or the lead would
    // count as real (test-exclusion R9/R10). It never goes the other way: a real message cannot un-flag a
    // test lead, and Matthew's own choice (internalSource "admin") stands.
    if (incoming.internal === true && match.internalSource !== "admin" && match.internal !== true) {
      lead.internal = true;
      lead.internalSource = incoming.internalSource || "internal_flag";
    }
    const history = [];
    if (cur.status === "archived") {
      lead.status = "active";
      lead.archivedAt = null;
      lead.archiveReason = null;
      history.push("Unarchived: new message");
    }
    history.push("New message");
    return { lead, created: false, history };
  }
  const past = !!findCustomerMatch(incoming, { customers, rentals });
  const lead = {
    id: newId(),
    createdAt: nowIso,
    updatedAt: nowIso,
    origin: "form",
    manual: false,
    channel: "email",
    paid: "unknown",
    serviceable: "not_set",
    status: "active",
    firstContactAt: nowIso,
    followUpOn: mtDay(nowMs), // T17c: due on the day it arrived
    pastCustomer: past,
    notes: [],
    touches: [],
    ...incoming,
    messages: [msg],
  };
  return { lead, created: true, history: ["Added from contact form"] };
}

// PATCH (R6). Returns { errors } or { lead, changed: [field] }.
function applyEdit(row, body, { nowMs = Date.now() } = {}) {
  const src = body && typeof body === "object" ? body : {};
  if (Object.prototype.hasOwnProperty.call(src, "firstContactAt") || Object.prototype.hasOwnProperty.call(src, "firstContactOn")) {
    return { errors: { firstContactAt: "locked" } };
  }
  const cur = normalizeLead(row);
  const picked = {};
  for (const k of EDITABLE) if (Object.prototype.hasOwnProperty.call(src, k)) picked[k] = src[k];
  if (picked.type && picked.type !== "business" && !("businessName" in picked)) picked.businessName = "";
  const { errors, value } = validateLead(picked, { nowMs, partial: true, existing: cur });
  if (Object.keys(errors).length) return { errors };
  const changed = [];
  const next = { ...row };
  for (const [k, v] of Object.entries(value)) {
    const before = k === "type" ? cur.type : cur[k] == null ? "" : cur[k];
    const after = v == null ? "" : v;
    if (String(before) !== String(after)) { next[k] = v; changed.push(k); }
  }
  if (changed.length) next.updatedAt = new Date(nowMs).toISOString();
  return { lead: next, changed };
}
// "Phone edited" — field names only, never values (T6b).
function editHistoryText(changed, lead) {
  if (changed.length === 1 && changed[0] === "followUpOn") return lead && !lead.followUpOn ? "Follow-up cleared" : "Follow-up set";
  return changed.map((k) => `${FIELD_LABEL[k] || k} edited`).join(" · ");
}

function validateNote(text) {
  const t = String(text == null ? "" : text).trim();
  if (!t) return "required";
  if (t.length > NOTE_MAX) return "too_long";
  return "";
}

// R8: log a contact. Returns { errors } or { lead, touch }.
function applyTouch(row, body, { nowMs = Date.now(), by = "Owner" } = {}) {
  const src = body && typeof body === "object" ? body : {};
  const errors = {};
  if (!TOUCH_HOW.includes(src.how)) errors.how = "required";
  const atMs = src.at ? Date.parse(src.at) : nowMs;
  if (!Number.isFinite(atMs)) errors.at = "invalid";
  else if (atMs > nowMs + 60 * 1000) errors.at = "future";
  const f = src.followUpOn == null || src.followUpOn === "" ? null : String(src.followUpOn);
  if (f && !isDay(f)) errors.followUpOn = "invalid";
  const note = String(src.note || "").trim();
  if (note.length > NOTE_MAX) errors.note = "too_long";
  if (Object.keys(errors).length) return { errors };
  const cur = normalizeLead(row);
  const at = new Date(atMs).toISOString();
  const touch = { id: newId(), how: src.how, at, note, by };
  const lead = { ...row, touches: [...cur.touches, touch], lastContactedAt: at, lastContactedHow: src.how, updatedAt: new Date(nowMs).toISOString() };
  if (f) lead.followUpOn = f;
  else if (cur.followUpOn && cur.followUpOn <= mtDay(nowMs)) lead.followUpOn = null; // due/overdue clears
  return { lead, touch };
}

// ───────── Status changes (R9, R18, R10) ─────────
function archive(row, { reason, note } = {}, { nowMs = Date.now() } = {}) {
  if (reason != null && reason !== "" && !ARCHIVE_REASONS.includes(reason)) return { errors: { reason: "invalid" } };
  const cur = normalizeLead(row);
  if (cur.status !== "active") return { errors: { status: "not_active" } };
  return { lead: { ...row, status: "archived", archiveReason: reason || null, archiveNote: String(note || "").slice(0, NOTE_MAX), archivedAt: new Date(nowMs).toISOString(), updatedAt: new Date(nowMs).toISOString() } };
}
function unarchive(row, { nowMs = Date.now() } = {}) {
  const cur = normalizeLead(row);
  if (cur.status !== "archived") return { errors: { status: "not_archived" } };
  return { lead: { ...row, status: "active", archiveReason: null, archivedAt: null, updatedAt: new Date(nowMs).toISOString() } };
}
function markNotReal(row, { reason } = {}, { nowMs = Date.now() } = {}) {
  if (!NOT_REAL_REASONS.includes(reason)) return { errors: { reason: reason ? "invalid" : "required" } };
  const cur = normalizeLead(row);
  if (cur.status === "not_real") return { lead: row };
  return { lead: { ...row, status: "not_real", prevStatus: cur.status, notRealReason: reason, updatedAt: new Date(nowMs).toISOString() } };
}
function markReal(row, { nowMs = Date.now() } = {}) {
  const cur = normalizeLead(row);
  if (cur.status !== "not_real") return { lead: row };
  const back = cur.prevStatus && cur.prevStatus !== "not_real" ? cur.prevStatus : "active";
  return { lead: { ...row, status: back, prevStatus: null, notRealReason: null, updatedAt: new Date(nowMs).toISOString() } };
}
function markConverted(row, rentalId, { nowMs = Date.now() } = {}) {
  const cur = normalizeLead(row);
  return { lead: { ...row, status: "converted", prevStatus: cur.status === "converted" ? cur.prevStatus : cur.status, convertedAt: new Date(nowMs).toISOString(), convertedRentalId: rentalId, followUpOn: null, updatedAt: new Date(nowMs).toISOString() } };
}
// The rental made from this lead was cancelled or deleted: back to its prior state (T10f).
function revertConversion(row, rentalId, { nowMs = Date.now() } = {}) {
  const cur = normalizeLead(row);
  if (cur.status !== "converted" || cur.convertedRentalId !== rentalId) return null;
  const back = cur.prevStatus === "archived" ? "archived" : "active";
  return { ...row, status: back, prevStatus: null, convertedAt: null, convertedRentalId: null, updatedAt: new Date(nowMs).toISOString() };
}

// ───────── Reading: R11 derivation, views, sort, due, search ─────────
// At read, never stored: a non-cancelled rental for this person that started on/after first contact
// makes the lead Converted ("Became a customer"); an older or cancelled one marks Past customer.
function deriveFromRentals(lead, rentals = [], customers = []) {
  if (!lead || lead.status === "not_real") return lead;
  const out = { ...lead };
  const firstDay = mtDay(lead.firstContactAt);
  const mine = rentals.filter((r) => r && r.renter && sharedIdentity(lead, { email: r.renter.email, phone: r.renter.phone }) && sharedIdentity(lead, { email: r.renter.email, phone: r.renter.phone }) !== "link");
  if (lead.status !== "converted") {
    const after = mine.filter((r) => r.status !== "cancelled" && r.startDate && firstDay && r.startDate >= firstDay)
      .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))[0];
    if (after) {
      out.status = "converted";
      out.becameCustomerOn = after.startDate;
      out.convertedRentalId = after.id;
      out.derived = true;
    }
  }
  const older = mine.some((r) => r.id !== out.convertedRentalId && (r.status === "cancelled" || !firstDay || !r.startDate || r.startDate < firstDay));
  if (older || (out.status !== "converted" && findCustomerMatch(lead, { customers }))) out.pastCustomer = true;
  return out;
}

function isDue(lead, today) {
  return !!(lead && lead.status === "active" && !lead.doNotContact && !lead.internal && lead.followUpOn && lead.followUpOn <= today);
}
function dueCount(leads, today) {
  return (leads || []).filter((l) => isDue(l, today)).length;
}
// View counts leave out test records (test-exclusion R7); `internal` is isStoredInternalLead (normalizeLead).
function viewCounts(leads) {
  const c = { active: 0, archived: 0, converted: 0, not_real: 0 };
  for (const l of leads || []) if (c[l.status] != null && !l.internal) c[l.status]++;
  return c;
}
function matchesSearch(lead, q) {
  const needle = String(q || "").trim().toLowerCase();
  if (!needle) return true;
  const hay = [lead.name, lead.email, lead.businessName].map((s) => String(s || "").toLowerCase());
  if (hay.some((s) => s.includes(needle))) return true;
  const digits = needle.replace(/\D/g, "");
  return digits.length >= 3 && String(lead.phone || "").replace(/\D/g, "").includes(digits);
}
// Default sort (R4): overdue (oldest first), due today, then newest first contact. DNC sits with the rest.
function sortLeads(leads, { sort = "followup", today }) {
  const list = [...(leads || [])];
  const newest = (a, b) => String(b.firstContactAt || "").localeCompare(String(a.firstContactAt || ""));
  if (sort === "first_contact") return list.sort(newest);
  if (sort === "last_contacted") {
    return list.sort((a, b) => String(b.lastContactedAt || "").localeCompare(String(a.lastContactedAt || "")) || newest(a, b));
  }
  const rank = (l) => {
    if (!l.followUpOn || l.doNotContact || l.status !== "active") return 2;
    if (l.followUpOn < today) return 0;
    if (l.followUpOn === today) return 1;
    return 2;
  };
  return list.sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return a.followUpOn.localeCompare(b.followUpOn);
    return newest(a, b);
  });
}
function listView(allLeads, { view = "active", q = "", sort = "followup", due = false, today }) {
  let rows = allLeads.filter((l) => l.status === (STATUSES.includes(view) ? view : "active"));
  if (due) rows = rows.filter((l) => isDue(l, today));
  rows = rows.filter((l) => matchesSearch(l, q));
  return sortLeads(rows, { sort, today });
}

// ───────── Counting (R25) ─────────
// A lead that counts: not Not real. TEST/internal is dropped by the shared lead counter (constellation).
function countsAsRealLead(row) {
  return !!row && row.status !== "not_real";
}
// The instant a lead counts at: its first contact (never moved by edits).
function countAt(row) {
  return row && (row.firstContactAt || row.createdAt) || "";
}

module.exports = {
  TZ, CHANNELS, NAME_ONLY_CHANNELS, TYPES, PAID, SERVICEABLE, STATUSES, ARCHIVE_REASONS, NOT_REAL_REASONS, TOUCH_HOW,
  NOTE_MAX, EDITABLE, FIELD_LABEL, LEGACY_FOLLOW_UP_CUTOFF,
  mtDay, mtNoonIso, isDay, normEmail, phoneKey, normLink, identityOf, hasIdentifier, sharedIdentity,
  normalizeLead, validateLead, findDuplicate, findCustomerMatch, createManualLead, applyFormMessage, applyEdit,
  editHistoryText, validateNote, applyTouch, archive, unarchive, markNotReal, markReal, markConverted, revertConversion,
  deriveFromRentals, isDue, dueCount, viewCounts, matchesSearch, sortLeads, listView, countsAsRealLead, countAt, newId,
};
