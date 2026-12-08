// Small pure helpers shared by the admin portal's search boxes and card reordering.
// Unit-tested in test/admin-utils.test.js.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PurebaricAdminUtils = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  // Live-search match: every space-separated word in `query` must appear somewhere in `fields`
  // (case-insensitive). A word that looks like a phone number (digits, spaces, dashes, dots,
  // parentheses, +) also matches on digits only, so "801 555" finds "(801) 555-1234". An empty
  // query matches everything.
  function matchesSearch(query, fields) {
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const list = (fields || []).map((f) => (f == null ? '' : String(f)));
    const hay = list.join(' ').toLowerCase();
    const digits = list.join(' ').replace(/\D/g, '');
    return words.every((w) => {
      if (hay.includes(w)) return true;
      const d = w.replace(/\D/g, '');
      return d.length >= 3 && /^[\d().+-]+$/.test(w) && digits.includes(d);
    });
  }

  // Put `items` (anything with a key) into the order given by `keys`; items whose key isn't
  // listed keep their relative order after the listed ones. Unknown keys are ignored.
  function orderByKeys(items, keys, keyOf) {
    const rank = new Map((keys || []).map((k, i) => [k, i]));
    const kf = keyOf || ((x) => x);
    return items
      .map((item, i) => ({ item, i, r: rank.has(kf(item)) ? rank.get(kf(item)) : Infinity }))
      .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r - b.r))
      .map((x) => x.item);
  }

  // Who a customer is: email, else phone digits, else name. Mirrors netlify/functions/_lib/customer-key.js
  // (test/admin-utils.test.js keeps them equal) so the admin can match rentals to customers with no email.
  function customerKey(p) {
    const r = p || {};
    const name = String(r.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (name) return `name:${name}`;
    const email = String(r.email || '').trim().toLowerCase();
    if (email) return email;
    const digits = String(r.phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    return digits ? `phone:${digits}` : '';
  }
  // The customer a rental's renter copy belongs to: same name (phone breaks a tie between two customers
  // with one name), else same email, else same phone. Mirrors customerFor in _lib/customers.js.
  function findCustomerFor(customers, p) {
    const all = customers || [];
    const name = String((p && p.name) || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const digits = String((p && p.phone) || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    const email = String((p && p.email) || '').trim().toLowerCase();
    if (name) {
      const same = all.filter(c => (c.nameKey || String(c.name || '').trim().toLowerCase().replace(/\s+/g, ' ')) === name);
      if (same.length === 1) return same[0];
      if (same.length > 1) return same.find(c => digits && c.phoneDigits === digits) || same.find(c => email && c.email === email) || same.find(c => !c.phoneDigits) || same[0];
    }
    if (email) { const e = all.find(c => c.email === email); if (e) return e; }
    if (digits) { const d = all.find(c => c.phoneDigits === digits); if (d) return d; }
    return null;
  }
  // Same escaping as the inline escape() in admin.html: user-supplied contact
  // names and messages are untrusted and must never be written raw into HTML.
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
  }

  // Submitted time in America/Denver, e.g. "Nov 24, 2026, 11:26 AM MT".
  function formatContactSubmitted(iso) {
    if (!iso) return '';
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return '';
    return new Date(t).toLocaleString('en-US', {
      timeZone: 'America/Denver',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }) + ' MT';
  }

  // A mailto href only when the value looks like a single email. encodeURI
  // after that check; anything else is shown as plain escaped text, no link.
  function contactMailtoHref(email) {
    const e = String(email || '').trim();
    if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(e)) return '';
    return 'mailto:' + encodeURI(e);
  }

  // A tel href keeps only digits and a single leading +. Invalid values are
  // shown as plain escaped text, with no link.
  function contactTelHref(phone) {
    const raw = String(phone || '').trim();
    if (!raw) return '';
    if (/[^0-9+()\s.-]/.test(raw)) return '';
    const tel = raw.replace(/[^\d+]/g, '');
    if (!/^\+?\d{7,15}$/.test(tel)) return '';
    return 'tel:' + tel;
  }

  function contactDetailLink(text, href) {
    const shown = escapeHtml(text);
    if (!href) return shown;
    return '<a class="contacts-link" href="' + escapeHtml(href) + '">' + shown + '</a>';
  }

  // Read-only Leads table HTML (contact-form submissions). Empty list, missing
  // fields, omitted phone, Internal / TEST mark, mailto/tel links, and escaping
  // of name, email, message and source page are all handled here
  // (see test/admin-contacts.test.js).
  function formatContactList(contacts) {
    const rows = Array.isArray(contacts) ? contacts.filter((c) => c && typeof c === 'object') : [];
    if (!rows.length) return '<div class="empty-state">No leads yet.</div>';
    const body = rows.map((c) => {
      const email = String(c.email || '').trim();
      const phone = String(c.phone || '').trim();
      const parts = [];
      if (email) parts.push(contactDetailLink(email, contactMailtoHref(email)));
      if (phone) parts.push(contactDetailLink(phone, contactTelHref(phone)));
      const topic = c.topic ? `<div class="renter-line">${escapeHtml(c.topic)}</div>` : '';
      const badge = c.internal ? ' <span class="pill" style="background:#e6dccd;color:#2b2320;font-size:0.65rem;">Internal / TEST</span>' : '';
      return `<tr>
        <td class="contacts-received">${escapeHtml(formatContactSubmitted(c.createdAt))}</td>
        <td><strong>${escapeHtml(c.name)}</strong>${badge}${topic}<div class="renter-line">${parts.join(' · ')}</div></td>
        <td style="max-width:420px;white-space:pre-wrap;">${escapeHtml(c.message)}</td>
        <td>${escapeHtml(c.sourcePage)}</td>
      </tr>`;
    }).join('');
    return `<div class="table-wrap contacts-list"><table class="data-table"><thead><tr><th>Received</th><th>Contact</th><th>Message</th><th>Source page</th></tr></thead><tbody>${body}</tbody></table></div>`;
  }


  // Mirrors netlify/functions/_lib/internal-lead.js (test/test-exclusion.test.js keeps them equal).
  // Used only to classify already-stored rows in memory; nothing is written back.
  // Write path: the explicit flag or the owner's own Gmail. A name/email containing "test" is not
  // flagged (test-exclusion R5); it can only be a "Possible test" (isPossibleTest).
  // Stamped at build time (scripts/stamp-test-rule-release.js); admin.html loads /test-rule-release.js first.
  // The literal is only the fallback for local tests and pages that did not load the stamp.
  const TEST_RULE_RELEASE_AT = (typeof module === 'object' && module.exports && typeof require === 'function')
    ? require('./test-rule-release.js').releaseAt
    : (typeof globalThis !== 'undefined' && globalThis.PB_TEST_RULE_RELEASE_AT) || "2026-12-08T07:00:00.000Z";
  function isOwnerEmail(email) {
    const e = String(email || "").trim().toLowerCase();
    if (!e) return false;
    const [local = "", domain = ""] = e.split("@");
    return domain === "gmail.com" && local.split("+")[0].replace(/\./g, "") === "matthewbailie";
  }
  function legacyInternalMatch({ name = "", firstName = "", lastName = "", email = "" } = {}) {
    const fullName = [name, firstName, lastName].filter(Boolean).join(" ");
    if (/\btest\b/i.test(fullName)) return true;
    const e = String(email || "").trim().toLowerCase();
    if (!e) return false;
    if (isOwnerEmail(e)) return true;
    const local = e.split("@")[0] || "";
    return /(^|[._+\-])test([._+\-]|\d|$)/.test(local);
  }
  function isInternalLead({ email = "", flag = "" } = {}) {
    if (String(flag) === "1") return true;
    return isOwnerEmail(email);
  }
  function legacyOf(r) {
    return legacyInternalMatch({ name: r.name || "", firstName: r.firstName || "", lastName: r.lastName || "", email: r.email || "" });
  }

  // The one counting rule (R6): an explicit stored flag wins; a row with no flag saved before the
  // release keeps the old name/email result (no number moves on deploy day); after it, no flag = real.
  function isStoredInternalLead(rec, opts) {
    const r = rec || {};
    if (r.internal === true) return true;
    if (r.internal === false) return false;
    const releaseAt = (opts && opts.releaseAt) || TEST_RULE_RELEASE_AT;
    const t = Date.parse(r.createdAt || r.firstContactAt || r.at || "");
    if (!Number.isFinite(t) || t < Date.parse(releaseAt)) return legacyOf(r);
    return false;
  }
  // "Possible test" tag: never changes a count.
  function isPossibleTest(rec) {
    const r = rec || {};
    if (r.internalSource === "admin") return false;
    return legacyOf(r);
  }
  const notTest = (r) => !isStoredInternalLead(r);

  // Home cards (R7): every count reads isStoredInternalLead. Scheduled = book-mode requests with a future date.
  function homeCounts({ bookings = [], waitlist = [], reviews = [], today = "" } = {}) {
    const b = (bookings || []).filter(notTest);
    return {
      queued: (waitlist || []).filter((w) => notTest(w) && (w.status === "queued" || w.status === "hold")).length,
      newBookings: b.filter((x) => x.status === "new" || x.status === "lead").length,
      pendingReviews: (reviews || []).filter((r) => notTest(r) && r.status === "pending").length,
      scheduled: b.filter((x) => x.bookingMode === "book" && ["new", "contacted", "approved"].includes(x.status) && (x.startDate || "") >= today).length,
    };
  }
  // Waitlist queue position (R7): test rows never take a place in line.
  function waitlistQueue(waitlist) {
    const order = (waitlist || []).filter((w) => w && w.status === "queued" && notTest(w))
      .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    return { positions: new Map(order.map((w, i) => [w.id, i + 1])), total: order.length };
  }

  // ───────── Phase B: see, mark and undo test records (spec R9, R10, R11; strings S1-S11) ─────────
  // One source for every admin string; admin.html and admin-leads.js read this object.
  const TEST_STRINGS = {
    possibleTag: 'Possible test', // S1
    possibleNote: 'The name or email looks like a test. It still counts until you mark it.', // S2
    markBtn: 'Mark as test', // S3
    unmarkBtn: 'Not a test', // S4
    markConfirm: { title: 'Mark as test?', body: 'It will be left out of every count. You can undo this.', ok: 'Mark as test', cancel: 'Cancel' }, // S5
    countConfirm: { title: 'Count this one?', body: 'It will count in your leads, requests and goals again.', ok: 'Count it', cancel: 'Cancel' }, // S6
    show: (n) => `Show test records (${n})`, hide: 'Hide test records', // S7
    empty: 'No test records.', // S8
    convertBlock: "This is marked as a test, so it can't become a rental. Tap Not a test first if it's real.", // S9
    filterTests: 'Test records', filterPossible: 'Possible tests', // S10
    toastMarked: 'Marked as test.', toastCounting: 'Counting again.', toastFailed: "Couldn't save that. Try again.", // S11
    historyMarked: 'Marked as test', historyReal: 'Marked as real', // S12 (admin only: lead history lines)
  };
  // Promotions list (spec R4/R7, R6 PO ruling Dec 7, 10:10 PM MT): test sign-ups are not on the list
  // Matthew counts or copies emails from. Drop a row only when r.internal === true, or when the row has
  // no stored flag and the email is the owner's own (any Gmail dot/+tag form). An unflagged row keeps
  // counting even when its name or email looks like a test (today every promo row counts, main
  // admin.html:6197), and internal:false always counts.
  function isPromoTest(rec) {
    const r = rec || {};
    if (r.internal === true) return true;
    if (typeof r.internal === "boolean") return false;
    return isOwnerEmail(r.email);
  }
  function realPromoSubscribers(rows) { return (Array.isArray(rows) ? rows : []).filter((r) => r && !isPromoTest(r)); }
  function promoCount(rows) { return realPromoSubscribers(rows).length; }
  const TEST_FILTER = 'test-records';
  const POSSIBLE_FILTER = 'possible-tests';
  // A row that looks like a test but still counts (never a flagged row).
  function isPossibleTestRow(r) { return !isStoredInternalLead(r) && isPossibleTest(r); }
  // R10: flagged rows are hidden unless the toggle is on; the Bookings status filter can pick them.
  // Returns the rows to list, how many flagged rows the toggle counts, and whether tests are shown.
  function testListView(rows, { show = false, filter = '' } = {}) {
    const all = rows || [];
    const tests = all.filter((r) => isStoredInternalLead(r));
    if (filter === TEST_FILTER) return { rows: tests, testCount: tests.length, shown: true, empty: tests.length ? '' : TEST_STRINGS.empty };
    if (filter === POSSIBLE_FILTER) return { rows: all.filter(isPossibleTestRow), testCount: tests.length, shown: false, empty: '' };
    return { rows: show ? all : all.filter(notTest), testCount: tests.length, shown: !!show, empty: '' };
  }
  // "Show test records (N)" / "Hide test records". Shows (0) only after a first test exists (anyTest).
  function testToggleHtml(view, { anyTest = false, attrs = '' } = {}) {
    const v = view || {};
    if (!v.shown && !v.testCount && !anyTest) return '';
    return `<div class="tx-toggle-row"><button type="button" class="tx-toggle" aria-pressed="${v.shown ? 'true' : 'false'}"${attrs ? ' ' + attrs : ''}>${escapeHtml(v.shown ? TEST_STRINGS.hide : TEST_STRINGS.show(v.testCount || 0))}</button></div>`;
  }
  function possibleTagHtml(r) {
    return isPossibleTestRow(r) ? `<div class="renter-line tx-tagline"><span class="tx-tag tx-possible">${escapeHtml(TEST_STRINGS.possibleTag)}</span></div>` : '';
  }
  // Top of the booking / waitlist detail sheet: Not a test + S9 on a test record; S2 + Mark as test on a
  // possible test; Mark as test on any other record.
  function testDetailHtml(r) {
    const S = TEST_STRINGS;
    if (isStoredInternalLead(r)) {
      return `<div class="tx-detail"><div class="tx-act-row"><button type="button" class="tx-btn" data-tx-act="unmark">${escapeHtml(S.unmarkBtn)}</button></div>`
        + `<div class="tx-block" role="status">${escapeHtml(S.convertBlock)}</div></div>`;
    }
    const note = isPossibleTestRow(r) ? `<div class="tx-note"><span class="tx-tag tx-possible">${escapeHtml(S.possibleTag)}</span><div>${escapeHtml(S.possibleNote)}</div></div>` : '';
    return `<div class="tx-detail">${note}<div class="tx-act-row"><button type="button" class="tx-btn" data-tx-act="mark">${escapeHtml(S.markBtn)}</button></div></div>`;
  }
  // Convert → rental on a test record: disabled, same look as the screens.
  function convertDisabledAttr(r) {
    return isStoredInternalLead(r) ? ' disabled aria-disabled="true" style="opacity:0.45;cursor:not-allowed;"' : '';
  }

  const UNFINISHED_STEP1_FILTER = "unfinished-step1";
  const UNFINISHED_STEP1_LABEL = "Unfinished step-1 leads > 24h";
  const COMPLETED_REQUEST_STATUSES = new Set(["new", "contacted", "approved", "converted"]);
  const DAY_MS = 24 * 60 * 60 * 1000;

  function normalizeEmail(email) {
    return String(email || "").trim().toLowerCase();
  }

  function isStep1Partial(b) {
    return !!(b && b.status === "lead" && b.bookingMode === "lead");
  }

  function isOlderThan24h(b, now) {
    const t = Date.parse(b && b.createdAt);
    return Number.isFinite(t) && (now - t) > DAY_MS;
  }

  function hasCompletedRequest(bookings, email) {
    if (!email) return false;
    return (bookings || []).some((b) => COMPLETED_REQUEST_STATUSES.has(b && b.status) && normalizeEmail(b.email) === email);
  }

  // Split unfinished step-1 leads (>24h, no later completed request) into real
  // rows (the partial-lead count) and TEST/internal rows (shown separately, not counted).
  // Both lists are oldest first. Out-of-area rows are included.
  function unfinishedStep1Leads(bookings, now = Date.now()) {
    const all = bookings || [];
    const candidates = all.filter((b) => isStep1Partial(b) && isOlderThan24h(b, now) && !hasCompletedRequest(all, normalizeEmail(b.email)));
    const real = [];
    const internal = [];
    for (const b of candidates) {
      if (isStoredInternalLead(b)) internal.push(b);
      else real.push(b);
    }
    const byOldest = (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt);
    real.sort(byOldest);
    internal.sort(byOldest);
    return { real, internal, count: real.length };
  }

  return { matchesSearch, orderByKeys, customerKey, findCustomerFor, escapeHtml, formatContactSubmitted, formatContactList, contactMailtoHref, contactTelHref, isInternalLead, isStoredInternalLead, isPossibleTest, isOwnerEmail, legacyInternalMatch, homeCounts, waitlistQueue, realPromoSubscribers, promoCount, isPromoTest, TEST_RULE_RELEASE_AT, TEST_STRINGS, TEST_FILTER, POSSIBLE_FILTER, isPossibleTestRow, testListView, testToggleHtml, possibleTagHtml, testDetailHtml, convertDisabledAttr, unfinishedStep1Leads, UNFINISHED_STEP1_FILTER, UNFINISHED_STEP1_LABEL };
});
