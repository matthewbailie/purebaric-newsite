// Client renderer for the admin OKRs tree. Read-only; aggregates only; no forms, no storage.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PurebaricOkrTree = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function parseHash(hash) {
    const h = String(hash || "").replace(/^#/, "");
    const m = /^okrs\/(paying|mrr|leads|health)$/.exec(h);
    return m ? m[1] : (h === "okrs" || h === "metrics" || !h ? null : null);
  }
  function drillHash(id) { return id ? "#okrs/" + id : "#okrs"; }

  function statusHtml(st) {
    if (!st) return "";
    return `<p class="status ${esc(st.className)}"><span class="status-icon" aria-hidden="true">${esc(st.icon)}</span>${esc(st.word)}</p>`;
  }
  function tipHtml(id, meaning) {
    if (!meaning) return "";
    return `<div id="tip-${esc(id)}" class="info-tip" role="tooltip">${esc(meaning)}</div>`;
  }
  function infoBtn(id, title) {
    return `<button type="button" class="info-btn" aria-label="What this means: ${esc(title)}" aria-expanded="false" aria-controls="tip-${esc(id)}" aria-describedby="tip-${esc(id)}"><span aria-hidden="true">i</span></button>`;
  }
  function openLinks(list) {
    if (!list || !list.length) return "";
    return `<p class="more-links">${list.map((o) =>
      `<a class="more-link" href="#${esc(o.tab)}" data-okr-open="${esc(o.tab)}">${esc(o.label)}</a>`
    ).join(" ")}</p>`;
  }
  function valueBlock(n, { compact } = {}) {
    if (n.valueMissing) {
      return `<div class="value-row"><p class="value metric-missing">${esc(n.missingLabel || "No data yet")}</p>${statusHtml(n.status)}</div>`;
    }
    const sm = compact && n.value && String(n.value).length > 10 ? " value-sm" : "";
    const val = n.value != null && n.value !== "" ? `<p class="value${sm}">${esc(n.value)}</p>` : "";
    return `<div class="value-row">${val}${statusHtml(n.status)}</div>`;
  }
  function nodeHtml(n, opts = {}) {
    const compact = !!opts.compact;
    const roleClass = n.role === "guard" ? "node-guard" : n.role === "kr" ? "node-kr" : n.role === "event" ? "event" : "node-kpi";
    const drill = n.drill || opts.drill || "";
    const stretch = drill && opts.clickable !== false
      ? `<a class="node-stretch" href="${esc(drillHash(drill))}${n.id ? "#" + esc(n.id) : ""}" data-okr-drill="${esc(drill)}" data-okr-anchor="${esc(n.id || "")}" aria-labelledby="${esc(n.id)}-title"><span class="visually-hidden">Open ${esc(n.title)}</span></a>`
      : "";
    const term = n.termAlt ? `<p class="term-alt">${esc(n.termAlt)}</p>` : "";
    const eyebrow = n.eyebrow ? `<p class="eyebrow">${esc(n.eyebrow)}</p>` : "";
    const more = n.more ? `<span class="more-link">${esc(String(n.more).replace(/›$/, "").trim())} <span aria-hidden="true">›</span></span>` : "";
    const target = n.target ? `<p class="target">${esc(n.target)}</p>` : "";
    const note = n.note ? `<p class="node-note">${esc(n.note)}</p>` : "";
    const feeds = n.feeds ? `<p class="feeds">${esc(n.feeds)}</p>` : "";
    const ev = n.eventName ? `<p class="event-name">${esc(n.eventName)}</p>` : "";
    const src = n.source ? `<p class="source-cite">${esc(n.source)}</p>` : "";
    const cls = n.role === "event" ? "event" : `node ${roleClass}${compact ? " compact" : ""}`;
    const tag = n.role === "event" ? "li" : "article";
    return `<${tag} class="${cls}" id="${esc(n.id)}">
      ${stretch}
      ${eyebrow}
      <div class="title-row">
        <div class="title-text">
          <h3 id="${esc(n.id)}-title">${esc(n.title)}</h3>
          ${term}
        </div>
        ${n.meaning ? infoBtn(n.id, n.title) : ""}
      </div>
      ${valueBlock(n, { compact })}
      ${target}${note}${feeds}${ev}${src}${more}
      ${n.meaning ? tipHtml(n.id, n.meaning) : ""}
      ${opts.includeOpen ? openLinks(n.openIn) : ""}
    </${tag}>`;
  }

  function periodBar(tree, current) {
    const name = (current || (tree && tree.period && tree.period.name) || "week");
    const keys = ["day", "week", "month", "quarter", "year"];
    const labels = { day: "Day", week: "Week", month: "Month", quarter: "Quarter", year: "Year" };
    const btns = keys.map((k) =>
      `<button type="button" data-p="${k}" class="${k === name ? "on" : ""}"${k === name ? ' aria-current="true"' : ""}>${labels[k]}</button>`
    ).join("");
    const range = tree && tree.rangeLine ? `<p class="range-line" data-mx-updated>${esc(tree.rangeLine)}</p>` : `<p class="range-line" data-mx-updated hidden></p>`;
    return `<div class="seg seg-period" id="mxPeriod" role="group" aria-label="Time period">${btns}</div>${range}`;
  }

  function bannersHtml(tree) {
    if (!tree || !tree.banners || !tree.banners.length) return "";
    return tree.banners.map((b) => `<p class="source-note" role="status" data-banner="${esc(b.id)}">${esc(b.text)}</p>`).join("");
  }

  function overviewHtml(tree) {
    const ov = tree.overview;
    const branches = ov.branches.map((br) => {
      const extra = br.extra
        ? `<p class="include-note"><a class="drill-link" href="${esc(drillHash(br.extra.drill))}" data-okr-drill="${esc(br.extra.drill)}" data-okr-anchor="${esc(br.extra.anchor || "")}">${esc(br.extra.text)} <span aria-hidden="true">›</span></a></p>`
        : "";
      return `<div class="branch" aria-labelledby="${esc(br.goal.id)}">
        ${nodeHtml(br.goal, { compact: true, clickable: true })}
        <div class="kid-group">${br.kids.map((k) => nodeHtml(k, { compact: true, clickable: true })).join("")}${extra}</div>
      </div>`;
    }).join("");
    const cards = ov.strip.cards.map((c) => {
      return `<article class="strip-card" id="${esc(c.id)}">
        <a class="node-stretch" href="${esc(drillHash(c.drill))}" data-okr-drill="${esc(c.drill)}" aria-labelledby="${esc(c.id)}-title"><span class="visually-hidden">Open ${esc(c.title)}</span></a>
        <div class="title-row">
          <div class="title-text">
            <h3 id="${esc(c.id)}-title">${esc(c.title)}</h3>
            ${c.termAlt ? `<p class="term-alt">${esc(c.termAlt)}</p>` : ""}
          </div>
          ${c.meaning ? infoBtn(c.id, c.title) : ""}
        </div>
        ${valueBlock(c)}
        ${c.note ? `<p class="node-note">${esc(c.note)}</p>` : ""}
        ${c.more ? `<span class="more-link">${esc(String(c.more).replace(/›$/, "").trim())} <span aria-hidden="true">›</span></span>` : ""}
        ${c.meaning ? tipHtml(c.id, c.meaning) : ""}
      </article>`;
    }).join("");
    const notes = (ov.footnotes || []).map((f) => `<p>${esc(f)}</p>`).join("");
    return `${bannersHtml(tree)}
      <section class="tree" id="okrTreeBoard" aria-labelledby="tree-heading">
        <h2 id="tree-heading" class="visually-hidden">${esc(ov.heading)}</h2>
        <div class="tree-board overview">${branches}</div>
        <aside class="strip">
          <h2 class="visually-hidden">${esc(ov.strip.heading)}</h2>
          <div class="strip-grid">${cards}</div>
        </aside>
        <div class="footnotes">${notes}</div>
      </section>`;
  }

  function drillHtml(tree, id) {
    const d = tree.drills[id];
    if (!d) return overviewHtml(tree);
    const crumb = `<nav class="crumb" aria-label="Breadcrumb">
      <a href="#okrs" data-okr-drill="" class="back-to-okrs">OKRs</a>
      <span class="crumb-sep" aria-hidden="true">›</span>
      <span aria-current="page">${esc(d.crumb || d.title)}</span>
    </nav>`;
    let body;
    if (id === "health") {
      body = d.sections.map((s) => `<article class="node">
        <div class="title-row"><div class="title-text"><h3>${esc(s.title)}</h3>${s.termAlt ? `<p class="term-alt">${esc(s.termAlt)}</p>` : ""}</div>
        ${s.meaning ? infoBtn("health-" + s.title, s.title) : ""}</div>
        ${s.meaning ? tipHtml("health-" + s.title, s.meaning) : ""}
        ${(s.paragraphs || []).map((p) => `<p class="node-note">${esc(p)}</p>`).join("")}
        ${openLinks(s.openIn)}
      </article>`).join("");
      body = `<div class="tree-board cols-1"><div class="branch">${body}</div></div>`;
    } else {
      const sources = (d.sources || []).map((s) => `<p class="source-cite">${esc(s)}</p>`).join("");
      const card = d.card ? nodeHtml({ ...d.card, drill: null, more: null }, { compact: false, clickable: false, includeOpen: false }) + sources : "";
      const sections = (d.sections || []).map((s) => {
        const nodes = s.nodes || [];
        const events = nodes.filter((n) => n.role === "event");
        const rest = nodes.filter((n) => n.role !== "event");
        let html = s.label ? `<p class="level-label">${esc(s.label)}</p>` : "";
        if (rest.length) html += `<div class="kid-group">${rest.map((n) => nodeHtml({ ...n, drill: null, more: null }, { clickable: false })).join("")}</div>`;
        if (events.length) html += `<ul class="event-list"${s.aria ? ` aria-label="${esc(s.aria)}"` : ""}>${events.map((n) => nodeHtml(n, { clickable: false })).join("")}</ul>`;
        return html;
      }).join("");
      body = `<section class="tree" aria-labelledby="drill-tree">
        <h3 id="drill-tree" class="visually-hidden">Numbers behind ${esc(d.title)}</h3>
        <div class="tree-board cols-1"><div class="branch">${card}${sections}</div></div>
      </section>`;
    }
    const notes = (d.footnotes || []).map((f) => `<p>${esc(f)}</p>`).join("");
    return `${crumb}
      <div class="drill-header"><h2>${esc(d.title)}</h2></div>
      ${body}
      ${openLinks(d.openIn)}
      ${notes ? `<div class="footnotes">${notes}</div>` : ""}`;
  }

  function loadingHtml() {
    return `<div class="loading-status" role="status" aria-live="polite">
      <div class="spinner" aria-hidden="true"></div>
      <p>Loading these numbers…</p>
    </div>
    <div class="skeleton-tree" aria-hidden="true">
      <div class="skeleton-col"><div class="skeleton lg"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
      <div class="skeleton-col"><div class="skeleton lg"></div><div class="skeleton"></div></div>
      <div class="skeleton-col"><div class="skeleton lg"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
    </div>`;
  }
  function emptyHtml() {
    return `<div class="state-panel"><p>No numbers for this period yet.</p><p>Try another period.</p></div>`;
  }
  function errorHtml() {
    return `<div class="state-panel" role="alert"><h2>These numbers couldn't load.</h2><button class="btn" type="button" data-okr-retry>Try again</button></div>`;
  }

  function render(root, opts) {
    if (!root) return;
    const options = opts || {};
    const state = options.state || (options.tree && options.tree.state) || "ok";
    const drill = options.drill != null ? options.drill : parseHash(options.hash);
    const tree = options.tree;
    const period = options.period || (tree && tree.period && tree.period.name) || "week";
    let body = "";
    if (state === "loading") body = periodBar(tree, period) + loadingHtml();
    else if (state === "error") body = periodBar(tree, period) + errorHtml();
    else if (!tree || state === "empty") body = periodBar(tree, period) + emptyHtml();
    else if (drill) body = periodBar(tree, period) + bannersHtml(tree) + drillHtml(tree, drill);
    else body = periodBar(tree, period) + overviewHtml(tree);

    const skip = `<a class="skip-link" href="#okrTree">Skip to the numbers</a>`;
    root.innerHTML = skip + `<div id="okrTree">${body}</div>`;
    root.dataset.okrDrill = drill || "";
    bind(root, options);
  }

  function bind(root, options) {
    const opts = options || {};
    root.querySelectorAll(".seg-period button[data-p]").forEach((btn) => {
      btn.addEventListener("click", () => { if (typeof opts.onPeriod === "function") opts.onPeriod(btn.getAttribute("data-p")); });
    });
    root.querySelectorAll("[data-okr-retry]").forEach((btn) => {
      btn.addEventListener("click", () => { if (typeof opts.onRetry === "function") opts.onRetry(); });
    });
    root.querySelectorAll("[data-okr-drill]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        const id = el.getAttribute("data-okr-drill") || "";
        if (typeof opts.onDrill === "function") opts.onDrill(id || null, el.getAttribute("data-okr-anchor") || "");
      });
    });
    root.querySelectorAll("[data-okr-open]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        if (typeof opts.onOpen === "function") opts.onOpen(el.getAttribute("data-okr-open"));
      });
    });
    function closeTips(except) {
      root.querySelectorAll(".info-btn").forEach((b) => { if (b !== except) b.setAttribute("aria-expanded", "false"); });
      root.querySelectorAll(".tip-open").forEach((n) => { if (!except || !n.contains(except)) n.classList.remove("tip-open"); });
    }
    root.querySelectorAll(".info-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const open = btn.getAttribute("aria-expanded") === "true";
        closeTips(open ? null : btn);
        btn.setAttribute("aria-expanded", open ? "false" : "true");
        const tip = root.querySelector("#" + btn.getAttribute("aria-controls"));
        const node = btn.closest(".node, .strip-card, .event, article");
        if (tip && node) {
          if (open) node.classList.remove("tip-open");
          else node.classList.add("tip-open");
        }
      });
    });
    if (!root._okrTipDoc) {
      root._okrTipDoc = true;
      document.addEventListener("click", (e) => { if (!root.contains(e.target)) closeTips(); });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeTips(); });
    }
  }

  return { render, bind, parseHash, drillHash, esc };
});
