// One rule for "is this a test run / internal record" (test-exclusion spec R4-R6, Dec 2026).
//
// WRITE PATH (a public form is saved): a record is internal only when
//   - the browser sent pb_test=1 (a ?pbtest=1 tab)                     → internalSource "pbtest"
//   - the request came from a non-production host (preview, localhost) → internalSource "host"
//   - the browser sent pb_internal=1 (?internal=1 device, or any test run) → "internal_flag"
//   - the email is the owner's own Gmail (any dot/+tag form)           → "owner_email"
// A name or email that merely contains "test" is NEVER flagged any more (R5): a real Testa,
// Celeste or Dr. Test must count. Such rows are shown as "Possible test" instead (isPossibleTest).
//
// READ PATH (counting stored rows, isStoredInternalLead): an explicit stored `internal`
// true/false wins. A row with no flag that was saved before TEST_RULE_RELEASE_AT keeps the
// result the old name/email rule gave it (so no number moves on deploy day, R6); a row with no
// flag saved after that is real. admin-utils.js mirrors this file for the browser portal
// (test/test-exclusion.test.js keeps the two equal).
"use strict";

const PROD_HOSTS = ["purebaric.com", "www.purebaric.com"];
// Rows with no stored flag created before this instant keep the old name/email rule.
// Stamped at build time by scripts/stamp-test-rule-release.js (first deploy: build time plus a short
// margin; later deploys keep the live value), so there is nothing to edit at merge. The committed
// test-rule-release.js is only a placeholder for local tests and previews of unstamped code.
const TEST_RULE_RELEASE_AT = require("../../../test-rule-release.js").releaseAt;
const INTERNAL_SOURCES = ["pbtest", "internal_flag", "owner_email", "host", "admin"];

function isOwnerEmail(email) {
  const e = String(email || "").trim().toLowerCase();
  if (!e) return false;
  const [local = "", domain = ""] = e.split("@");
  return domain === "gmail.com" && local.split("+")[0].replace(/\./g, "") === "matthewbailie";
}

// The pre-Dec-2026 rule, kept ONLY for grandfathered rows and the "Possible test" tag.
function legacyInternalMatch({ name = "", firstName = "", lastName = "", email = "" } = {}) {
  const fullName = [name, firstName, lastName].filter(Boolean).join(" ");
  if (/\btest\b/i.test(fullName)) return true;
  const e = String(email || "").trim().toLowerCase();
  if (!e) return false;
  if (isOwnerEmail(e)) return true;
  const local = e.split("@")[0] || "";
  return /(^|[._+\-])test([._+\-]|\d|$)/.test(local);
}

// Write-path rule: the explicit flag or the owner's own email. No name/email guessing.
function isInternalLead({ email = "", flag = "" } = {}) {
  if (String(flag) === "1") return true;
  return isOwnerEmail(email);
}

// The request's host (no port, lower case), or "" when the platform sent none.
function requestHost(event) {
  const h = (event && event.headers) || {};
  const raw = h.host || h.Host || h["x-forwarded-host"] || h["X-Forwarded-Host"] || "";
  return String(raw).split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");
}
// A missing host is not treated as a test (production always sends one; see _lib/passkeys.js).
function isNonProductionHost(host) {
  const h = String(host || "").trim().toLowerCase();
  return !!h && !PROD_HOSTS.includes(h);
}

// { internal, internalSource } for a record a public form is about to store.
function internalFields(body = {}, who = {}, event) {
  let source = "";
  if (String(body.pb_test) === "1") source = "pbtest";
  else if (event && isNonProductionHost(requestHost(event))) source = "host";
  else if (String(body.pb_internal) === "1") source = "internal_flag";
  else if (isOwnerEmail(who.email)) source = "owner_email";
  return source ? { internal: true, internalSource: source } : { internal: false, internalSource: "" };
}

function recordTime(rec) {
  const t = Date.parse((rec && (rec.createdAt || rec.firstContactAt || rec.at)) || "");
  return Number.isFinite(t) ? t : null;
}
function legacyOf(rec) {
  return legacyInternalMatch({
    name: rec.name || "",
    firstName: rec.firstName || "",
    lastName: rec.lastName || "",
    email: rec.email || "",
  });
}

// The one counting rule for stored rows (bookings, waitlist, contacts/leads, reviews, promo, customers).
function isStoredInternalLead(rec = {}, { releaseAt = TEST_RULE_RELEASE_AT } = {}) {
  const r = rec || {};
  if (r.internal === true) return true;
  if (r.internal === false) return false;
  const t = recordTime(r);
  // No flag: rows from before the release (or with no readable date) keep today's result.
  if (t == null || t < Date.parse(releaseAt)) return legacyOf(r);
  return false;
}

// "Possible test" tag (R6/R10): the name or email looks like a test and Matthew has not decided.
// Never changes a count: counts read isStoredInternalLead only.
function isPossibleTest(rec = {}) {
  const r = rec || {};
  if (r.internalSource === "admin") return false;
  return legacyOf(r);
}

// R11: a test-flagged request, waitlist entry or lead can't become a rental (409, nothing created).
// Admin-only string S9 from the spec.
const TEST_RECORD_MESSAGE = "This is marked as a test, so it can't become a rental. Tap Not a test first if it's real.";
const TEST_RECORD_ERROR = { error: "test_record", message: TEST_RECORD_MESSAGE };
// S12 (admin-only): the lead history lines for Mark as test / Not a test.
const HISTORY_MARKED_TEST = "Marked as test";
const HISTORY_MARKED_REAL = "Marked as real";

// R9: Matthew's own Mark as test / Not a test. Only a real boolean changes anything; the source is
// "admin" either way, so a Not a test row never shows "Possible test" again and no later submit undoes it.
function adminMarkPatch(value, nowIso = new Date().toISOString()) {
  if (typeof value !== "boolean") return null;
  return { internal: value, internalSource: "admin", internalMarkedAt: nowIso };
}

module.exports = {
  TEST_RECORD_MESSAGE, TEST_RECORD_ERROR, HISTORY_MARKED_TEST, HISTORY_MARKED_REAL,
  PROD_HOSTS, TEST_RULE_RELEASE_AT, INTERNAL_SOURCES,
  isOwnerEmail, legacyInternalMatch, isInternalLead, requestHost, isNonProductionHost, internalFields,
  isStoredInternalLead, isPossibleTest, adminMarkPatch,
};
