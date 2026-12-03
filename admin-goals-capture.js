// Goals Phase 2 one-tap capture (capabilities.md R28, R29). Rentals › "Renewals coming up" (Log check-in + their
// answer) and Customers › "Past renters" (Invited back / They replied). Strings come from window.PurebaricGoalsStrings.
// Writes go through the existing admin PATCH routes; nothing here writes to the Leads list.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.PurebaricGoalsCapture = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  const TZ = 'America/Denver';
  const S = (id) => { const t = root && root.PurebaricGoalsStrings; return t && t[id] != null ? t[id] : ''; };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fill = (id, vals) => Object.keys(vals || {}).reduce((t, k) => t.split('{' + k + '}').join(String(vals[k])), S(id));
  const today = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms == null ? Date.now() : ms));
  const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const monDay = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const HOW = [['text', 'S-CH-TEXT'], ['call', 'S-CH-CALL'], ['email', 'S-CH-EMAIL'], ['in_person', 'S-P2-INPERSON']];
  const ANSWERS = [['renewing', 'S-P2-REN'], ['not_renewing', 'S-P2-NOTREN'], ['no_answer', 'S-P2-NOANS']];
  const UNDO_MS = 10000;

  // Active rentals with a portal end date in the next 60 days, soonest first (R28).
  function renewalsComing(rentals, nowMs) {
    const t = today(nowMs), until = addDays(t, 60);
    return (rentals || []).filter((r) => r && r.status === 'active' && r.endDate && r.endDate > t && r.endDate <= until)
      .sort((a, b) => a.endDate.localeCompare(b.endDate));
  }
  function lastCheckIn(r) { return (r.checkIns || []).map((c) => c && c.at).filter(Boolean).sort().pop() || null; }
  // Past renters (R29): customers with rentals, none active or scheduled, the last one ended. Do-not-contact are left out (T29b).
  function isDoNotContact(c) {
    const tags = (c.tags || []).map((x) => String(x).toLowerCase().replace(/[\s_]+/g, '-'));
    return !!(c.doNotContact || tags.indexOf('do-not-contact') >= 0 || tags.indexOf('dnc') >= 0);
  }
  function pastRenters(customers, nowMs) {
    const t = today(nowMs);
    return (customers || []).map((c) => {
      const rs = (c.rentals || []).filter((r) => r && r.status !== 'cancelled');
      if (!rs.length || rs.some((r) => r.status === 'active' || r.status === 'scheduled' || (r.endDate && r.endDate >= t))) return null;
      const ended = rs.map((r) => r.endDate).filter(Boolean).sort().pop();
      return ended ? { customer: c, ended, doNotContact: isDoNotContact(c) } : null;
    }).filter(Boolean).sort((a, b) => b.ended.localeCompare(a.ended));
  }
  function validDay(day, nowMs) { const t = today(nowMs); return /^\d{4}-\d{2}-\d{2}$/.test(day || '') && day <= t && day >= addDays(t, -60); }

  function rentalTitle(r, chambers) {
    const ch = (chambers || []).find((c) => c.id === r.chamberId);
    return [ch ? ch.name : '', r.rentalType === 'business' ? 'Business' : 'Home'].filter(Boolean).join(' · ');
  }
  function renewalsHtml(rentals, { chambers, nowMs, openId, form } = {}) {
    const rows = renewalsComing(rentals, nowMs);
    if (!rows.length) return '';
    let h = '<h3>' + esc(S('S-P2-RENTALS')) + '</h3><div class="list">';
    rows.forEach((r) => {
      const last = lastCheckIn(r);
      h += '<div class="lrow" data-rental="' + esc(r.id) + '"><span><span>' + esc(rentalTitle(r, chambers)) + '</span><br><span class="small">' + esc(fill('S-P2-ENDS', { date: monDay(r.endDate) })) + ' · '
        + esc(last ? fill('S-P2-LAST', { date: monDay(last) }) : S('S-P2-NONE')) + '</span></span><button type="button" class="btn ghost" data-checkin="' + esc(r.id) + '" aria-expanded="' + (openId === r.id ? 'true' : 'false') + '">' + esc(S('S-P2-CHECKIN')) + '</button></div>';
    });
    h += '</div>';
    const open = rows.find((r) => r.id === openId);
    if (open) h += sheetHtml(open, Object.assign({ chambers, nowMs }, form || {}));
    return h;
  }
  function sheetHtml(r, { chambers, nowMs, how = 'text', at, answer, note = '', error = '', saving = false } = {}) {
    const day = at || today(nowMs);
    const opt = (group, val, label, on) => '<button type="button" class="opt" data-' + group + '="' + val + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(S(label)) + '</button>';
    const prev = r.renewal && r.renewal.answer;
    const ans = answer || prev || 'no_answer';
    return '<div class="sheet" role="dialog" aria-labelledby="gc-ci-h" data-sheet="' + esc(r.id) + '"><h2 id="gc-ci-h">' + esc(S('S-P2-CHECKIN')) + '</h2><p class="meta">' + esc(rentalTitle(r, chambers)) + ' · ' + esc(fill('S-P2-ENDS', { date: monDay(r.endDate) })) + '</p>'
      + '<fieldset><legend>' + esc(S('S-P2-HOW')) + '</legend><div class="opts">' + HOW.map(([v, id]) => opt('how', v, id, v === how)).join('') + '</div></fieldset>'
      + '<label class="f" for="gc-ci-date">' + esc(S('S-P2-DATE')) + '</label><input id="gc-ci-date" type="date" value="' + esc(day) + '" min="' + addDays(today(nowMs), -60) + '" max="' + today(nowMs) + '"' + (error === 'date' ? ' aria-invalid="true" aria-describedby="gc-ci-err"' : '') + '>'
      + '<p class="small' + (error === 'date' ? ' err' : '') + '" id="gc-ci-err">' + esc(S('S-P2-DATEERR')) + '</p>'
      + '<fieldset><legend>' + esc(S('S-P2-ANSWER')) + '</legend><div class="opts">' + ANSWERS.map(([v, id]) => opt('answer', v, id, v === ans)).join('') + '</div></fieldset>'
      + '<label class="f" for="gc-ci-note">' + esc(S('S-P2-NOTE')) + '</label><textarea id="gc-ci-note" rows="2">' + esc(note) + '</textarea>'
      + (error === 'save' ? '<p class="err" role="alert">' + esc(S('S-P2-FAIL')) + '</p>' : '')
      + '<div class="opts" style="margin-top:10px"><button type="button" class="btn" data-save="' + esc(r.id) + '"' + (saving ? ' disabled' : '') + '>' + esc(saving ? S('S-P2-SAVING') : S('S-P2-SAVE')) + '</button><button type="button" class="btn ghost" data-cancel="1">' + esc(S('S-P2-CANCEL')) + '</button></div></div>';
  }
  function pastHtml(customers, { nowMs, saving } = {}) {
    const rows = pastRenters(customers, nowMs);
    if (!rows.length) return '';
    let h = '<h3>' + esc(S('S-P2-PAST')) + '</h3><div class="list">';
    rows.forEach(({ customer: c, ended, doNotContact }) => {
      const wb = c.winBack || {};
      const k = esc(c.manualId || c.key || c.email || '');
      h += '<div class="lrow" data-past="' + k + '"><span><span>' + esc(c.name || c.email || '') + '</span><br><span class="small">' + esc(fill('S-P2-WB-ENDED', { date: monDay(ended) })) + '</span></span>';
      if (!doNotContact) {
        h += '<span class="opts"><button type="button" class="btn ghost" data-wb="sent" data-key="' + k + '" aria-pressed="' + (wb.sentAt ? 'true' : 'false') + '"' + (saving === k + ':sent' ? ' disabled' : '') + '>' + esc(saving === k + ':sent' ? S('S-P2-SAVING') : S('S-P2-WB-SENT')) + '</button>'
          + '<button type="button" class="btn ghost" data-wb="replied" data-key="' + k + '" aria-pressed="' + (wb.repliedAt ? 'true' : 'false') + '"' + (saving === k + ':replied' ? ' disabled' : '') + '>' + esc(saving === k + ':replied' ? S('S-P2-SAVING') : S('S-P2-WB-REPLY')) + '</button></span>';
      }
      h += '</div>';
    });
    return h + '</div>';
  }

  // ───────── DOM wiring ─────────
  function toast(msg, onUndo) {
    if (typeof document === 'undefined') return;
    const old = document.querySelector('.gc-toast'); if (old) old.remove();
    const t = document.createElement('div');
    t.className = 'gc-toast'; t.setAttribute('role', 'status');
    t.innerHTML = '<span>' + esc(msg) + '</span>' + (onUndo ? '<button type="button">' + esc(S('S-P2-UNDO')) + '</button>' : '');
    document.body.appendChild(t);
    const timer = setTimeout(() => t.remove(), UNDO_MS);
    if (onUndo) t.querySelector('button').addEventListener('click', () => { clearTimeout(timer); t.remove(); onUndo(); });
  }
  function mountRenewals(el, deps) {
    if (!el) return;
    const st = el.__gc || (el.__gc = { openId: null, form: {} });
    st.deps = deps;
    const draw = () => { el.className = 'gc'; el.innerHTML = renewalsHtml(deps.rentals(), { chambers: deps.chambers(), openId: st.openId, form: st.form }); };
    st.draw = draw;
    if (!el.__gcBound) {
      el.__gcBound = true;
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('button'); if (!b) return;
        const s = el.__gc, d = s.deps;
        const keep = () => { const n = el.querySelector('#gc-ci-note'), dt = el.querySelector('#gc-ci-date'); if (n) s.form.note = n.value; if (dt) s.form.at = dt.value; };
        if (b.dataset.checkin) { s.openId = s.openId === b.dataset.checkin ? null : b.dataset.checkin; s.form = {}; s.draw(); const f = el.querySelector('.sheet .opt'); if (f) f.focus(); return; }
        if (b.dataset.cancel) { const id = s.openId; s.openId = null; s.form = {}; s.draw(); const t = el.querySelector('[data-checkin="' + id + '"]'); if (t) t.focus(); return; }
        if (b.dataset.how) { keep(); s.form.how = b.dataset.how; s.draw(); return; }
        if (b.dataset.answer) { keep(); s.form.answer = b.dataset.answer; s.draw(); return; }
        if (b.dataset.save) {
          keep();
          const id = b.dataset.save, r = (d.rentals() || []).find((x) => x.id === id); if (!r) return;
          const at = s.form.at || today();
          if (!validDay(at)) { s.form.error = 'date'; s.draw(); const i = el.querySelector('#gc-ci-date'); if (i) i.focus(); return; }
          const prev = r.renewal || null;
          const body = { checkIn: { how: s.form.how || 'text', at, note: s.form.note || '' } };
          const ans = s.form.answer || (prev && prev.answer) || 'no_answer';
          if (!prev || prev.answer !== ans) body.renewal = { answer: ans };
          s.form.saving = true; s.form.error = ''; s.draw();
          try {
            const res = await d.api('/api/admin/rentals/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(body) });
            d.replaceRental(res.rental);
            s.openId = null; s.form = {}; s.draw();
            const ciId = res.checkIn && res.checkIn.id;
            toast(S('S-P2-SAVED'), async () => {
              const undo = { undoCheckIn: ciId };
              if (body.renewal) undo.renewal = { restore: prev };
              try { const u = await d.api('/api/admin/rentals/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(undo) }); d.replaceRental(u.rental); s.draw(); }
              catch (err) { toast(S('S-P2-FAIL')); }
            });
          } catch (err) {
            s.form.saving = false; s.form.error = err && err.code === 'check_in_date' ? 'date' : 'save'; s.draw();
          }
        }
      });
    }
    draw();
  }
  function mountPast(el, deps) {
    if (!el) return;
    const st = el.__gc || (el.__gc = { saving: null });
    st.deps = deps;
    const draw = () => { el.className = 'gc'; el.innerHTML = pastHtml(deps.customers(), { saving: st.saving }); };
    st.draw = draw;
    if (!el.__gcBound) {
      el.__gcBound = true;
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('button[data-wb]'); if (!b) return;
        const s = el.__gc, d = s.deps;
        const key = b.dataset.key, step = b.dataset.wb;
        const c = (d.customers() || []).find((x) => (x.manualId || x.key || x.email) === key); if (!c) return;
        const on = !!(c.winBack && (step === 'sent' ? c.winBack.sentAt : c.winBack.repliedAt));
        s.saving = key + ':' + step; s.draw();
        try {
          let id = c.manualId;
          if (!id) { // a past renter with no Customers record yet: save one first (name, email, phone only)
            const made = await d.api('/api/admin/customers', { method: 'POST', body: JSON.stringify({ name: c.name || c.email, email: c.email || '', phone: c.phone || '', noEmail: !c.email }) });
            id = made.customer && made.customer.id; c.manualId = id;
          }
          const send = (undo) => d.api('/api/admin/customers/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ winBack: { step, undo } }) });
          const res = await send(on);
          c.winBack = res.customer && res.customer.winBack; s.saving = null; s.draw(); d.changed && d.changed();
          if (!on) toast(step === 'sent' ? S('S-P2-WB-SAVED') : S('S-P2-WB-REPLY-SAVED'), async () => {
            try { const u = await send(true); c.winBack = u.customer && u.customer.winBack; s.draw(); d.changed && d.changed(); } catch (err) { toast(S('S-P2-FAIL')); }
          });
        } catch (err) { s.saving = null; s.draw(); toast(S('S-P2-FAIL')); }
      });
    }
    draw();
  }

  return { renewalsComing, pastRenters, lastCheckIn, validDay, renewalsHtml, sheetHtml, pastHtml, mountRenewals, mountPast, isDoNotContact };
});
