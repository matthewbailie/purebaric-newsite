// Goals Phase 2 one-tap capture (spec R28, R29). Pure helpers; the admin rentals and customers PATCH routes call
// these and store the result. Nothing here writes to the Leads list (T29c), so win-back never touches real leads.
const crypto = require("crypto");

const TZ = "America/Denver";
const CHECKIN_HOW = ["text", "call", "email", "in_person"];
const RENEWAL_ANSWERS = ["renewing", "not_renewing", "no_answer"];
const BACKDATE_DAYS = 60;
const AUDIT_MAX = 50;

const mtDay = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
const addDays = (day, n) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const cleanNote = (s) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, 500) : "");
const audit = (rec, text, by, nowMs) => [...(Array.isArray(rec.audit) ? rec.audit : []), { at: new Date(nowMs).toISOString(), by: by || "Owner", text }].slice(-AUDIT_MAX);

// A check-in date: a YYYY-MM-DD day (or ISO time) no later than today MT and no earlier than today − 60 days (T28b).
function checkInDay(at, nowMs) {
  const today = mtDay(nowMs);
  const day = typeof at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(at) ? at : at && !Number.isNaN(Date.parse(at)) ? mtDay(Date.parse(at)) : null;
  if (!day) return { error: "date" };
  if (day > today || day < addDays(today, -BACKDATE_DAYS)) return { error: "date" };
  return { day };
}

// R28: append a check-in. body: { how, at, note }. Returns { rental, checkIn } or { error }.
function applyCheckIn(rental, body, { nowMs = Date.now(), by = "Owner" } = {}) {
  const b = body || {};
  if (!CHECKIN_HOW.includes(b.how)) return { error: "how" };
  const d = checkInDay(b.at || mtDay(nowMs), nowMs);
  if (d.error) return { error: "date" };
  const checkIn = { id: crypto.randomUUID(), at: d.day, how: b.how, by, note: cleanNote(b.note), loggedAt: new Date(nowMs).toISOString() };
  const checkIns = [...(Array.isArray(rental.checkIns) ? rental.checkIns : []), checkIn];
  return { rental: { ...rental, checkIns, audit: audit(rental, `Check-in logged · ${b.how} · ${d.day}`, by, nowMs) }, checkIn };
}

// Undo (10 s toast): remove one check-in by id.
function undoCheckIn(rental, id, { nowMs = Date.now(), by = "Owner" } = {}) {
  const list = Array.isArray(rental.checkIns) ? rental.checkIns : [];
  if (!list.some((c) => c && c.id === id)) return { error: "not_found" };
  return { rental: { ...rental, checkIns: list.filter((c) => c.id !== id), audit: audit(rental, "Check-in undone", by, nowMs) } };
}

// R28 answer. answer null clears it (used by Undo to restore "no answer recorded").
function applyRenewal(rental, answer, { nowMs = Date.now(), by = "Owner", restore } = {}) {
  if (restore !== undefined) {
    const prev = restore && RENEWAL_ANSWERS.includes(restore.answer) ? { answer: restore.answer, at: restore.at || null, by: restore.by || by } : null;
    return { rental: { ...rental, renewal: prev, audit: audit(rental, "Renewal answer undone", by, nowMs) } };
  }
  if (!RENEWAL_ANSWERS.includes(answer)) return { error: "answer" };
  const renewal = { answer, at: new Date(nowMs).toISOString(), by };
  return { rental: { ...rental, renewal, audit: audit(rental, `Renewal answer · ${answer}`, by, nowMs) } };
}

// R29: one tap each. step "sent" | "replied"; undo: true clears that step. Do-not-contact customers are refused.
function applyWinBack(customer, step, { nowMs = Date.now(), by = "Owner", doNotContact = false, undo = false } = {}) {
  if (!["sent", "replied"].includes(step)) return { error: "step" };
  if (doNotContact && !undo) return { error: "do_not_contact" };
  const key = step === "sent" ? "sentAt" : "repliedAt";
  const winBack = { ...(customer.winBack || {}) };
  if (undo) delete winBack[key];
  else winBack[key] = new Date(nowMs).toISOString();
  const text = undo ? `Win-back ${step} undone` : step === "sent" ? "Win-back · Invited back" : "Win-back · They replied";
  return { customer: { ...customer, winBack, audit: audit(customer, text, by, nowMs) } };
}

// A customer is do-not-contact if tagged so, promo-suppressed, or a matching Leads-list row says Do not contact.
function customerDoNotContact(customer, { suppressed = [], contacts = [] } = {}) {
  if (!customer) return false;
  const tags = (customer.tags || []).map((t) => String(t).toLowerCase().replace(/[\s_]+/g, "-"));
  if (tags.includes("do-not-contact") || tags.includes("dnc")) return true;
  const email = String(customer.email || "").trim().toLowerCase();
  if (!email) return false;
  if (suppressed.some((s) => String((s && s.id) || s).toLowerCase() === email)) return true;
  return contacts.some((c) => c && c.doNotContact && String(c.email || "").trim().toLowerCase() === email);
}

// "Rented again" is derived, never tapped: a rental for the same email that starts on or after the invite day,
// or a Stripe subscription for that email created after the invite.
function rentedAgainAt(customer, { rentals = [], subs = [] } = {}) {
  const wb = customer && customer.winBack;
  const sent = wb && (wb.sentAt || wb.invitedAt);
  if (!sent) return null;
  const email = String(customer.email || "").trim().toLowerCase();
  if (!email) return null;
  const sentDay = mtDay(Date.parse(sent));
  const r = rentals.filter((x) => x && x.status !== "cancelled" && String((x.renter && x.renter.email) || "").trim().toLowerCase() === email && x.startDate && x.startDate >= sentDay)
    .map((x) => x.startDate).sort()[0];
  const s = subs.filter((x) => x && x.created && x.created * 1000 >= Date.parse(sent) && String((x.customer && x.customer.email) || "").trim().toLowerCase() === email)
    .map((x) => mtDay(x.created * 1000)).sort()[0];
  return [r, s].filter(Boolean).sort()[0] || null;
}

module.exports = { CHECKIN_HOW, RENEWAL_ANSWERS, BACKDATE_DAYS, mtDay, checkInDay, applyCheckIn, undoCheckIn, applyRenewal, applyWinBack, customerDoNotContact, rentedAgainAt };
