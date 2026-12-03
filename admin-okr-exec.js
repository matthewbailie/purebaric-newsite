// Goals page (Site OKRs & Analytics › Goals). Renders the `executive` block of GET /api/admin/metrics.
// Every visible string comes from window.PurebaricGoalsStrings (frozen strings.md snapshot); numbers come from the
// payload. Read-only: nothing is stored in the browser. Routes: #okrs, #okrs/<fill|keep|leads|costs>[/<id>].
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.PurebaricGoals = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  const DRILLS = ['fill', 'keep', 'leads', 'costs'];
  const GOAL_OF = { fill: 'O1', keep: 'O2', leads: 'O3' };
  const KEY_OF = { O1: 'fill', O2: 'keep', O3: 'leads' };
  const TAB_LABEL = { Rentals: 'Rentals', Home: 'Home', Leads: 'Leads', Waitlist: 'Waitlist', Customers: 'Customers', 'Rental requests': 'Rental requests', 'Analytics & Data': 'Analytics & Data' };
  let STR = (root && root.PurebaricGoalsStrings) || {};
  const S = (id) => (STR[id] == null ? '' : STR[id]);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fill = (id, vals) => Object.keys(vals || {}).reduce((t, k) => t.split('{' + k + '}').join(String(vals[k])), S(id));
  const ICON = { ok: '✓', risk: '!', off: '✕', few: '–', nt: '·', nodata: '?' };
  const WORD = { ok: 'S-ST-OK', risk: 'S-ST-RISK', off: 'S-ST-OFF', few: 'S-ST-FEW', nt: 'S-ST-NT', nodata: 'S-ST-NODATA' };
  const st = (s) => (WORD[s] ? s : 'nt');

  function parseHash(hash) {
    const m = /^#okrs(?:\/([a-z]+))?(?:\/([a-z0-9]+))?$/i.exec(String(hash || '').trim());
    if (!m || !m[1]) return { drill: null, item: null };
    const drill = m[1].toLowerCase();
    if (DRILLS.indexOf(drill) < 0) return { drill: null, item: null };
    return { drill, item: m[2] ? m[2].toUpperCase() : null };
  }
  function hashFor(view) {
    if (!view || !view.drill) return '#okrs';
    return '#okrs/' + view.drill + (view.item ? '/' + view.item.toLowerCase() : '');
  }

  // "Week of Nov 30 – Dec 6" (Mon–Sun, MT) for the loading and error states, before any payload arrives.
  function weekLabel(nowMs) {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs == null ? Date.now() : nowMs));
    const d = new Date(day + 'T12:00:00Z');
    const mon = new Date(d); mon.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
    const f = (x) => x.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
    return fill('S-WEEKOF', { start: f(mon), end: f(sun) });
  }

  // ───────── small pieces ─────────
  function dot(s) { s = st(s); return '<span class="dot d-' + s + '" aria-hidden="true">' + ICON[s] + '</span><span class="sr">' + esc(S(WORD[s])) + '</span>'; }
  function pill(s) { s = st(s); return '<span class="pill p-' + s + '"><span aria-hidden="true">' + ICON[s] + '</span>' + esc(S(WORD[s])) + '</span>'; }
  function cellOf(data, id) { return (data.kr && data.kr[id]) || (data.rows && data.rows[id]) || { value: null, text: S('S-ST-NODATA'), status: 'nodata' }; }
  function shortName(id) { return S('S-' + id + '-SH') || S('S-' + id + '-L'); }
  function longName(id, cell) { return (cell && cell.label) || S('S-' + id + '-L'); }
  function targetShort(id, cell) { return (cell && cell.targetShort) || (cell && typeof cell.target === 'string' && cell.target) || S('S-' + id + '-TS'); }
  function firstPart(text) { return String(text == null ? '' : text).split(' · ')[0]; }
  function openBtn(tab, id) {
    const label = TAB_LABEL[tab] || tab;
    return '<button type="button" class="back linkish" data-open="' + esc(tab) + '"' + (id ? ' data-for="' + esc(id) + '"' : '') + (id === 'I5' ? ' data-lead-due="1"' : '') + '>' + esc(fill('S-OPEN', { tab: label })) + '</button>';
  }

  function header(data, opts) {
    const period = (opts && opts.period) || (data && data.period && data.period.name) || 'week';
    const seg = [['week', 'S-PERIOD-W'], ['month', 'S-PERIOD-M'], ['quarter', 'S-PERIOD-Q']].map(([p, id]) =>
      '<button type="button" role="radio" data-period="' + p + '" aria-checked="' + (p === period ? 'true' : 'false') + '">' + esc(S(id)) + '</button>').join('');
    const label = data && data.period ? data.period.label : (opts && opts.periodLabel) || (period === 'week' ? weekLabel(opts && opts.nowMs) : '');
    const meta = '<p class="meta">' + (label ? '<span>' + esc(label) + '</span>' : '') + (data && data.updated && !(opts && (opts.state === 'loading' || opts.state === 'error')) ? ' · <span data-mx-updated>' + esc(data.updated) + '</span>' : '') + '</p>';
    return '<div class="goals-head"><h2>' + esc(S('S-TAB')) + '</h2><div class="seg" role="radiogroup" aria-label="' + esc(S('S-PERIOD-LBL')) + '">' + seg + '</div></div>' + meta;
  }

  function overviewValue(id, c) {
    if (c.status === 'nodata') return S('S-ST-NODATA');
    if (c.status === 'nt' || c.empty) return '—';
    // I13's text is "$1,110 · 0 failed"; the overview row is the failed count, never the cash collected.
    if (id === 'I13') {
      if (c.failed == null || !Number.isFinite(Number(c.failed))) return S('S-ST-NODATA');
      return String(c.failed);
    }
    return firstPart(c.text);
  }
  function row(data, id, key) {
    const c = cellOf(data, id);
    const v = overviewValue(id, c);
    const t = targetShort(id, c);
    return '<li><a class="row" href="#okrs/' + key + '/' + id.toLowerCase() + '" data-id="' + id + '">' + dot(c.status) + '<span class="nm">' + esc(shortName(id)) + '</span>'
      + '<span class="vt"><span class="v">' + esc(v) + '</span>' + (t ? '<span class="t"><span class="sr">' + esc(fill('S-TARGET', { x: t })) + '</span><span aria-hidden="true">' + esc(t) + '</span></span>' : '') + '</span></a></li>';
  }

  function definition(id) { return S('S-' + id + '-D') || (id === 'KR5' ? S('S-DEF-1') : id === 'C2' ? S('S-DEF-2') : ''); }

  function goalCard(data, g, o) {
    const open = !!(o.openRows && o.openRows.has(g.id));
    const pop = o.pop === g.id;
    const head = cellOf(data, g.head);
    let h = '<section class="goal' + (open ? ' open' : '') + '" aria-labelledby="' + g.id + '-h" data-goal="' + g.id + '">';
    if (o.cover !== false) h += '<a class="cover" href="#okrs/' + g.key + '" aria-label="' + esc(g.title) + '"></a>';
    h += '<div class="goal-top"><div><div class="eyebrow">' + esc(S('S-D-GOAL')) + ' ' + g.num + '</div><h3 id="' + g.id + '-h">' + esc(g.title) + '</h3></div>'
      + '<div class="pill-wrap">' + pill(g.status) + '<button type="button" class="info" data-info="' + g.id + '" aria-label="' + esc(fill('S-INFO', { label: longName(g.head, head) })) + '" aria-expanded="' + (pop ? 'true' : 'false') + '">i</button></div></div>';
    if (head.status === 'nodata') {
      h += '<div class="big"><span class="n nd">' + esc(S('S-ST-NODATA')) + '</span></div><div class="bar" role="img" aria-label="' + esc(S('S-ST-NODATA')) + '"></div>';
    } else {
      h += '<div class="big"><span class="n">' + esc(g.big.text) + '</span>' + (g.sub ? '<span class="sub">' + esc(g.sub) + '</span>' : '') + '</div>';
      if (g.cover) h += '<div class="small cover-line">' + esc(g.cover) + '</div>';
      const b = g.bar || { pct: 0, tick: null, label: '' };
      h += '<div class="bar" role="img" aria-label="' + esc(b.label) + '"><span class="fill f-' + st(head.status) + '" style="width:' + (b.pct || 0) + '%"></span>'
        + (b.tick == null ? '' : '<span class="tick" style="left:calc(' + b.tick + '% - 1px)"></span>') + '</div>';
      h += '<div class="gapline"><span>' + esc(g.gap || (head.status === 'nt' ? S('S-CHK-NT') : '')) + '</span><span class="exp">' + esc(g.exp || '') + '</span></div>';
    }
    if (pop) h += '<div class="pop" role="dialog" aria-label="' + esc(S('S-EXPLAIN')) + '"><b>' + esc(longName(g.head, head)) + '</b>' + esc(definition(g.head)) + '<br><button type="button" data-close-pop="1">' + esc(S('S-CLOSE')) + '</button></div>';
    if (o.rows === false) return h + '</section>';
    h += '<button type="button" class="rows-btn" data-rows="' + g.id + '" aria-expanded="' + (open ? 'true' : 'false') + '"><span>' + esc(S('S-OPEN-ROWS')) + '</span><span aria-hidden="true">' + (open ? '▴' : '▾') + '</span></button>';
    h += '<ul class="rows">' + g.rows.map((id) => row(data, id, g.key)).join('') + '</ul>';
    if (g.id === 'O3') {
      const bd = cellOf(data, 'KR5').breakdown || '';
      const label = S('S-ADDED');
      const i = bd.indexOf(label);
      if (i >= 0) {
        let line = bd.slice(i);
        const note = (data.rows && data.rows.I14 && data.rows.I14.otherNote) || (data.drills && data.drills.leads && data.drills.leads.otherNote);
        if (note) line += ' · ' + note;
        h += '<p class="small added">' + esc(line) + '</p>';
      }
    }
    return h + '</section>';
  }

  function costs(data) {
    const sp = data.spend || {};
    const total = sp.total || { status: 'nodata', text: S('S-ST-NODATA') };
    const cpl = data.cpl || { text: S('S-ST-NODATA') };
    const fresh = [sp.googleFresh, sp.metaRead].filter(Boolean).map((x) => '<span>' + esc(x) + '</span>').join(' · ');
    return '<section class="costs" aria-labelledby="gx-costs-h"><h3 id="gx-costs-h">' + esc(S('S-COSTS')) + '</h3>'
      + '<div class="c"><span class="k">' + esc(S('S-C1-L')) + '</span><b>' + esc(total.text) + '</b></div><div>' + pill(total.status || (total.state === 'nodata' ? 'nodata' : 'ok')) + '<div class="small">' + esc(S('S-SPEND-T')) + '</div></div>'
      + '<div class="c"><span class="k">' + esc(S('S-C2-L')) + '</span><b>' + esc(cpl.text) + '</b></div>' + (fresh ? '<div class="small">' + fresh + '</div>' : '')
      + '<a class="back" href="#okrs/costs">' + esc(fill('S-OPEN', { tab: 'Leads by Campaign' })) + '</a></section>';
  }

  function summary(data) { return '<p class="summary">' + esc(data.summary || '') + '</p>'; }

  function banners(data, o) {
    let h = '';
    (data.banners || []).forEach((b) => { h += '<div class="banner" role="alert"><span>' + esc(b) + '</span><button type="button" class="btn" data-retry="1">' + esc(S('S-RETRY')) + '</button></div>'; });
    if (data.emptyBanner) h += '<div class="banner" role="status"><span>' + esc(data.emptyBanner) + '</span></div>';
    return h;
  }

  // ───────── drills ─────────
  function dlRows(pairs) { return '<dl>' + pairs.filter((p) => p[1]).map((p) => '<dt>' + esc(p[0]) + '</dt><dd>' + esc(p[1]) + '</dd>').join('') + '</dl>'; }
  function notesFor(data, id, c) {
    const out = [];
    if (c && c.empty) out.push(c.empty);
    if (c && c.note) out.push(c.note);
    if (id === 'I4' || id === 'I5') out.push(S('S-REPLY-NOTE'));
    if (c && c.status === 'nt' && S('S-' + id + '-N') && out.indexOf(S('S-' + id + '-N')) < 0 && id !== 'I17') out.push(S('S-' + id + '-N'));
    return out;
  }
  function updatedLine(data, id) { return (data.updated || '') + ((data.gaRows || []).indexOf(id) >= 0 && data.gaLag ? ' · ' + data.gaLag : ''); }
  function itemDl(data, id, c) {
    const pairs = [[S('S-D-MEANS'), definition(id)]];
    if (c && c.status === 'nt' && S('S-' + id + '-R')) pairs.push([S('S-ST-NT'), S('S-' + id + '-R')]);
    pairs.push([S('S-D-HOW'), S('S-' + id + '-H')], [S('S-D-SRC'), S('S-' + id + '-S')], [S('S-D-UPD'), updatedLine(data, id)], [S('S-D-GOAL'), S('S-' + id + '-G')]);
    if (/^KR/.test(id)) pairs.push([S('S-RULE'), S('S-' + id + '-RULE')]);
    else pairs.push([S('S-D-ON'), S('S-' + id + '-ON')], [S('S-D-RISK'), S('S-' + id + '-RK')], [S('S-WHY'), S('S-' + id + '-W')]);
    notesFor(data, id, c).forEach((n) => pairs.push([S('S-DRILL-NOTE'), n]));
    return dlRows(pairs);
  }
  function drill(data, view, o) {
    const g = (data.goals || []).find((x) => x.key === view.drill);
    const obj = (data.objectives || []).find((x) => x.id === GOAL_OF[view.drill]);
    let h = '<a class="back" href="#okrs">' + esc(S('S-BACK')) + '</a>';
    if (!g || !obj) return h;
    h += '<div class="grid one">' + goalCard(data, g, { rows: false, cover: false, pop: o.pop }) + '</div>';
    obj.krs.forEach((k) => {
      const kc = cellOf(data, k.id);
      h += '<div class="kr" data-id="' + k.id + '"><div class="goal-top"><h3>' + esc(longName(k.id, kc)) + '</h3>' + pill(kc.status) + '</div>' + itemDl(data, k.id, kc)
        + '<p class="open-line">' + openBtn((data.tabs || {})[k.id], k.id) + '</p></div>';
      k.ind.forEach((id) => {
        const c = cellOf(data, id);
        const v = c.status === 'nodata' ? S('S-ST-NODATA') : c.status === 'nt' || c.empty ? '—' : c.text;
        const t = targetShort(id, c);
        h += '<details' + (view.item === id ? ' open' : '') + ' data-id="' + id + '" id="gx-' + id.toLowerCase() + '"><summary>' + dot(c.status) + '<span class="nm">' + esc(longName(id, c)) + '</span><span class="vt"><span class="v">' + esc(v) + '</span>' + (t ? '<span class="t"> ' + esc(t) + '</span>' : '') + '</span></summary>'
          + itemDl(data, id, c) + '<p class="open-line">' + openBtn((data.tabs || {})[id], id) + '</p></details>';
      });
    });
    const d = data.drills || {};
    if (view.drill === 'keep' && d.keep) {
      h += '<h3 class="sec">' + esc(S('S-RATES')) + '</h3>';
      if (Array.isArray(d.keep.rates)) h += '<div class="list">' + d.keep.rates.map((r) => '<div class="lrow"><span>' + esc(r.label) + '</span><b>' + esc(r.text) + '</b></div>').join('') + '</div>';
      else h += '<p class="small">' + esc(d.keep.rates) + '</p>';
      h += '<h3 class="sec">' + esc(S('S-KEPT')) + '</h3><div class="list"><div class="lrow"><span>' + esc(S('S-KEPT')) + '</span><span><b>' + esc(d.keep.kept) + '</b> ' + (d.keep.keptStatus ? pill(d.keep.keptStatus) : '') + '</span></div>'
        + '<div class="lrow"><span>' + esc(S('S-ARPU')) + '</span><b>' + esc(d.keep.arpu) + '</b></div></div>';
    }
    if (view.drill === 'leads' && d.leads) {
      h += '<h3 class="sec">' + esc(S('S-I14-L')) + '</h3>';
      if (d.leads.channels) h += '<div class="list">' + d.leads.channels.map((r) => '<div class="lrow"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>').join('') + '</div>';
      else h += '<p class="small">' + esc(S('S-ST-NODATA')) + '</p>';
      if (d.leads.otherNote) h += '<p class="small">' + esc(d.leads.otherNote) + '</p>';
      h += '<p class="small">' + esc(d.leads.cover) + '</p><h3 class="sec">' + esc(S('S-MORE-SITE')) + '</h3><div class="list">'
        + (d.leads.more || []).map((r) => '<div class="lrow"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>').join('') + '</div>';
    }
    return h;
  }
  function costsDrill(data) {
    const sp = data.spend || {};
    let h = '<a class="back" href="#okrs">' + esc(S('S-BACK')) + '</a><h2 class="drill-h">' + esc(S('S-COSTS')) + '</h2>' + costs(data);
    const total = sp.total || {}; const cpl = data.cpl || {};
    [['C1', total.text, total.status || 'ok'], ['C2', cpl.text, null]].forEach(([id, v, s]) => {
      const extra = id === 'C2' && cpl.state === 'amount' && total.amount != null ? '<p class="small note">' + esc(fill('S-CPL-NOTE', { spend: total.text, n: Math.round(total.amount / cpl.amount) })) + '</p>' : '';
      h += '<details open data-id="' + id + '"><summary>' + (s ? dot(s) : '<span></span>') + '<span class="nm">' + esc(S('S-' + id + '-L')) + '</span><span class="vt"><span class="v">' + esc(v || S('S-ST-NODATA')) + '</span></span></summary>' + extra
        + dlRows([[S('S-D-MEANS'), definition(id)], [S('S-D-HOW'), S('S-' + id + '-H')], [S('S-D-SRC'), S('S-' + id + '-S')], [S('S-D-GOAL'), S('S-' + id + '-G')]]) + '</details>';
    });
    const src = (name, x) => '<div class="kr"><h3>' + esc(S(name)) + '</h3><p class="pill-line">' + (x && x.state !== 'nodata' ? '<b class="amt">' + esc(x.text) + '</b>' : pill('nodata')) + '</p>' + (x && x.note ? '<span class="small">' + esc(x.note) + '</span>' : '') + '</div>';
    h += '<div class="two">' + src('S-META', sp.meta) + src('S-GOOGLE', sp.google) + '</div>';
    return h;
  }

  // ───────── render + events ─────────
  function html(o) {
    const data = o.data;
    if (o.state === 'loading' || (!data && o.state !== 'error')) {
      return header(data, o) + '<p class="summary" role="status" aria-live="polite">' + esc(S('S-LOADING')) + '</p><div class="grid">' + '<div class="skel"></div>'.repeat(3) + '</div>';
    }
    if (o.state === 'error' || !data) {
      return header(data, Object.assign({}, o, { state: 'error' })) + '<div class="banner" role="alert"><span><b>' + esc(S('S-ERR')) + '</b> ' + esc(S('S-ERR-2')) + '</span><button type="button" class="btn" data-retry="1">' + esc(S('S-RETRY')) + '</button></div>';
    }
    const view = o.view || { drill: null };
    if (view.drill === 'costs') return costsDrill(data);
    if (view.drill) return drill(data, view, o);
    return header(data, o) + banners(data, o) + summary(data) + '<div class="grid">' + (data.goals || []).map((g) => goalCard(data, g, o)).join('') + '</div>' + costs(data);
  }

  function render(mount, opts) {
    if (!mount) return;
    STR = (root && root.PurebaricGoalsStrings) || STR;
    const o = Object.assign({ openRows: new Set(), pop: null }, opts || {});
    mount.__gx = o;
    mount.classList.add('gx');
    mount.innerHTML = html(o);
    if (!mount.__gxBound) { mount.addEventListener('click', (e) => onClick(mount, e)); mount.addEventListener('keydown', (e) => onKey(mount, e)); mount.__gxBound = true; }
    if (o.view && o.view.item) {
      const el = mount.querySelector('#gx-' + o.view.item.toLowerCase());
      if (el && el.scrollIntoView && o.scroll !== false) try { el.scrollIntoView({ block: 'start' }); } catch (_) { /* old browsers */ }
      const sm = el && el.querySelector('summary'); // T19a: the opened item takes focus
      if (sm && o.scroll !== false) try { sm.focus({ preventScroll: true }); } catch (_) { sm.focus(); }
    }
  }
  function rerender(mount, patch) { render(mount, Object.assign({}, mount.__gx, patch, { scroll: false })); }
  function onClick(mount, e) {
    const o = mount.__gx || {};
    const t = e.target.closest ? e.target.closest('button, a') : null;
    if (!t || !mount.contains(t)) return;
    if (t.dataset.period) { e.preventDefault(); if (o.onPeriod) o.onPeriod(t.dataset.period); return; }
    if (t.dataset.retry) { e.preventDefault(); if (o.onRetry) o.onRetry(); return; }
    if (t.dataset.info) { e.preventDefault(); rerender(mount, { pop: o.pop === t.dataset.info ? null : t.dataset.info }); const b = mount.querySelector('[data-info="' + t.dataset.info + '"]'); if (b) b.focus(); return; }
    if (t.dataset.closePop) { e.preventDefault(); const id = o.pop; rerender(mount, { pop: null }); const b = mount.querySelector('[data-info="' + id + '"]'); if (b) b.focus(); return; }
    if (t.dataset.rows) { e.preventDefault(); const s = (o.openRows instanceof Set) ? o.openRows : new Set(o.openRows || []); if (s.has(t.dataset.rows)) s.delete(t.dataset.rows); else s.add(t.dataset.rows); rerender(mount, { openRows: s }); const b = mount.querySelector('[data-rows="' + t.dataset.rows + '"]'); if (b) b.focus(); return; }
    if (t.dataset.open) { e.preventDefault(); if (o.onOpen) o.onOpen(t.dataset.open, t.dataset.for || null); return; }
    const href = t.getAttribute && t.getAttribute('href');
    if (href && href.indexOf('#okrs') === 0) {
      e.preventDefault();
      const view = parseHash(href);
      const prev = o.view || {};
      if (!prev.drill && view.drill) saveOverviewScroll();
      if (o.onNav) o.onNav(view, href);
      else {
        rerender(mount, { view, pop: null });
        if (prev.drill && !view.drill) restoreOverviewScroll();
      }
    }
  }
  function onKey(mount, e) { if (e.key === 'Escape' && mount.__gx && mount.__gx.pop) { const id = mount.__gx.pop; rerender(mount, { pop: null }); const b = mount.querySelector('[data-info="' + id + '"]'); if (b) b.focus(); } }

  let overviewScrollY = 0;
  function saveOverviewScroll(win) {
    const w = win || (typeof window !== 'undefined' ? window : null);
    if (w) overviewScrollY = w.scrollY || 0;
  }
  function restoreOverviewScroll(win) {
    const w = win || (typeof window !== 'undefined' ? window : null);
    if (w && typeof w.scrollTo === 'function') w.scrollTo(0, overviewScrollY || 0);
  }

  return { render, html, parseHash, hashFor, weekLabel, KEY_OF, GOAL_OF, saveOverviewScroll, restoreOverviewScroll };
});
