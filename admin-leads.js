// Leads (admin): labels, rules and HTML for the Leads tab, the lead detail, the add/edit form, the
// log-contact, archive, not-real and convert sheets, the Home card and the nav badge.
// Pure functions (no DOM, no fetch) so test/leads-acceptance.test.js renders them in Node; admin.html
// wires them up. Strings are the Product Owner's (product/leads-management/strings.md).
// Spec: product/leads-management/spec.md v4. Privacy: nothing here touches browser storage.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./admin-utils.js'));
  else root.PurebaricLeads = factory(root.PurebaricAdminUtils);
})(typeof self !== 'undefined' ? self : this, function (U) {
  // Test-exclusion Phase B strings (S1-S11) and list rule live in admin-utils.js (one source).
  const TX = U.TEST_STRINGS;
  const txt = U.escapeHtml;
  const TZ = 'America/Denver';
  const CHANNEL_LABEL = { messenger: 'Messenger', email: 'Email', text: 'Text', call: 'Call', marketplace: 'Marketplace', other: 'Other' };
  const CHANNEL_ORDER = ['messenger', 'email', 'text', 'call', 'marketplace', 'other'];
  const NAME_ONLY = ['marketplace', 'messenger', 'call'];
  const TYPE_LABEL = { home: 'Home', business: 'Business', unset: 'Type not set' };
  const PAID_LABEL = { paid: 'Paid', organic: 'Organic', unknown: 'Unknown' };
  const SERVICEABLE_LABEL = { yes: 'Yes', no: 'No', not_set: 'Not set' };
  const ARCHIVE_REASON_LABEL = { no_response: 'No response', not_interested: 'Not interested', other_provider: 'Went with another provider', out_of_area: 'Out of area', other: 'Other' };
  const NOT_REAL_LABEL = { spam: 'Spam', bot_junk: 'Bot or junk', duplicate: 'Duplicate', internal: 'Internal' };
  const HOW_LABEL = { call: 'Call', text: 'Text', email: 'Email', messenger: 'Messenger', in_person: 'In person', other: 'Other' };
  const MSG_CLAMP = 160; // characters; longer card messages show about 3 lines with Show more
  const VIEWS = [['active', 'Active'], ['archived', 'Archived'], ['converted', 'Converted'], ['not_real', 'Not real']];
  const EMPTY_VIEW = { active: 'No active leads.', archived: 'No archived leads.', converted: 'No converted leads.', not_real: 'No leads marked not real.' };
  const SNOOZE = [['Tomorrow', 1], ['3 days', 3], ['1 week', 7], ['2 weeks', 14], ['1 month', 'm1']];
  const S = {
    noLeads: 'No leads yet.',
    noMatch: 'No leads match that search.',
    loading: 'Loading leads',
    loadError: "Couldn't load leads. Try again.",
    tryAgain: 'Try again',
    noData: 'No data yet',
    homeCard: 'Leads to follow up',
    homeSub: 'Due today or overdue',
    notRealNote: 'Not real leads are left out of every lead count.',
    archiveNote: 'Archiving never deletes a lead. Promotional emails only go to people on the promo list. Do not contact removes a matching email from that list and blocks it from being added again.',
    detailLoading: 'Loading lead',
    detailError: "Couldn't load this lead. Try again.",
    saveFailed: "Couldn't save. Your entries are still here. Try again.",
    editFailed: "Couldn't save. Your changes are still here. Try again.",
    identHelp: 'Enter at least one, unless the channel is Marketplace, Messenger or Call.',
    identError: 'Enter an email, phone or link. Or pick Marketplace, Messenger or Call to save a name only.',
    dateFuture: "The first contact date can't be in the future.",
    noteEmpty: 'Write a note first.',
    noteFailed: "Couldn't save the note. Try again.",
    howRequired: 'Choose how you reached them.',
    whenFuture: "When can't be in the future.",
    touchFailed: "Couldn't log the contact. Your entries are still here. Try again.",
    archiveFailed: "Couldn't archive. Try again.",
    unarchiveFailed: "Couldn't unarchive. Try again.",
    pickReason: 'Pick a reason.',
    convertNeeds: 'Add a phone or email to convert.',
    convertSaveFailed: "Couldn't save the rental. Your entries are still here. Try again.",
    convertNotesHint: 'Notes stay on the lead (Lead notes). Cancel goes back to the lead.',
    bizRateHint: 'From the Pricing tab business table; updates when you pick a length',
    homeRateHint: 'From the Pricing tab home table; updates when you pick a length',
    rateFirst: 'Enter the rate first. Pick a rental length to fill it from Pricing, or type it.',
    pricingDidntLoad: "Pricing didn't load. Type the rate.",
    addAsCustomer: (name) => `Add ${name} as a customer`,
    addCustomerFailed: "Couldn't add the customer. Try again.",
    convertLeadNotUpdated: 'Rental saved. The lead did not update. Open the lead to check.',
    showMore: 'Show more',
    showLess: 'Show less',
    returnsHint: (name) => `Cancelling or deleting this rental returns ${name} to Active on Leads.`,
  };

  // ───────── Small helpers ─────────
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function mtParts(ms) {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const o = {};
    f.formatToParts(new Date(ms)).forEach((p) => { o[p.type] = p.value; });
    return o;
  }
  function mtDay(input) {
    const ms = typeof input === 'number' ? input : Date.parse(input);
    if (!Number.isFinite(ms)) return '';
    const p = mtParts(ms);
    return `${p.year}-${p.month}-${p.day}`;
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDay(day) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
    if (!m) return '';
    return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
  }
  function fmtClock(ms) {
    const p = mtParts(ms);
    const h = Number(p.hour);
    return `${h % 12 || 12}:${p.minute} ${h < 12 ? 'AM' : 'PM'} MT`;
  }
  function fmtStamp(iso) {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    return `${fmtDay(mtDay(ms))}, ${fmtClock(ms)}`;
  }
  function addDays(day, n) {
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function addOneMonth(day) {
    const [y, m, d] = day.split('-').map(Number);
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
  }
  function snoozeDate(today, key) {
    return key === 'm1' ? addOneMonth(today) : addDays(today, key);
  }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }
  function telHref(phone) {
    const d = digits(phone);
    if (d.length === 10) return '+1' + d;
    if (d.length === 11 && d[0] === '1') return '+' + d;
    return d.length >= 7 && d.length <= 15 ? d : '';
  }
  function emailOk(e) { return /^[^\s@"'<>]+@[^\s@"'<>]+\.[^\s@"'<>]+$/.test(String(e || '').trim()); }
  function linkOk(u) { return /^https?:\/\/[^\s"'<>]+$/i.test(String(u || '').trim()); }
  function linkKind(lead) { return lead.channel === 'marketplace' || /marketplace|\/item\//i.test(lead.link || '') ? 'listing' : 'profile'; }

  // ───────── Labels ─────────
  function followUpLabel(lead, today) {
    if (!lead || !lead.followUpOn || lead.status !== 'active') return null;
    if (lead.followUpOn < today) return { text: `Follow up overdue · ${fmtDay(lead.followUpOn)}`, cls: 'overdue' };
    if (lead.followUpOn === today) return { text: 'Follow up today', cls: 'due' };
    return { text: `Follow up ${fmtDay(lead.followUpOn)}`, cls: '' };
  }
  function followUpFact(lead, today) {
    if (!lead.followUpOn) return 'Not set';
    if (lead.followUpOn < today) return `Overdue · ${fmtDay(lead.followUpOn)}`;
    if (lead.followUpOn === today) return `Today · ${fmtDay(lead.followUpOn)}`;
    return fmtDay(lead.followUpOn);
  }
  function lastContactedText(lead) {
    if (!lead.lastContactedAt) return 'Never contacted';
    return `${fmtDay(mtDay(lead.lastContactedAt))} by ${HOW_LABEL[lead.lastContactedHow] || 'Other'}`;
  }
  function lastContactedLabel(lead) {
    return lead.lastContactedAt ? `Last contacted ${lastContactedText(lead)}` : 'Never contacted';
  }
  function originLabel(lead) { return lead.origin === 'manual' || lead.manual ? 'Added by hand' : 'Added from contact form'; }
  function contactOff(lead) { return !!(lead.doNotContact || lead.unsubscribed || lead.status === 'not_real'); }
  function isDue(lead, today) { return !!(lead && lead.status === 'active' && !lead.doNotContact && !lead.internal && lead.followUpOn && lead.followUpOn <= today); }
  function dueCount(leads, today) { return (leads || []).filter((l) => isDue(l, today)).length; }
  function messageText(lead) {
    const msgs = lead.messages || [];
    if (msgs.length) return msgs[msgs.length - 1].text || '';
    const notes = lead.notes || [];
    return notes.length ? notes[0].text || '' : '';
  }
  function convertedTag(lead) {
    if (lead.status !== 'converted') return '';
    if (lead.derived && lead.becameCustomerOn) return `Became a customer ${fmtDay(lead.becameCustomerOn)}`;
    return `Converted to booking ${fmtDay(mtDay(lead.convertedAt))}`.trim();
  }
  function tags(lead, opts) {
    const t = [`<span class="type-label type-${esc(lead.type || 'unset')}">${esc(TYPE_LABEL[lead.type] || TYPE_LABEL.unset)}</span>`];
    if (lead.internal) t.push('<span class="tag">Test or internal</span>');
    if (lead.pastCustomer && lead.status !== 'converted') t.push('<span class="tag">Past customer</span>');
    if ((lead.messages || []).length > 1 && lead.status !== 'not_real') t.push(`<span class="tag tag-ok">New message ${esc(fmtDay(mtDay(lead.lastMessageAt || lead.messages[lead.messages.length - 1].at)))}</span>`);
    if (lead.serviceable === 'no') t.push('<span class="tag">Not serviceable</span>');
    if (lead.doNotContact) t.push('<span class="tag tag-warn">Do not contact</span>');
    else if (lead.unsubscribed) t.push('<span class="tag tag-warn">Unsubscribed</span>');
    if (lead.status === 'not_real') t.push(`<span class="tag tag-warn">Not real · ${esc(NOT_REAL_LABEL[lead.notRealReason] || '')}</span>`);
    if (lead.status === 'archived') t.push(`<span class="tag">${esc(ARCHIVE_REASON_LABEL[lead.archiveReason] ? `Archived · ${ARCHIVE_REASON_LABEL[lead.archiveReason]}` : 'Archived')}</span>`);
    if (lead.status === 'converted' && !(opts && opts.detail)) t.push(`<span class="tag tag-ok">${esc(convertedTag(lead))}</span>`);
    return `<div class="label-row">${t.join('')}</div>`;
  }
  // "Possible test" (S1): looks like a test, still counts until he marks it (normalizeLead sets possibleTest).
  function possibleTag(lead) {
    return lead.possibleTest && !lead.internal ? `<div class="renter-line tx-tagline"><span class="tx-tag tx-possible">${txt(TX.possibleTag)}</span></div>` : '';
  }
  function contactLines(lead) {
    const off = contactOff(lead);
    const parts = [];
    const email = String(lead.email || '').trim();
    const phone = String(lead.phone || '').trim();
    if (email) parts.push(!off && emailOk(email) ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : `<span class="contact-text">${esc(email)}</span>`);
    if (phone) {
      const tel = telHref(phone);
      parts.push(!off && tel ? `<a class="phone" href="tel:${esc(tel)}">${esc(phone)}</a>` : `<span class="contact-text phone">${esc(phone)}</span>`);
    }
    if (lead.link) parts.push(`<span class="contact-text">${linkKind(lead) === 'listing' ? 'Marketplace listing' : 'Messenger profile'}</span>`);
    if (!email && !phone && !lead.link) parts.push('<span class="contact-text">No email or phone yet</span>');
    return `<div class="lead-contact">${parts.join('')}</div>`;
  }
  // Call / Text / Email / Open profile / Open listing, only when contact is allowed (R12).
  function contactButtons(lead, { sm = true } = {}) {
    if (contactOff(lead)) return [];
    const name = esc(lead.name);
    const cls = sm ? 'btn btn-ghost btn-sm' : 'btn btn-ghost';
    const out = [];
    const tel = lead.phone ? telHref(lead.phone) : '';
    if (tel) {
      out.push(`<a class="${cls}" href="tel:${esc(tel)}" aria-label="Call ${name}">Call</a>`);
      out.push(`<a class="${cls}" href="sms:${esc(tel)}" aria-label="Text ${name}">Text</a>`);
    }
    if (lead.email && emailOk(lead.email)) out.push(`<a class="${cls}" href="mailto:${esc(String(lead.email).trim())}" aria-label="Email ${name}">Email</a>`);
    if (lead.link && linkOk(lead.link)) {
      const word = linkKind(lead) === 'listing' ? 'Open listing' : 'Open profile';
      out.push(`<a class="${cls}" href="${esc(String(lead.link).trim())}" rel="noopener" target="_blank" aria-label="${word} for ${name}">${word}</a>`);
    }
    return out;
  }
  function cardActions(lead) {
    const name = esc(lead.name);
    const id = esc(lead.id);
    if (lead.status === 'archived') {
      return [`<button class="btn btn-primary btn-sm btn-tall" type="button" data-lead-act="convert" data-id="${id}" aria-label="Convert ${name} to booking">Convert to booking</button>`,
        `<button class="btn btn-ghost btn-sm" type="button" data-lead-act="unarchive" data-id="${id}" aria-label="Unarchive ${name}">Unarchive</button>`];
    }
    if (lead.status === 'converted') {
      return lead.convertedRentalId ? [`<button class="btn btn-ghost btn-sm" type="button" data-lead-act="view-rental" data-id="${id}" aria-label="View rental for ${name}">View rental</button>`] : [];
    }
    if (lead.status === 'not_real') {
      return [`<button class="btn btn-ghost btn-sm" type="button" data-lead-act="real" data-id="${id}" aria-label="Mark ${name} as a real lead">Mark as real lead</button>`];
    }
    return [...contactButtons(lead), `<button class="btn btn-ghost btn-sm" type="button" data-lead-act="archive" data-id="${id}" aria-label="Archive ${name}">Archive</button>`];
  }
  function dateBlock(lead, today) {
    const fu = followUpLabel(lead, today);
    return `${esc(fmtStamp(lead.firstContactAt))}${fu ? `<span class="follow-up ${fu.cls}">${esc(fu.text)}</span>` : ''}<span class="last-contacted">${esc(lastContactedLabel(lead))}</span>`;
  }

  // ───────── The list (R4, R14, R21, R22, R24) ─────────
  function renderRow(lead, today) {
    const id = esc(lead.id);
    return `<tr data-lead-id="${id}"><td class="cell-date">${dateBlock(lead, today)}</td>`
      + `<td><a class="lead-open" href="#lead/${id}" data-lead-act="open" data-id="${id}">${esc(lead.name)}</a>`
      + (lead.type === 'business' && lead.businessName ? `<div class="biz-name">${esc(lead.businessName)}</div>` : '')
      + tags(lead) + possibleTag(lead) + contactLines(lead) + `<div class="card-actions">${cardActions(lead).join('')}</div></td>`
      + `<td class="cell-msg"><span class="msg-text">${esc(messageText(lead))}</span></td>`
      + `<td class="cell-source">${esc(CHANNEL_LABEL[lead.channel] || 'Other')}<div class="last-contacted">${esc(originLabel(lead))}</div></td></tr>`;
  }
  function renderCard(lead, today, expanded) {
    const id = esc(lead.id);
    return `<article class="lead-card" data-lead-id="${id}"><a class="card-open" href="#lead/${id}" data-lead-act="open" data-id="${id}" aria-label="Open ${esc(lead.name)}">`
      + `<p class="card-date">${dateBlock(lead, today)}</p><h3 class="lead-name">${esc(lead.name)}</h3></a>`
      + (lead.type === 'business' && lead.businessName ? `<p class="biz-name">${esc(lead.businessName)}</p>` : '')
      + tags(lead) + possibleTag(lead) + contactLines(lead)
      + (messageText(lead) ? (messageText(lead).length > MSG_CLAMP
        ? `<p><span class="msg-text${expanded && expanded[lead.id] ? '' : ' clamped'}">${esc(messageText(lead))}</span> <button type="button" class="msg-more" data-lead-act="more" aria-expanded="${!!(expanded && expanded[lead.id])}">${expanded && expanded[lead.id] ? S.showLess : S.showMore}</button></p>`
        : `<p><span class="msg-text">${esc(messageText(lead))}</span></p>`) : '')
      + `<p class="card-source"><span class="src-label">Channel:</span> ${esc(CHANNEL_LABEL[lead.channel] || 'Other')} · ${esc(originLabel(lead))}</p>`
      + `<div class="card-actions">${cardActions(lead).join('')}</div></article>`;
  }
  function matchesSearch(lead, q) {
    const n = String(q || '').trim().toLowerCase();
    if (!n) return true;
    if ([lead.name, lead.email, lead.businessName].some((s) => String(s || '').toLowerCase().includes(n))) return true;
    const d = n.replace(/\D/g, '');
    return d.length >= 3 && digits(lead.phone).includes(d);
  }
  function sortLeads(list, sort, today) {
    const rows = [...list];
    const newest = (a, b) => String(b.firstContactAt || '').localeCompare(String(a.firstContactAt || ''));
    if (sort === 'first_contact') return rows.sort(newest);
    if (sort === 'last_contacted') return rows.sort((a, b) => String(b.lastContactedAt || '').localeCompare(String(a.lastContactedAt || '')) || newest(a, b));
    const rank = (l) => (!l.followUpOn || l.doNotContact || l.status !== 'active' ? 2 : l.followUpOn < today ? 0 : l.followUpOn === today ? 1 : 2);
    return rows.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? a.followUpOn.localeCompare(b.followUpOn) : newest(a, b)));
  }
  function visibleLeads(leads, { view = 'active', q = '', sort = 'followup', due = false, today, showTests = false }) {
    let rows = (leads || []).filter((l) => l.status === view);
    if (!showTests) rows = rows.filter((l) => !l.internal); // R10: test records hidden unless the toggle is on
    if (due && view === 'active') rows = rows.filter((l) => isDue(l, today));
    rows = rows.filter((l) => matchesSearch(l, q));
    return sortLeads(rows, sort, today);
  }
  function counts(leads) {
    const c = { active: 0, archived: 0, converted: 0, not_real: 0 };
    (leads || []).forEach((l) => { if (c[l.status] != null && !l.internal) c[l.status]++; }); // test records never count (R7)
    return c;
  }
  // state: { status: 'loading'|'error'|'ready', leads, view, q, sort, due, today, updatedAt }
  function renderLeadsPanel(state) {
    const st = state || {};
    const ready = st.status === 'ready';
    const c = ready ? counts(st.leads) : null;
    const view = st.view || 'active';
    const seg = VIEWS.map(([k, label]) => `<button type="button" role="tab" class="${k === view ? 'on' : ''}" aria-selected="${k === view}" data-lead-view="${k}">${label}${c ? `<span class="seg-n">${c[k]}</span>` : ''}</button>`).join('');
    const dueN = ready ? dueCount(st.leads, st.today) : null;
    let html = `<div class="header-tools"><div class="seg" role="tablist" aria-label="Lead lists">${seg}</div>`
      + '<button class="btn btn-primary" type="button" data-lead-act="add">Add lead</button></div>'
      + '<div class="list-tools"><div class="search-field"><label for="leadSearch">Search by name, email, phone or business</label>'
      + `<input id="leadSearch" type="search" value="${esc(st.q || '')}" autocomplete="off"></div>`
      + (ready ? U.testToggleHtml({ shown: !!st.showTests, testCount: (st.leads || []).filter((l) => l.internal && l.status === view).length },
        { anyTest: (st.leads || []).some((l) => l.internal), attrs: 'data-lead-act="tests"' }) : '')
      + '<div class="sort-field"><label for="leadSort">Sort by</label><select id="leadSort">'
      + [['followup', 'Follow-up'], ['first_contact', 'First contact'], ['last_contacted', 'Last contacted']].map(([k, l]) => `<option value="${k}"${(st.sort || 'followup') === k ? ' selected' : ''}>${l}</option>`).join('')
      + '</select></div></div>';
    if (view === 'active') {
      html += `<div class="chip-row"><button type="button" class="due-chip" aria-pressed="${!!st.due}" data-lead-act="due">Due today and overdue${dueN == null ? '' : ` (${dueN})`}</button></div>`;
    }
    if (view === 'not_real') html += `<p class="sheet-note">${S.notRealNote}</p>`;
    if (view === 'archived') html += `<p class="archive-note">${S.archiveNote}</p>`;
    if (st.status === 'loading' || !st.status) {
      return html + `<div class="lead-loading" role="status" aria-live="polite"><span class="visually-hidden">${S.loading}</span>`
        + '<div class="skel-card"><div class="skel-line w40"></div><div class="skel-line w80"></div><div class="skel-line w60"></div></div>'.repeat(3) + '</div>';
    }
    if (st.status === 'error') {
      return html + `<div class="load-error" role="alert"><span>${S.loadError}</span><button class="btn btn-ghost btn-sm" type="button" data-lead-act="retry">${S.tryAgain}</button></div>`;
    }
    const rows = visibleLeads(st.leads, { view, q: st.q, sort: st.sort, due: st.due, today: st.today, showTests: !!st.showTests });
    let body;
    if (!(st.leads || []).length) body = `<div class="empty-state">${S.noLeads}</div>`;
    else if (!rows.length && String(st.q || '').trim()) body = `<div class="empty-state">${S.noMatch}</div>`;
    else if (!rows.length) body = `<div class="empty-state">${EMPTY_VIEW[view]}</div>`;
    else {
      body = '<div class="leads-table-wrap"><table class="data-table"><thead><tr><th scope="col" style="width:18%">First contact</th><th scope="col" style="width:40%">Lead</th><th scope="col">Message</th><th scope="col" style="width:12%">Channel</th></tr></thead><tbody>'
        + rows.map((l) => renderRow(l, st.today)).join('') + '</tbody></table></div>'
        + `<div class="leads-cards">${rows.map((l) => renderCard(l, st.today, st.expanded)).join('')}</div>`;
    }
    const upd = st.updatedAt && Number.isFinite(Date.parse(st.updatedAt)) ? `<p class="updated-line">Updated ${esc(fmtClock(Date.parse(st.updatedAt)))}</p>` : '';
    return html + body + upd;
  }

  // ───────── Detail (R5, R7, R12, R13, R16, R18) ─────────
  function renderDetail(lead, opts = {}) {
    if (opts.status === 'loading') return `<div class="detail-head"><button class="btn-back" type="button" data-lead-act="close">Back to leads</button></div><div class="drawer-body"><div class="lead-skel" role="status"><span class="visually-hidden">${S.detailLoading}</span><div class="skel-line w60"></div><div class="skel-line w80"></div><div class="skel-line w40"></div></div></div>`;
    if (opts.status === 'error' || !lead) return `<div class="detail-head"><button class="btn-back" type="button" data-lead-act="close">Back to leads</button></div><div class="drawer-body"><div class="load-error" role="alert"><span>${S.detailError}</span><button class="btn btn-ghost btn-sm" type="button" data-lead-act="detail-retry">${S.tryAgain}</button></div></div>`;
    const today = opts.today;
    const name = esc(lead.name);
    const id = esc(lead.id);
    const btn = (act, label, cls = 'btn btn-ghost btn-sm', aria = '') => `<button class="${cls}" type="button" data-lead-act="${act}" data-id="${id}"${aria ? ` aria-label="${aria}"` : ''}>${label}</button>`;
    let primary = [];
    let secondary = [];
    if (lead.status === 'not_real') {
      primary = [btn('real', 'Mark as real lead', 'btn btn-primary')];
    } else if (lead.status === 'converted') {
      if (lead.convertedRentalId) primary = [btn('view-rental', 'View rental', 'btn btn-primary')];
      secondary = [btn('edit', 'Edit', 'btn btn-ghost btn-edit')];
    } else {
      primary = [lead.internal
        ? `<button class="btn btn-primary btn-convert" type="button" data-lead-act="convert" data-id="${id}" disabled aria-disabled="true">Convert to booking</button>` // R11: S9 below
        : btn('convert', 'Convert to booking', 'btn btn-primary btn-convert'), btn('log', 'Log contact', 'btn btn-ghost btn-log')];
      secondary = [btn('edit', 'Edit', 'btn btn-ghost btn-edit'),
        lead.status === 'archived' ? btn('unarchive', 'Unarchive', undefined, `Unarchive ${name}`) : btn('archive', 'Archive', undefined, `Archive ${name}`),
        lead.doNotContact ? btn('allow', 'Allow contact') : btn('dnc', 'Do not contact'),
        btn('not-real', 'Not a real lead')];
      if (lead.pastCustomer) secondary.push(btn('open-customer', 'Open customer'));
    }
    // R9: every lead offers Mark as test, or Not a test once flagged (44px tall: .tx-btn).
    secondary.push(lead.internal ? btn('unmark-test', txt(TX.unmarkBtn), 'btn btn-ghost btn-sm tx-btn') : btn('mark-test', txt(TX.markBtn), 'btn btn-ghost btn-sm tx-btn'));
    let head = `<div class="detail-head"><button class="btn-back" type="button" data-lead-act="close">Back to leads</button>`
      + `<h2 id="leadDetailTitle">${name} <span class="type-label type-${esc(lead.type || 'unset')}">${esc(TYPE_LABEL[lead.type] || TYPE_LABEL.unset)}</span></h2>`
      + (lead.type === 'business' && lead.businessName ? `<p class="biz-name">${esc(lead.businessName)}</p>` : '')
      + `<div class="detail-primary-actions">${primary.join('')}</div><div class="detail-secondary-actions">${secondary.join('')}</div></div>`;
    let body = '';
    if (lead.internal) body += `<div class="tx-block" role="status">${txt(TX.convertBlock)}</div>`;
    else if (lead.possibleTest) body += `<div class="tx-note"><span class="tx-tag tx-possible">${txt(TX.possibleTag)}</span><div>${txt(TX.possibleNote)}</div></div>`;
    if (lead.status === 'archived') body += `<div class="notice">${esc(ARCHIVE_REASON_LABEL[lead.archiveReason] ? `Archived · ${ARCHIVE_REASON_LABEL[lead.archiveReason]}` : 'Archived')}. You can still convert, edit and add notes.</div>`;
    if (lead.status === 'converted') body += `<div class="from-lead">${esc(convertedTag(lead))}${lead.convertedRentalId ? ` · <a href="#" data-lead-act="view-rental" data-id="${id}">View rental</a>` : ''}</div>`;
    if (lead.status === 'not_real') body += `<div class="dnc-banner" role="status">Not a real lead · ${esc(NOT_REAL_LABEL[lead.notRealReason] || '')}<p>Left out of lead counts. Call, text and email are off.</p></div>`;
    else if (lead.doNotContact) body += '<div class="dnc-banner" role="status">Do not contact<p>Call, text and email are off.</p></div>';
    else if (lead.unsubscribed) body += '<div class="dnc-banner" role="status">Unsubscribed<p>This can\'t be cleared from Leads.</p></div>';
    body += tags(lead, { detail: true }).replace(/<span class="type-label[^<]*<\/span>/, '');
    const cbtn = contactButtons(lead, { sm: false });
    if (cbtn.length) body += `<div class="contact-actions">${cbtn.join('')}</div>`;
    else if (!lead.email && !lead.phone && !lead.link) body += '<p class="sheet-note">No email or phone yet. Add one with Edit when they give it.</p>';
    const fact = (dt, dd) => `<div><dt>${dt}</dt><dd>${dd}</dd></div>`;
    const facts = [fact('Home or Business', esc(TYPE_LABEL[lead.type] || TYPE_LABEL.unset))];
    if (lead.type === 'business') facts.push(fact('Business name', esc(lead.businessName || 'Not added')));
    facts.push(fact('Channel', esc(CHANNEL_LABEL[lead.channel] || 'Other')), fact('Paid or organic', esc(PAID_LABEL[lead.paid] || 'Unknown')),
      fact('First contact', `${esc(fmtStamp(lead.firstContactAt))} (locked)`), fact('Source', esc(originLabel(lead))),
      fact('Serviceable', esc(SERVICEABLE_LABEL[lead.serviceable] || 'Not set')));
    if (lead.status === 'active' || lead.status === 'archived') facts.push(fact('Follow-up date', esc(followUpFact(lead, today))));
    facts.push(fact('Last contacted', esc(lastContactedText(lead))),
      fact('Email', lead.email ? esc(lead.email) : 'Not added'),
      fact('Phone', lead.phone ? `<span class="phone">${esc(lead.phone)}</span>` : 'Not added'));
    if (lead.link) facts.push(fact('Link', esc(lead.link)));
    body += `<dl class="facts">${facts.join('')}</dl>`;
    if ((lead.messages || []).length) {
      body += `<div class="section-block"><h3>Messages</h3>${lead.messages.map((m) => `<div class="message-item"><time>${esc(fmtStamp(m.at))}</time>${esc(m.text)}</div>`).join('')}</div>`;
    }
    const rel = opts.related || { bookings: [], waitlist: [] };
    const relItems = [...(rel.bookings || []).map((b) => ({ ...b, kind: 'Rental request', tab: 'bookings', tabLabel: 'Rental requests' })), ...(rel.waitlist || []).map((w) => ({ ...w, kind: 'Waitlist', tab: 'waitlist', tabLabel: 'Waitlist' }))];
    body += '<div class="section-block"><h3>Rental requests and waitlist</h3>' + (relItems.length
      ? relItems.map((r) => `<a class="related-item" href="#" data-lead-act="open-tab" data-tab="${r.tab}">${r.kind}<span class="related-meta">${esc(fmtDay(mtDay(r.createdAt)))}${r.status ? ` · ${esc(r.status.charAt(0).toUpperCase() + r.status.slice(1))}` : ''} · open on ${r.tabLabel}</span></a>`).join('')
      : '<p class="muted-empty">No rental requests or waitlist entries.</p>') + '</div>';
    body += renderNotes(lead, opts);
    let hist = opts.history || [];
    // Older rows were stored before history existed: show where they came from.
    if (!hist.length && lead.createdAt) hist = [{ text: originLabel(lead), by: lead.origin === 'manual' || lead.manual ? 'Owner' : 'Contact form', at: lead.createdAt }];
    body += `<div class="section-block"><h3>History</h3>${hist.map((h) => `<div class="hist-item"><span class="hist-event">${esc(h.text)}</span><span class="hist-time">${esc(h.by || 'Owner')} · ${esc(fmtStamp(h.at))}</span></div>`).join('')}</div>`;
    return head + `<div class="drawer-body">${body}</div>`;
  }
  // opts.noteDraft, opts.noteError ('empty'|'failed'), opts.noteSaving, opts.editingNoteId, opts.editDraft
  function renderNotes(lead, opts = {}) {
    let h = '<div class="section-block"><h3>Notes</h3>';
    if (lead.status === 'converted') h += '<p class="sheet-note">Notes stay here after the rental is created. You can still add one.</p>';
    const err = opts.noteError === 'empty' ? S.noteEmpty : opts.noteError === 'failed' ? S.noteFailed : '';
    h += `<div class="note-compose${err ? ' has-error' : ''}"><label for="leadNewNote">Add note</label><textarea id="leadNewNote" rows="3" maxlength="2000">${esc(opts.noteDraft || '')}</textarea>`
      + (err ? `<span class="field-error" role="alert">${err}</span>` : '')
      + `<button class="btn btn-primary btn-sm" type="button" data-lead-act="add-note"${opts.noteSaving ? ' disabled' : ''}>${opts.noteSaving ? 'Saving…' : 'Add note'}</button></div>`;
    const notes = [...(lead.notes || [])].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    if (!notes.length) h += '<p class="muted-empty">No notes yet.</p>';
    notes.forEach((n) => {
      const when = esc(fmtStamp(n.at));
      if (opts.editingNoteId === n.id) {
        h += `<article class="note"><label class="visually-hidden" for="leadEditNote">Edit note from ${when}</label><textarea id="leadEditNote" rows="3" maxlength="2000">${esc(opts.editDraft != null ? opts.editDraft : n.text)}</textarea>`
          + (opts.editError ? `<span class="field-error" role="alert">${opts.editError === 'empty' ? S.noteEmpty : S.noteFailed}</span>` : '')
          + `<div class="note-tools"><button class="btn btn-primary btn-sm" type="button" data-lead-act="save-note" data-note="${esc(n.id)}">Save note</button><button class="btn btn-ghost btn-sm" type="button" data-lead-act="cancel-note">Cancel</button></div></article>`;
        return;
      }
      h += `<article class="note"><p class="note-text">${esc(n.text)}</p><div class="note-meta"><span class="note-author">${esc(n.by || 'Owner')}</span> <span class="note-time">${when}</span>${n.editedAt ? ' <span class="note-edited">Edited</span>' : ''}</div>`
        + `<div class="note-tools"><button class="btn-link" type="button" data-lead-act="edit-note" data-note="${esc(n.id)}" aria-label="Edit note from ${when}">Edit</button><button class="btn-link" type="button" data-lead-act="delete-note" data-note="${esc(n.id)}" aria-label="Delete note from ${when}">Delete</button></div></article>`;
    });
    return h + '</div>';
  }

  // ───────── Add / Edit form (R1, R2, R6, R19, R20, R26) ─────────
  function blankForm(today) {
    return { name: '', type: 'home', channel: '', email: '', phone: '', link: '', businessName: '', paid: 'unknown', firstContactOn: today, followUpOn: '', serviceable: 'not_set', note: '' };
  }
  function formFromLead(lead) {
    return { name: lead.name || '', type: lead.type === 'business' ? 'business' : lead.type === 'home' ? 'home' : '', channel: lead.channel || '', email: lead.email || '', phone: lead.phone || '', link: lead.link || '', businessName: lead.businessName || '', paid: lead.paid || 'unknown', followUpOn: lead.followUpOn || '', serviceable: lead.serviceable || 'not_set', firstContactAt: lead.firstContactAt };
  }
  // Client-side check, same rules as the server (_lib/leads.js validateLead). Returns { field: message }.
  function validateForm(v, { today, mode = 'add' } = {}) {
    const e = {};
    if (!String(v.name || '').trim()) e.name = 'Name';
    if (!['home', 'business'].includes(v.type)) e.type = 'Home or Business';
    if (!CHANNEL_LABEL[v.channel]) e.channel = 'Channel';
    const email = String(v.email || '').trim(), phone = String(v.phone || '').trim(), link = String(v.link || '').trim();
    if (email && !emailOk(email)) e.email = 'Email';
    if (phone && digits(phone).length < 10) e.phone = 'Phone';
    if (link && !linkOk(link)) e.link = 'Link (profile, listing or thread)';
    if (!e.channel && !email && !phone && !link && !NAME_ONLY.includes(v.channel)) e.identifier = 'Email, phone or link';
    if (mode === 'add') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.firstContactOn || '')) e.firstContactOn = 'First contact date';
      else if (v.firstContactOn > today) e.firstContactOn = 'First contact date';
    }
    return e;
  }
  // Map a 400 { fields } from the server onto the same keys.
  function serverErrors(fields) {
    const map = { name: 'Name', type: 'Home or Business', channel: 'Channel', email: 'Email', phone: 'Phone', link: 'Link (profile, listing or thread)', identifier: 'Email, phone or link', firstContactOn: 'First contact date', businessName: 'Business name', followUpOn: 'Follow-up date' };
    const out = {};
    Object.keys(fields || {}).forEach((k) => { if (map[k]) out[k] = map[k]; });
    return out;
  }
  // notice: { kind: 'dup'|'warn-name'|'warn-customer'|'failed', match, recordType, id, leadId }
  function dupNotice(n, mode) {
    if (!n) return '';
    if (n.kind === 'failed') return `<div class="notice err" role="alert">${mode === 'edit' ? S.editFailed : S.saveFailed}</div>`;
    if (n.kind === 'dup' && n.recordType === 'waitlist') return '<div class="notice err" role="alert">This email is already on the Waitlist.<div class="notice-actions"><button class="btn btn-ghost btn-sm" type="button" data-lead-act="open-tab" data-tab="waitlist">Open Waitlist</button></div></div>';
    if (n.kind === 'dup' && n.recordType === 'booking') return '<div class="notice err" role="alert">This email is already a rental request.<div class="notice-actions"><button class="btn btn-ghost btn-sm" type="button" data-lead-act="open-tab" data-tab="bookings">Open Rental requests</button></div></div>';
    if (n.kind === 'dup') return `<div class="notice err" role="alert">A lead with this ${esc(n.match === 'email' ? 'email' : n.match === 'link' ? 'link' : 'phone')} already exists.<div class="notice-actions"><button class="btn btn-ghost btn-sm" type="button" data-lead-act="open" data-id="${esc(n.leadId)}">View</button></div></div>`;
    if (n.kind === 'warn-name') return `<div class="notice" role="alert">A lead with this name and channel already exists.<div class="notice-actions"><button class="btn btn-primary btn-sm" type="button" data-lead-act="add-anyway">Add anyway</button><button class="btn btn-ghost btn-sm" type="button" data-lead-act="open" data-id="${esc(n.leadId)}">View</button></div></div>`;
    if (n.kind === 'warn-customer') return '<div class="notice" role="alert">Past customer. Add anyway?<div class="notice-actions"><button class="btn btn-primary btn-sm" type="button" data-lead-act="add-anyway">Add anyway</button><button class="btn btn-ghost btn-sm" type="button" data-lead-act="open-tab" data-tab="customers">Open customer</button></div></div>';
    return '';
  }
  function noticeFromResponse(status, body) {
    if (status === 409 && body && body.error === 'duplicate') return { kind: 'dup', match: body.match, recordType: body.recordType, id: body.id, leadId: body.leadId };
    if (status === 200 && body && body.saved === false && body.warning === 'name_channel') return { kind: 'warn-name', leadId: body.leadId };
    if (status === 200 && body && body.saved === false && body.warning === 'past_customer') return { kind: 'warn-customer', id: body.id };
    return null;
  }
  function choice(name, val, label, cur) {
    return `<label class="choice"><input type="radio" name="${name}" value="${val}"${cur === val ? ' checked' : ''}> ${label}</label>`;
  }
  function snoozeRow(today, target) {
    return `<div class="snooze-row" role="group" aria-label="Follow-up shortcuts">${SNOOZE.map(([l, k]) => `<button type="button" data-lead-act="snooze" data-target="${target}" data-date="${snoozeDate(today, k)}">${l}</button>`).join('')}</div>`;
  }
  // state: { mode, values, errors, notice, saving, today }
  function renderLeadForm(state) {
    const st = state || {};
    const v = st.values || blankForm(st.today);
    const e = st.errors || {};
    const mode = st.mode === 'edit' ? 'edit' : 'add';
    const req = ' <span class="req" aria-hidden="true">*</span>';
    const keys = Object.keys(e);
    let h = `<div class="drawer-head"><h2 id="leadFormTitle">${mode === 'edit' ? 'Edit lead' : 'Add lead'}</h2><button class="icon-close" type="button" data-lead-act="close-form" aria-label="Cancel">&times;</button></div>`;
    h += `<form class="drawer-body" id="leadForm" novalidate${st.saving ? ' aria-busy="true"' : ''}>`;
    if (keys.length) {
      const anchor = { name: 'leadName', type: 'leadTypeGroup', channel: 'leadChannel', identifier: 'leadIdentGroup', email: 'leadEmail', phone: 'leadPhone', link: 'leadLink', firstContactOn: 'leadDate', businessName: 'leadBiz', followUpOn: 'leadFu' };
      h += `<div class="notice err" role="alert"><strong>Fix ${keys.length} field${keys.length === 1 ? '' : 's'}:</strong> ${keys.map((k) => `<a href="#${anchor[k] || 'leadForm'}">${esc(e[k])}</a>`).join(' · ')}</div>`;
    }
    h += dupNotice(st.notice, mode);
    const errCls = (k) => (e[k] ? ' has-error' : '');
    h += `<div class="field${errCls('name')}"><label for="leadName">Name${req}</label><input id="leadName" name="name" value="${esc(v.name)}" maxlength="120" required autocomplete="off"></div>`;
    h += `<fieldset class="field-group${errCls('type')}" id="leadTypeGroup"><legend class="field-label">Home or Business${req}</legend><div class="choice-row">${choice('type', 'home', 'Home', v.type)}${choice('type', 'business', 'Business', v.type)}</div></fieldset>`;
    if (v.type === 'business') h += `<div class="field${errCls('businessName')}"><label for="leadBiz">Business name</label><input id="leadBiz" name="businessName" value="${esc(v.businessName)}" maxlength="120" autocomplete="off"></div>`;
    h += `<div class="field${errCls('channel')}"><label for="leadChannel">Channel${req}</label><select id="leadChannel" name="channel" required><option value=""${v.channel ? '' : ' selected'} disabled>Choose a channel</option>${CHANNEL_ORDER.map((k) => `<option value="${k}"${v.channel === k ? ' selected' : ''}>${CHANNEL_LABEL[k]}</option>`).join('')}</select></div>`;
    const identErr = e.identifier || e.email || e.phone || e.link;
    h += `<fieldset class="field-group${identErr ? ' has-error' : ''}" id="leadIdentGroup" aria-describedby="leadIdentHelp"><legend class="field-label">Email, phone, or a profile, listing or thread link</legend><span class="help" id="leadIdentHelp">${S.identHelp}</span>`
      + `<div class="subfield"><label for="leadEmail">Email</label><input id="leadEmail" name="email" type="email" value="${esc(v.email)}" autocomplete="off"></div>`
      + `<div class="subfield"><label for="leadPhone">Phone</label><input id="leadPhone" name="phone" type="tel" value="${esc(v.phone)}" autocomplete="off"></div>`
      + `<div class="subfield"><label for="leadLink">Link (profile, listing or thread)</label><input id="leadLink" name="link" type="url" value="${esc(v.link)}" autocomplete="off"></div>`
      + (e.identifier ? `<span class="field-error">${S.identError}</span>` : '') + '</fieldset>';
    h += `<fieldset class="field-group"><legend class="field-label">Paid or organic${req}</legend><div class="choice-row">${choice('paid', 'paid', 'Paid', v.paid)}${choice('paid', 'organic', 'Organic', v.paid)}${choice('paid', 'unknown', 'Unknown', v.paid)}</div></fieldset>`;
    if (mode === 'add') {
      h += `<div class="field${errCls('firstContactOn')}"><label for="leadDate">First contact date${req}</label><input id="leadDate" name="firstContactOn" type="date" value="${esc(v.firstContactOn)}" max="${esc(st.today)}" required>${e.firstContactOn ? `<span class="field-error">${S.dateFuture}</span>` : ''}</div>`;
    } else {
      h += `<div class="field"><span class="field-label">First contact date</span><p class="readonly-value">${esc(fmtDay(mtDay(v.firstContactAt)))} · can't be changed (sets the week it counts in)</p></div>`;
    }
    h += `<div class="field${errCls('followUpOn')}"><label for="leadFu">Follow-up date</label><div class="field-with-clear"><input id="leadFu" name="followUpOn" type="date" value="${esc(v.followUpOn)}"><button class="btn-clear" type="button" data-lead-act="clear-date" data-target="leadFu">Clear</button></div>${snoozeRow(st.today, 'leadFu')}</div>`;
    h += `<fieldset class="field-group"><legend class="field-label">Serviceable</legend><div class="choice-row">${choice('serviceable', 'yes', 'Yes', v.serviceable)}${choice('serviceable', 'no', 'No', v.serviceable)}${choice('serviceable', 'not_set', 'Not set', v.serviceable)}</div></fieldset>`;
    if (mode === 'add') h += `<div class="field"><label for="leadNote">Note</label><textarea id="leadNote" name="note" rows="3" maxlength="2000">${esc(v.note)}</textarea></div>`;
    h += `<div class="form-actions"><button class="btn btn-primary" type="submit"${st.saving ? ' disabled' : ''}>${st.saving ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Save lead'}</button><button class="btn btn-ghost" type="button" data-lead-act="close-form">Cancel</button></div></form>`;
    return h;
  }
  // The JSON body for POST (add) or PATCH (edit). Business name is never sent for Home (R20).
  function formPayload(v, mode) {
    const out = { name: String(v.name || '').trim(), type: v.type, channel: v.channel, paid: v.paid || 'unknown', email: String(v.email || '').trim(), phone: String(v.phone || '').trim(), link: String(v.link || '').trim(), serviceable: v.serviceable || 'not_set', followUpOn: v.followUpOn || null };
    if (v.type === 'business') out.businessName = String(v.businessName || '').trim();
    if (mode !== 'edit') { out.firstContactOn = v.firstContactOn; if (String(v.note || '').trim()) out.note = String(v.note).trim(); }
    return out;
  }

  // ───────── Log contact (R8) ─────────
  function renderLogContact(lead, st = {}) {
    const v = st.values || { how: '', at: st.nowLocal || '', note: '', followUpOn: '' };
    const e = st.errors || {};
    const fu = followUpLabel(lead, st.today);
    const cur = fu ? fu.text : 'Not set';
    let h = `<div class="drawer-head"><h2 id="leadLogTitle">Log contact · ${esc(lead.name)}</h2><button class="icon-close" type="button" data-lead-act="close-form" aria-label="Cancel">&times;</button></div><form class="drawer-body" id="leadLogForm" novalidate>`;
    if (st.failed) h += `<div class="notice err" role="alert">${S.touchFailed}</div>`;
    h += `<fieldset class="field-group${e.how ? ' has-error' : ''}"><legend class="field-label">How did you reach them? <span class="req" aria-hidden="true">*</span></legend><div class="choice-row">${Object.keys(HOW_LABEL).map((k) => choice('how', k, HOW_LABEL[k], v.how)).join('')}</div>${e.how ? `<span class="field-error" role="alert">${S.howRequired}</span>` : ''}</fieldset>`;
    h += `<div class="field${e.at ? ' has-error' : ''}"><label for="leadLogAt">When</label><input id="leadLogAt" name="at" type="datetime-local" value="${esc(v.at)}" max="${esc(st.nowLocal || '')}">${e.at ? `<span class="field-error" role="alert">${S.whenFuture}</span>` : ''}</div>`;
    h += `<div class="field"><label for="leadLogNote">Note</label><textarea id="leadLogNote" name="note" rows="3" maxlength="2000">${esc(v.note)}</textarea></div>`;
    h += `<div class="field"><label for="leadLogFu">Next follow-up</label><div class="field-with-clear"><input id="leadLogFu" name="followUpOn" type="date" value="${esc(v.followUpOn)}"><button class="btn-clear" type="button" data-lead-act="clear-date" data-target="leadLogFu">Clear</button></div>${snoozeRow(st.today, 'leadLogFu')}<p class="help">Current: ${esc(cur)}. Leave empty to clear it after this contact.</p></div>`;
    h += `<div class="form-actions"><button class="btn btn-primary" type="submit"${st.saving ? ' disabled' : ''}>${st.saving ? 'Saving…' : 'Save'}</button><button class="btn btn-ghost" type="button" data-lead-act="close-form">Cancel</button></div></form>`;
    return h;
  }
  // Wall-clock "YYYY-MM-DDTHH:MM" in MT (datetime-local value) and back to an ISO instant.
  function mtLocalInput(ms) {
    const p = mtParts(ms);
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  }
  function mtLocalToIso(local) {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(String(local || ''));
    if (!m) return null;
    for (const off of [7, 6]) {
      const ms = Date.parse(`${m[1]}T${m[2]}:${m[3]}:00.000Z`) + off * 3600000;
      if (mtLocalInput(ms) === local) return new Date(ms).toISOString();
    }
    return null;
  }

  // ───────── Archive / Not real / Convert sheets ─────────
  function renderArchive(lead, st = {}) {
    const name = esc(lead.name);
    return `<div class="drawer-head"><h2 id="leadArchiveTitle">Archive ${name}</h2><button class="icon-close" type="button" data-lead-act="close-form" aria-label="Cancel">&times;</button></div><form class="drawer-body" id="leadArchiveForm">`
      + (st.failed ? `<div class="notice err" role="alert">${S.archiveFailed}</div>` : '')
      + `<p class="sheet-note">Archive ${name}? Optional reason. Archived leads still count as real leads.</p>`
      + `<fieldset class="reason-list"><legend class="field-label">Archive reason (optional)</legend>${Object.keys(ARCHIVE_REASON_LABEL).map((k) => `<label><input type="radio" name="reason" value="${k}"${st.reason === k ? ' checked' : ''}> ${ARCHIVE_REASON_LABEL[k]}</label>`).join('')}</fieldset>`
      + '<div class="field"><label for="leadArchiveNote">Note</label><input id="leadArchiveNote" name="note" maxlength="2000"></div>'
      + `<div class="form-actions"><button class="btn btn-primary" type="submit"${st.saving ? ' disabled' : ''}>Archive lead</button><button class="btn btn-ghost" type="button" data-lead-act="close-form">Cancel</button></div></form>`;
  }
  function renderNotReal(lead, st = {}) {
    return `<div class="drawer-head"><h2 id="leadNotRealTitle">Not a real lead: ${esc(lead.name)}</h2><button class="icon-close" type="button" data-lead-act="close-form" aria-label="Cancel">&times;</button></div><form class="drawer-body" id="leadNotRealForm" novalidate>`
      + (st.failed ? `<div class="notice err" role="alert">${S.saveFailed}</div>` : '')
      + '<p class="sheet-note">Not a real lead is for spam, junk, duplicates and tests. It\'s left out of lead counts (back to the week it came in). An out-of-area person is a real lead: set Serviceable to No instead.</p>'
      + `<fieldset class="reason-list${st.error ? ' has-error' : ''}"><legend class="field-label">Reason <span class="req" aria-hidden="true">*</span></legend>${Object.keys(NOT_REAL_LABEL).map((k) => `<label><input type="radio" name="reason" value="${k}"${st.reason === k ? ' checked' : ''}> ${NOT_REAL_LABEL[k]}</label>`).join('')}</fieldset>`
      + (st.error ? `<span class="field-error" role="alert">${S.pickReason}</span>` : '')
      + `<div class="form-actions"><button class="btn btn-primary" type="submit"${st.saving ? ' disabled' : ''}>Mark not real</button><button class="btn btn-ghost" type="button" data-lead-act="close-form">Cancel</button></div></form>`;
  }
  function renderConvertNeedsContact(lead, st = {}) {
    const name = esc(lead.name);
    const e = st.errors || {};
    return `<div class="drawer-head"><h2 id="leadConvertTitle">Convert ${name} to booking</h2><button class="icon-close" type="button" data-lead-act="close-form" aria-label="Cancel">&times;</button></div><form class="drawer-body" id="leadNeedsForm" novalidate>`
      + (st.notice ? dupNotice(st.notice, 'edit') : '')
      + `<p class="sheet-note">${name} has no phone or email yet. The New rental form needs one to create the customer.</p><p class="notice">${S.convertNeeds}</p>`
      + `<div class="field${e.phone ? ' has-error' : ''}"><label for="leadNeedsPhone">Phone</label><input id="leadNeedsPhone" name="phone" type="tel" value="${esc((st.values || {}).phone || '')}" autocomplete="off"></div>`
      + `<div class="field${e.email ? ' has-error' : ''}"><label for="leadNeedsEmail">Email</label><input id="leadNeedsEmail" name="email" type="email" value="${esc((st.values || {}).email || '')}" autocomplete="off"></div>`
      + `<div class="form-actions"><button class="btn btn-primary" type="submit"${st.saving ? ' disabled' : ''}>Save and continue</button><button class="btn btn-ghost" type="button" data-lead-act="close-form">Cancel</button></div></form>`;
  }
  function needsContact(lead) { return !String(lead.email || '').trim() && !String(lead.phone || '').trim(); }

  // ───────── Convert prefill (R10, R28) ─────────
  // The rate is never hard-coded: it is read from the live Pricing tables passed in (home = months,
  // business = business). Rental length starts empty, so the rate starts empty and is filled from the
  // right table when he picks a length; a missing table leaves it empty.
  function rateFromPricing(months, rentalType, pricing) {
    const m = parseInt(months, 10);
    if (!Number.isFinite(m) || m < 1) return '';
    const key = Math.max(1, Math.min(12, m));
    const table = rentalType === 'business' ? pricing && pricing.business : pricing && pricing.months;
    const v = table ? Number(table[key]) : NaN;
    return Number.isFinite(v) && v > 0 ? v : '';
  }
  function convertPrefill(lead, { months = '', pricing } = {}) {
    const rentalType = lead.type === 'business' ? 'business' : 'residential';
    return {
      sourceLeadId: lead.id,
      status: 'scheduled',
      chamberId: '',
      startDate: '',
      endDate: '',
      rentalType,
      businessName: rentalType === 'business' ? lead.businessName || '' : '',
      'renter-name': lead.name || '',
      'renter-email': String(lead.email || '').trim(),
      'renter-phone': String(lead.phone || '').trim(),
      paymentStatus: 'unpaid',
      paidAmount: 0,
      monthlyRate: rateFromPricing(months, rentalType, pricing),
      notes: 'Converted from lead.',
    };
  }
  function convertBanner(lead) {
    return `<div class="from-lead lx-from-lead">From lead: <a href="#" data-lead-act="open" data-id="${esc(lead.id)}">${esc(lead.name)}</a> · ${S.convertNotesHint.replace('(Lead notes)', `(<a href="#" data-lead-act="open" data-id="${esc(lead.id)}">Lead notes</a>)`)}</div>`;
  }

  // ───────── Home card and nav badge (R17) ─────────
  // count: a number, or null when the read failed (never 0 for missing data).
  function homeCardValue(count) { return Number.isFinite(count) ? String(count) : S.noData; }
  function badgeHtml(count) {
    if (!Number.isFinite(count) || count <= 0) return '';
    return `<span class="nav-badge" aria-label="${count} leads to follow up">${count}</span>`;
  }

  // ───────── Lead links from other tabs (R16) ─────────
  function leadForRecord(leads, rec) {
    const e = String(rec && rec.email || '').trim().toLowerCase();
    const p = digits(rec && rec.phone).slice(-10);
    return (leads || []).find((l) => (e && String(l.email || '').trim().toLowerCase() === e) || (p.length === 10 && digits(l.phone).slice(-10) === p)) || null;
  }
  function fromLeadHtml(lead, name) {
    if (!lead && !name) return '';
    const id = lead ? esc(lead.id) : '';
    const n = esc(lead ? lead.name : name);
    return `<div class="from-lead lx-from-lead">From lead: <a href="#" data-lead-act="open" data-id="${id}">${n}</a> · <a href="#" data-lead-act="open" data-id="${id}">Lead notes</a></div>`;
  }

  return {
    TZ, S, TEST_STRINGS: TX, CHANNEL_LABEL, TYPE_LABEL, PAID_LABEL, SERVICEABLE_LABEL, ARCHIVE_REASON_LABEL, NOT_REAL_LABEL, HOW_LABEL, VIEWS, EMPTY_VIEW, NAME_ONLY,
    esc, mtDay, fmtDay, fmtStamp, fmtClock, addDays, snoozeDate, telHref,
    followUpLabel, followUpFact, lastContactedLabel, originLabel, contactOff, isDue, dueCount, counts, matchesSearch, sortLeads, visibleLeads,
    contactButtons, cardActions, renderRow, renderCard, renderLeadsPanel, renderDetail, renderNotes,
    blankForm, formFromLead, validateForm, serverErrors, dupNotice, noticeFromResponse, renderLeadForm, formPayload,
    renderLogContact, mtLocalInput, mtLocalToIso, renderArchive, renderNotReal, renderConvertNeedsContact, needsContact,
    rateFromPricing, convertPrefill, convertBanner, homeCardValue, badgeHtml, leadForRecord, fromLeadHtml,
  };
});
