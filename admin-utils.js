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
    return '<a href="' + escapeHtml(href) + '">' + shown + '</a>';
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
        <td style="white-space:nowrap">${escapeHtml(formatContactSubmitted(c.createdAt))}</td>
        <td><strong>${escapeHtml(c.name)}</strong>${badge}${topic}<div class="renter-line">${parts.join(' · ')}</div></td>
        <td style="max-width:420px;white-space:pre-wrap;">${escapeHtml(c.message)}</td>
        <td>${escapeHtml(c.sourcePage)}</td>
      </tr>`;
    }).join('');
    return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Received</th><th>Contact</th><th>Message</th><th>Source page</th></tr></thead><tbody>${body}</tbody></table></div>`;
  }

  return { matchesSearch, orderByKeys, customerKey, findCustomerFor, escapeHtml, formatContactSubmitted, formatContactList, contactMailtoHref, contactTelHref };
});
