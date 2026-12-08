// Leads management acceptance tests (product/leads-management spec v4, §10). Every test ID from the
// spec's table is one test below, named "<ID>: …". Server rules run the real handlers against an
// in-memory store (test/helpers/leads-mem.js); screen checks run the real admin.html in headless
// Chrome against a local fixture with fake people (test/helpers/leads-fixture.js). No test writes
// to Netlify Blobs, a preview or production. Browser checks skip (with a reason) if Chrome is absent.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const L = require("../netlify/functions/_lib/leads");
const LX = require("../admin-leads");
const { memStorage, loadLeadHandlers, call } = require("./helpers/leads-mem");
const { findChrome, launch } = require("./helpers/cdp");
const { startFixture, dayOff, atOff, PRICING } = require("./helpers/leads-fixture");

const ROOT = path.join(__dirname, "..");
const ADMIN_HTML = fs.readFileSync(path.join(ROOT, "admin.html"), "utf8");
const BASE = "/api/admin/contacts";
const today = () => L.mtDay(Date.now());

// ───────── shared helpers ─────────
function setup(seed = {}) {
  const mem = memStorage(seed);
  const h = loadLeadHandlers(mem);
  const c = (method, p = BASE, body, q) => call(h.contacts.handler, method, p, body, q);
  const r = (method, p = "/api/admin/rentals", body, q) => call(h.rentals.handler, method, p, body, q);
  return { mem, h, c, r };
}
const manual = (over = {}) => ({ name: "Test Person", type: "home", channel: "call", paid: "unknown", email: "", phone: "", link: "", serviceable: "not_set", firstContactOn: today(), ...over });
const addLead = (ctx, over, confirm) => ctx.c("POST", BASE, { ...manual(over), ...(confirm ? { confirm: true } : {}) });
const raw = (over = {}) => ({ id: over.id || `lead-${Math.random().toString(36).slice(2, 8)}`, origin: "manual", manual: true, name: "Fake Person", type: "home", channel: "call", paid: "unknown", email: "", phone: "", link: "", serviceable: "not_set", firstContactAt: atOff(-1), createdAt: atOff(-1), status: "active", followUpOn: dayOff(3), notes: [], touches: [], ...over });

// ───────── browser harness ─────────
const CHROME = findChrome();
const SKIP = CHROME ? false : "Chrome not installed (set CHROME_PATH); layout and screen checks need a real browser";
let browser = null;
let fx = null;
let browserDown = null; // Chrome is installed but won't start (e.g. a locked-down CI image): screen checks are skipped, loudly.
before(async () => {
  if (SKIP) return;
  fx = await startFixture("full");
  try { browser = await launch(); } catch (err) {
    browserDown = err.message;
    process.emitWarning(`Leads screen checks skipped: Chrome did not start (${err.message})`);
  }
});
after(async () => {
  if (browser) await browser.close();
  if (fx) await fx.close();
});
const PAGE_HELPERS = `
  window.$ = (s) => document.querySelector(s);
  window.$$ = (s) => [...document.querySelectorAll(s)];
  window.txt = (s) => (document.querySelector(s) || {}).innerText || '';
  window.leadBtn = (id, act) => document.querySelector('tr[data-lead-id="' + id + '"] [data-lead-act="' + act + '"]') && document.querySelector('tr[data-lead-id="' + id + '"] [data-lead-act="' + act + '"]').offsetParent
    ? document.querySelector('tr[data-lead-id="' + id + '"] [data-lead-act="' + act + '"]')
    : document.querySelector('.lead-card[data-lead-id="' + id + '"] [data-lead-act="' + act + '"]');
`;
// Open admin.html on the fixture at a width; resolves when the Leads list has loaded (or failed).
async function openAdmin(width, { kind = "full", mode = {}, tab = "contacts", height = 900 } = {}) {
  fx.reset(kind);
  Object.assign(fx.mode, mode);
  const pg = await browser.newPage({ width, height, onRequest: fx.onRequest, initScript: fx.initScript });
  await pg.goto(fx.url);
  await pg.eval(PAGE_HELPERS);
  await pg.waitFor("typeof _leadsUi === 'object' && _leadsUi.status !== 'loading' && document.getElementById('statLeadsDue')", 8000);
  if (tab) {
    await pg.eval(`document.querySelector('.tab-btn[data-tab="${tab}"]').click();`);
    await pg.waitFor("_leadsUi.status !== 'loading'", 8000);
  }
  return pg;
}
async function withPage(width, opts, fn) {
  if (browserDown) return undefined;
  const pg = await openAdmin(width, opts);
  try { return await fn(pg); } finally { await pg.close(); }
}
const drawerText = (pg) => pg.eval("return txt('#leadDrawer');");
async function openDetail(pg, id) {
  await pg.eval(`openLead(${JSON.stringify(id)});`);
  await pg.waitFor(`_leadSheet && _leadSheet.status !== 'loading' && $('#leadDrawer h2, #leadDrawer .load-error')`);
}
const clickAct = (pg, act, scope = "#leadDrawer") => pg.eval(`document.querySelector('${scope} [data-lead-act="${act}"]').click();`);
const submit = (pg, formId) => pg.eval(`document.getElementById('${formId}').requestSubmit();`);
async function fillAdd(pg, v) {
  if (v.type) await pg.eval(`document.querySelector('#leadForm [name="type"][value="${v.type}"]').click();`);
  await pg.waitFor("$('#leadForm')");
  await pg.eval(`
    const f = document.getElementById('leadForm');
    const v = ${JSON.stringify(v)};
    for (const k of ['name', 'channel', 'email', 'phone', 'link', 'businessName', 'firstContactOn', 'followUpOn', 'note']) {
      if (k in v) { const el = f.querySelector('[name="' + k + '"]'); if (el) el.value = v[k]; }
    }
  `);
}
async function openAddForm(pg) {
  await clickAct(pg, "add", "#contactsList");
  await pg.waitFor("$('#leadForm')");
}

// ═════════ R1 Add a lead ═════════
test("T1a: Marketplace lead with a name and listing link only is saved (201) and is first in Active", async () => {
  const ctx = setup({ contacts: [raw({ id: "older", name: "Older Lead", phone: "801-555-0101", followUpOn: dayOff(4), firstContactAt: atOff(-3) })] });
  const res = await addLead(ctx, { name: "Jess M.", channel: "marketplace", link: "https://www.facebook.com/marketplace/item/000000000000009" });
  assert.equal(res.status, 201);
  assert.equal(res.body.saved, true);
  const list = await ctx.c("GET", BASE, undefined, { view: "active" });
  assert.equal(list.body.leads[0].name, "Jess M.");
  assert.equal(list.body.counts.active, 2);
});

test("T1b: Email channel with no email, phone or link returns 400 and the identifier group shows its error; entries stay", { skip: SKIP }, async () => {
  const ctx = setup();
  const res = await addLead(ctx, { channel: "email", name: "No Way To Reach" });
  assert.equal(res.status, 400);
  assert.equal(res.body.fields.identifier, "identifier");
  assert.equal(ctx.mem.db.contacts.size, 0);
  await withPage(1280, {}, async (pg) => {
    await openAddForm(pg);
    await fillAdd(pg, { type: "home", name: "No Way To Reach", channel: "email" });
    await submit(pg, "leadForm");
    await pg.waitFor("$('#leadIdentGroup.has-error')");
    const t = await drawerText(pg);
    assert.match(t, /Enter an email, phone or link\. Or pick Marketplace, Messenger or Call to save a name only\./);
    assert.match(t, /Fix 1 field/);
    assert.equal(await pg.eval("return $('#leadName').value;"), "No Way To Reach");
    assert.ok(!fx.requests.includes(`POST ${BASE}`), "nothing sent");
  });
});

test("T1c: a first-contact date after today (America/Denver) returns 400 and the date field shows its error", { skip: SKIP }, async () => {
  const ctx = setup();
  const res = await addLead(ctx, { phone: "801-555-0120", firstContactOn: dayOff(1) });
  assert.equal(res.status, 400);
  assert.equal(res.body.fields.firstContactOn, "future");
  await withPage(1280, {}, async (pg) => {
    await openAddForm(pg);
    await fillAdd(pg, { type: "home", name: "Future Date", channel: "call", phone: "801-555-0120", firstContactOn: dayOff(1) });
    await submit(pg, "leadForm");
    await pg.waitFor("$('#leadDate') && $('#leadDate').closest('.field').classList.contains('has-error')");
    assert.match(await drawerText(pg), /The first contact date can't be in the future\./);
  });
});

test("T1d: a failed save shows 'Couldn't save. Your entries are still here. Try again.' and clears nothing", { skip: SKIP }, async () => {
  await withPage(1280, { mode: { failWrites: true } }, async (pg) => {
    await openAddForm(pg);
    await fillAdd(pg, { type: "home", name: "Kept Entries", channel: "call", phone: "801-555-0121", note: "Keep me" });
    await submit(pg, "leadForm");
    await pg.waitFor("txt('#leadDrawer').includes(\"Couldn't save.\")");
    assert.match(await drawerText(pg), /Couldn't save\. Your entries are still here\. Try again\./);
    assert.deepEqual(await pg.eval("return [$('#leadName').value, $('#leadPhone').value, $('#leadNote').value];"), ["Kept Entries", "801-555-0121", "Keep me"]);
  });
});

// ═════════ R2 Duplicates ═════════
test("T2a: adding a phone that an existing lead has returns 409 {match:'phone', leadId}; the form says so with View", { skip: SKIP }, async () => {
  const ctx = setup({ contacts: [raw({ id: "lead-riley", name: "Riley Brooks", phone: "801-555-0192" })] });
  const res = await addLead(ctx, { name: "Riley B.", phone: "(801) 555-0192" });
  assert.equal(res.status, 409);
  assert.equal(res.body.match, "phone");
  assert.equal(res.body.leadId, "lead-riley");
  assert.equal(ctx.mem.db.contacts.size, 1);
  await withPage(1280, {}, async (pg) => {
    await openAddForm(pg);
    await fillAdd(pg, { type: "home", name: "Riley B.", channel: "text", phone: "801-555-0192" });
    await submit(pg, "leadForm");
    await pg.waitFor("txt('#leadDrawer').includes('already exists')");
    assert.match(await drawerText(pg), /A lead with this phone already exists\./);
    assert.equal(await pg.eval("const b = $('#leadDrawer .notice [data-lead-act=\"open\"]'); return b.dataset.id + '|' + b.textContent;"), "lead-riley|View");
  });
});

test("T2b: an email that matches a customer is a warning {recordType:'customer', pastCustomer:true}, not a 409; Add anyway and Open customer show", { skip: SKIP }, async () => {
  const ctx = setup({ customers: [{ key: "c1", name: "Morgan Lee", email: "morgan.lee@example.com" }] });
  const res = await addLead(ctx, { name: "Morgan Lee", channel: "email", email: "Morgan.Lee@example.com" });
  assert.equal(res.status, 200);
  assert.equal(res.body.saved, false);
  assert.equal(res.body.recordType, "customer");
  assert.equal(res.body.pastCustomer, true);
  assert.equal(ctx.mem.db.contacts.size, 0);
  const ok = await addLead(ctx, { name: "Morgan Lee", channel: "email", email: "Morgan.Lee@example.com" }, true);
  assert.equal(ok.status, 201);
  assert.equal(ok.body.lead.pastCustomer, true);
  await withPage(1280, {}, async (pg) => {
    fx.mem.db.contacts.delete("lead-morgan");
    await openAddForm(pg);
    await fillAdd(pg, { type: "home", name: "Morgan Lee", channel: "email", email: "morgan.lee@example.com" });
    await submit(pg, "leadForm");
    await pg.waitFor("txt('#leadDrawer').includes('Past customer. Add anyway?')");
    assert.deepEqual(await pg.eval("return $$('#leadDrawer .notice button').map(b => b.textContent);"), ["Add anyway", "Open customer"]);
  });
});

test("T2c: the same name on the same name-only channel warns with Add anyway and View, and saves only after Add anyway", { skip: SKIP }, async () => {
  const ctx = setup({ contacts: [raw({ id: "lead-jess", name: "Jess M.", channel: "marketplace" })] });
  const first = await addLead(ctx, { name: "jess m.", channel: "marketplace" });
  assert.equal(first.status, 200);
  assert.equal(first.body.saved, false);
  assert.equal(first.body.warning, "name_channel");
  assert.equal(ctx.mem.db.contacts.size, 1, "nothing saved before Add anyway");
  await withPage(1280, {}, async (pg) => {
    fx.mem.db.contacts.get("lead-jess").link = ""; // Jess with no identifier, as in the spec
    await openAddForm(pg);
    await fillAdd(pg, { type: "home", name: "Jess M.", channel: "marketplace" });
    await submit(pg, "leadForm");
    await pg.waitFor("txt('#leadDrawer').includes('name and channel already exists')");
    assert.match(await drawerText(pg), /A lead with this name and channel already exists\./);
    assert.deepEqual(await pg.eval("return $$('#leadDrawer .notice button').map(b => b.textContent);"), ["Add anyway", "View"]);
    const before = fx.mem.db.contacts.size;
    await clickAct(pg, "add-anyway");
    await pg.waitFor("txt('#leadToast').includes('Lead added')");
    assert.equal(fx.mem.db.contacts.size, before + 1);
  });
});

test("T2d: editing a name-only lead to a phone another lead has returns 409 with View; the lead is unchanged", { skip: SKIP }, async () => {
  const ctx = setup({ contacts: [raw({ id: "a", name: "Jess M.", channel: "marketplace" }), raw({ id: "b", name: "Riley Brooks", phone: "801-555-0192" })] });
  const res = await ctx.c("PATCH", `${BASE}/a`, { phone: "801-555-0192" });
  assert.equal(res.status, 409);
  assert.equal(res.body.leadId, "b");
  assert.equal(ctx.mem.db.contacts.get("a").phone, "");
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-jess");
    await clickAct(pg, "edit");
    await pg.waitFor("$('#leadForm')");
    await pg.eval("$('#leadPhone').value = '801-555-0192';");
    await submit(pg, "leadForm");
    await pg.waitFor("txt('#leadDrawer').includes('already exists')");
    assert.match(await drawerText(pg), /A lead with this phone already exists\./);
    assert.ok(await pg.eval("return !!$('#leadDrawer .notice [data-lead-act=\"open\"][data-id=\"lead-riley\"]');"));
    assert.equal(fx.mem.db.contacts.get("lead-jess").phone, "");
  });
});

// ═════════ R3 New form messages ═════════
test("T3a: a form message from an archived lead's email appends, sets Active and logs 'Unarchived: new message'", async () => {
  const ctx = setup({ contacts: [{ id: "casey", name: "Casey Fields", email: "casey.fields@example.com", message: "First", createdAt: atOff(-20), status: "archived", archiveReason: "went_quiet" }] });
  const res = await call(ctx.h.submit.handler, "POST", "/api/contact-submit", { name: "Casey Fields", email: "CASEY.fields@example.com", message: "Back again", topic: "General" });
  assert.equal(res.status, 200);
  assert.equal(ctx.mem.db.contacts.size, 1);
  const lead = L.normalizeLead(ctx.mem.db.contacts.get("casey"));
  assert.equal(lead.status, "active");
  assert.deepEqual(lead.messages.map((m) => m.text), ["First", "Back again"]);
  assert.ok(ctx.mem.db.history.some((h) => h.leadId === "casey" && h.text === "Unarchived: new message"));
});

test("T3b: a second form message on an active lead shows 'New message <date>' and creates no second row", async () => {
  const ctx = setup({ contacts: [{ id: "morgan", name: "Morgan Lee", email: "morgan.lee@example.com", message: "Hello", createdAt: "2026-11-20T17:00:00.000Z" }] });
  const realNow = Date.now;
  Date.now = () => Date.parse("2026-11-26T17:00:00.000Z");
  try {
    await call(ctx.h.submit.handler, "POST", "/api/contact-submit", { name: "Morgan Lee", email: "morgan.lee@example.com", message: "Second", topic: "Home rental" });
  } finally { Date.now = realNow; }
  assert.equal(ctx.mem.db.contacts.size, 1);
  const lead = L.normalizeLead(ctx.mem.db.contacts.get("morgan"));
  assert.match(LX.renderCard(lead, "2026-11-28"), /New message Nov 26, 2026/);
});

// ═════════ R4 List ═════════
test("T4a: due and overdue leads come first (oldest overdue, then today) and Active reads 6", { skip: SKIP }, async () => {
  const leads = () => [
    raw({ id: "f1", name: "Future One", followUpOn: dayOff(3), firstContactAt: atOff(-1) }),
    raw({ id: "od2", name: "Overdue Two", followUpOn: dayOff(-2), firstContactAt: atOff(-5) }),
    raw({ id: "t1", name: "Today One", followUpOn: today(), firstContactAt: atOff(-1) }),
    raw({ id: "od5", name: "Overdue Five", followUpOn: dayOff(-5), firstContactAt: atOff(-6) }),
    raw({ id: "f2", name: "Future Two", followUpOn: dayOff(9), firstContactAt: atOff(-2) }),
    raw({ id: "n1", name: "No Date", followUpOn: null, firstContactAt: atOff(-3) }),
  ];
  const ctx = setup({ contacts: leads() });
  const res = await ctx.c("GET", BASE, undefined, { view: "active" });
  assert.deepEqual(res.body.leads.slice(0, 3).map((l) => l.id), ["od5", "od2", "t1"]);
  assert.equal(res.body.counts.active, 6);
  assert.equal(res.body.due, 3);
  await withPage(1280, {}, async (pg) => {
    fx.mem.db.contacts.clear();
    leads().forEach((l) => fx.mem.db.contacts.set(l.id, l));
    await pg.eval("await loadContacts();");
    assert.deepEqual(await pg.eval("return $$('#contactsList tbody tr').slice(0,3).map(r => r.dataset.leadId);"), ["od5", "od2", "t1"]);
    assert.equal(await pg.eval("return txt('[data-lead-view=\"active\"] .seg-n');"), "6");
  });
});

test("T4b: searching 'wellness' finds only the lead with business 'Fake Wellness Studio'", async () => {
  const ctx = setup({ contacts: [raw({ id: "pat", name: "Pat Rivera", type: "business", businessName: "Fake Wellness Studio" }), raw({ id: "riley", name: "Riley Brooks", phone: "801-555-0192" }), raw({ id: "kim", name: "Kim Tran", email: "kim.tran@example.com" })] });
  const res = await ctx.c("GET", BASE, undefined, { view: "active", q: "wellness" });
  assert.deepEqual(res.body.leads.map((l) => l.id), ["pat"]);
  const html = LX.renderLeadsPanel({ status: "ready", view: "active", q: "wellness", leads: (await ctx.c("GET", BASE)).body.leads, today: today() });
  assert.deepEqual([...new Set([...html.matchAll(/data-lead-id="([^"]+)"/g)].map((m) => m[1]))], ["pat"]);
});

test("T4c: at midnight America/Denver 'Follow up today' becomes 'Follow up overdue · <date>'", () => {
  const lead = L.normalizeLead(raw({ followUpOn: "2026-11-28" }));
  const lastMinute = LX.mtDay(Date.parse("2026-11-29T06:59:00.000Z")); // 11:59 PM MT Nov 28
  const midnight = LX.mtDay(Date.parse("2026-11-29T07:00:00.000Z")); // 12:00 AM MT Nov 29
  assert.equal(lastMinute, "2026-11-28");
  assert.equal(midnight, "2026-11-29");
  assert.equal(LX.followUpLabel(lead, lastMinute).text, "Follow up today");
  assert.equal(LX.followUpLabel(lead, midnight).text, "Follow up overdue · Nov 28, 2026");
});

test("T4d: when the list request fails, 'Couldn't load leads. Try again.' shows with Try again and no count reads 0", { skip: SKIP }, async () => {
  await withPage(1280, { mode: { failLeads: true } }, async (pg) => {
    assert.match(await pg.eval("return txt('#contactsList');"), /Couldn't load leads\. Try again\./);
    assert.equal(await pg.eval("return txt('#contactsList [data-lead-act=\"retry\"]');"), "Try again");
    assert.equal(await pg.eval("return $$('#contactsList .seg-n').length;"), 0);
    assert.equal(await pg.eval("return txt('#statLeadsDue');"), "No data yet");
    assert.equal(await pg.eval("return txt('#leadsNavBadge');"), "");
  });
});

// ═════════ R5 Detail ═════════
test("T5a: Riley's detail shows the email and phone as text lines", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-riley");
    const dd = await pg.eval("return $$('#leadDrawer .facts dd').map(e => e.innerText);");
    assert.ok(dd.includes("riley.brooks@example.com"));
    assert.ok(dd.includes("801-555-0192"));
  });
});

test("T5b: a failed detail request shows 'Couldn't load this lead. Try again.' with Try again", { skip: SKIP }, async () => {
  await withPage(1280, { mode: { failDetail: true } }, async (pg) => {
    await openDetail(pg, "lead-riley");
    assert.match(await drawerText(pg), /Couldn't load this lead\. Try again\./);
    assert.equal(await pg.eval("return txt('#leadDrawer [data-lead-act=\"detail-retry\"]');"), "Try again");
  });
});

// ═════════ R6 Edit ═════════
test("T6a: a PATCH with firstContactAt returns 400 and nothing changes", async () => {
  const lead = raw({ id: "x", phone: "801-555-0130" });
  const ctx = setup({ contacts: [lead] });
  for (const body of [{ firstContactAt: "2026-01-01T12:00:00.000Z" }, { firstContactOn: "2026-01-01" }, { firstContactAt: "2026-01-01T12:00:00.000Z", name: "Changed" }]) {
    assert.equal((await ctx.c("PATCH", `${BASE}/x`, body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual(ctx.mem.db.contacts.get("x"), lead);
  assert.ok(!ctx.mem.db.calls.includes("putContactRecord"));
});

test("T6b: changing the phone shows 'Changes saved' and history reads 'Phone edited' with no number", { skip: SKIP }, async () => {
  const ctx = setup({ contacts: [raw({ id: "x", phone: "801-555-0130" })] });
  assert.equal((await ctx.c("PATCH", `${BASE}/x`, { phone: "801-555-0131" })).status, 200);
  const h = ctx.mem.db.history.filter((e) => e.leadId === "x").map((e) => e.text);
  assert.deepEqual(h, ["Phone edited"]);
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-riley");
    await clickAct(pg, "edit");
    await pg.waitFor("$('#leadForm')");
    await pg.eval("$('#leadPhone').value = '801-555-0193';");
    await submit(pg, "leadForm");
    await pg.waitFor("txt('#leadToast').includes('Changes saved')");
    await pg.waitFor("_leadSheet && _leadSheet.kind === 'detail' && _leadSheet.status === 'ready' && txt('#leadDrawer').includes('Phone edited')");
    assert.doesNotMatch(await pg.eval("return $$('#leadDrawer .hist-event').map(e => e.textContent).join(' ');"), /\d{3}/);
  });
});

test("T6c: a failed edit shows 'Couldn't save. Your changes are still here. Try again.' and keeps the edits", { skip: SKIP }, async () => {
  await withPage(1280, { mode: { failWrites: true } }, async (pg) => {
    await openDetail(pg, "lead-riley");
    await clickAct(pg, "edit");
    await pg.waitFor("$('#leadForm')");
    await pg.eval("$('#leadName').value = 'Riley B. Edited';");
    await submit(pg, "leadForm");
    await pg.waitFor("txt('#leadDrawer').includes(\"Couldn't save.\")");
    assert.match(await drawerText(pg), /Couldn't save\. Your changes are still here\. Try again\./);
    assert.equal(await pg.eval("return $('#leadName').value;"), "Riley B. Edited");
  });
});

// ═════════ R7 Notes ═════════
test("T7a: Add note with an empty box shows 'Write a note first.' and sends nothing", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-riley");
    fx.requests.length = 0;
    await pg.eval("$('#leadNewNote').value = '   ';");
    await clickAct(pg, "add-note");
    await pg.waitFor("txt('#leadDrawer').includes('Write a note first.')");
    assert.ok(!fx.requests.some((r) => r.startsWith("POST")));
  });
});

test("T7b: Delete removes the note on the server at once; 'Note deleted' with Undo for 8 s; Undo puts it back", { skip: SKIP }, async () => {
  assert.match(ADMIN_HTML, /\(undo \|\| action \? 8000 : 3200\)/, "Undo toasts stay 8 s");
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-riley");
    await pg.eval("$('#leadDrawer [data-lead-act=\"delete-note\"][data-note=\"n-r1\"]').click();");
    await pg.waitFor("txt('#leadToast').includes('Note deleted')");
    assert.equal(fx.mem.db.contacts.get("lead-riley").notes.length, 0, "deleted on the server at once");
    assert.equal(await pg.eval("return $$('#leadToast button').map(b => b.textContent).join();"), "Undo");
    assert.equal(await pg.eval("return $('#leadToast').classList.contains('show');"), true);
    await pg.eval("$('#leadToast button').click();");
    await pg.waitFor("_leadSheet && _leadSheet.status === 'ready' && txt('#leadDrawer').includes('Wants a lying chamber')");
    const notes = fx.mem.db.contacts.get("lead-riley").notes;
    assert.equal(notes.length, 1);
    assert.equal(notes[0].id, "n-r1", "restored with its id and time");
  });
});

test("T7c: an edited note shows 'Edited'", { skip: SKIP }, async () => {
  const ctx = setup({ contacts: [raw({ id: "x", notes: [{ id: "n1", text: "Old", at: atOff(-1), by: "Owner", editedAt: null }] })] });
  const res = await ctx.c("PATCH", `${BASE}/x/notes/n1`, { text: "New" });
  assert.equal(res.status, 200);
  assert.ok(res.body.note.editedAt);
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-riley");
    await pg.eval("$('#leadDrawer [data-lead-act=\"edit-note\"][data-note=\"n-r1\"]').click();");
    await pg.waitFor("$('#leadEditNote')");
    await pg.eval("$('#leadEditNote').value = 'Wants a lying chamber in January.';");
    await pg.eval("$('#leadDrawer [data-lead-act=\"save-note\"]').click();");
    await pg.waitFor("_leadSheet && _leadSheet.status === 'ready' && txt('#leadDrawer').includes('in January')");
    assert.match(await pg.eval("return txt('#leadDrawer .note');"), /Edited/);
  });
});

// ═════════ R8 Log contact ═════════
test("T8a: logging a Messenger contact on an overdue lead with no new date clears the date; card reads 'Last contacted <today> by Messenger'", { skip: SKIP }, async () => {
  const ctx = setup({ contacts: [raw({ id: "jess", name: "Jess M.", channel: "marketplace", followUpOn: dayOff(-3) })] });
  const res = await ctx.c("POST", `${BASE}/jess/touches`, { how: "messenger", at: new Date().toISOString(), note: "", followUpOn: null });
  assert.equal(res.status, 201);
  assert.equal(res.body.lead.followUpOn, null);
  const label = `Last contacted ${LX.fmtDay(today())} by Messenger`;
  assert.ok(LX.renderCard(res.body.lead, today()).includes(label));
  await withPage(390, {}, async (pg) => {
    await openDetail(pg, "lead-jess");
    await clickAct(pg, "log");
    await pg.waitFor("$('#leadLogForm')");
    await pg.eval("$('#leadLogForm [name=\"how\"][value=\"messenger\"]').click();");
    await submit(pg, "leadLogForm");
    await pg.waitFor("txt('#leadToast').includes('Contact logged')");
    await pg.waitFor(`$('.lead-card[data-lead-id="lead-jess"]') && $('.lead-card[data-lead-id="lead-jess"]').textContent.includes(${JSON.stringify(label)})`);
    assert.equal(fx.mem.db.contacts.get("lead-jess").followUpOn, null);
  });
});

test("T8b: When set to tomorrow returns 400 and the field reads 'When can't be in the future.'", { skip: SKIP }, async () => {
  const ctx = setup({ contacts: [raw({ id: "x" })] });
  const res = await ctx.c("POST", `${BASE}/x/touches`, { how: "call", at: new Date(Date.now() + 86400000).toISOString() });
  assert.equal(res.status, 400);
  assert.equal(res.body.fields.at, "future");
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-riley");
    await clickAct(pg, "log");
    await pg.waitFor("$('#leadLogForm')");
    await pg.eval(`$('#leadLogForm [name="how"][value="call"]').click(); const a = $('#leadLogAt'); a.removeAttribute('max'); a.value = ${JSON.stringify(dayOff(1) + "T10:00")};`);
    await submit(pg, "leadLogForm");
    await pg.waitFor("txt('#leadDrawer').includes(\"When can't be in the future.\")");
  });
});

test("T8c: a failed log shows 'Couldn't log the contact. Your entries are still here. Try again.' and keeps entries", { skip: SKIP }, async () => {
  await withPage(1280, { mode: { failWrites: true } }, async (pg) => {
    await openDetail(pg, "lead-riley");
    await clickAct(pg, "log");
    await pg.waitFor("$('#leadLogForm')");
    await pg.eval("$('#leadLogForm [name=\"how\"][value=\"text\"]').click(); $('#leadLogNote').value = 'Left a text';");
    await submit(pg, "leadLogForm");
    await pg.waitFor("txt('#leadDrawer').includes(\"Couldn't log the contact.\")");
    assert.match(await drawerText(pg), /Couldn't log the contact\. Your entries are still here\. Try again\./);
    assert.deepEqual(await pg.eval("return [$('#leadLogForm [name=\"how\"]:checked').value, $('#leadLogNote').value];"), ["text", "Left a text"]);
  });
});

test("T8d: saving with no How chosen shows 'Choose how you reached them.'", { skip: SKIP }, async () => {
  const ctx = setup({ contacts: [raw({ id: "x" })] });
  assert.equal((await ctx.c("POST", `${BASE}/x/touches`, { at: new Date().toISOString() })).status, 400);
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-riley");
    await clickAct(pg, "log");
    await pg.waitFor("$('#leadLogForm')");
    fx.requests.length = 0;
    await submit(pg, "leadLogForm");
    await pg.waitFor("txt('#leadDrawer').includes('Choose how you reached them.')");
    assert.ok(!fx.requests.some((r) => r.startsWith("POST")));
  });
});

// ═════════ R9 Archive ═════════
test("T9a: Archive then Archive lead shows '<name> moved to Archived.' with Undo and the counts move by one", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    const before = await pg.eval("return [txt('[data-lead-view=\"active\"] .seg-n'), txt('[data-lead-view=\"archived\"] .seg-n')].map(Number);");
    await pg.eval("leadBtn('lead-riley', 'archive').click();");
    await pg.waitFor("$('#leadArchiveForm')");
    await submit(pg, "leadArchiveForm");
    await pg.waitFor("txt('#leadToast').includes('Riley Brooks moved to Archived.')");
    assert.equal(await pg.eval("return $$('#leadToast button').map(b => b.textContent).join();"), "Undo");
    await pg.waitFor(`txt('[data-lead-view="active"] .seg-n') === '${before[0] - 1}'`);
    assert.equal(await pg.eval("return txt('[data-lead-view=\"archived\"] .seg-n');"), String(before[1] + 1));
    await pg.eval("$('#leadToast button').click();");
    await pg.waitFor(`txt('[data-lead-view="active"] .seg-n') === '${before[0]}'`);
  });
});

test("T9b: a failed archive shows 'Couldn't archive. Try again.' and the row stays", { skip: SKIP }, async () => {
  await withPage(1280, { mode: { failWrites: true } }, async (pg) => {
    await pg.eval("leadBtn('lead-riley', 'archive').click();");
    await pg.waitFor("$('#leadArchiveForm')");
    await submit(pg, "leadArchiveForm");
    await pg.waitFor("txt('#leadDrawer').includes(\"Couldn't archive. Try again.\")");
    assert.ok(await pg.eval("return !!$('#contactsList tr[data-lead-id=\"lead-riley\"]');"));
    assert.equal(fx.mem.db.contacts.get("lead-riley").status, "active");
  });
});

test("T9c: an archived lead still counts as a real lead in its first-contact week", () => {
  const C = require("../netlify/functions/_lib/constellation");
  const contacts = [
    { id: "a", name: "Archived One", email: "arch@example.com", createdAt: "2026-11-17T17:00:00.000Z", status: "archived" },
    { id: "b", name: "Active One", email: "act@example.com", createdAt: "2026-11-18T17:00:00.000Z" },
  ];
  const recs = C.dedupeLeads(C.leadRecords({ contacts }));
  assert.equal(recs.length, 2);
  assert.ok(recs.some((r) => r.firstDay === "2026-11-17"));
});

// ═════════ R10 Convert ═════════
const rentalVal = (pg, name) => pg.eval(`return $('#rentalFormEl [name="${name}"]').value;`);
async function startConvertFromDetail(pg, id) {
  await openDetail(pg, id);
  await clickAct(pg, "convert");
  await pg.waitFor("$('#rentalForm').classList.contains('open')");
}
test("T10a: Messenger-only Pat opens 'Add a phone or email to convert.'; after a phone is saved the New rental form opens prefilled", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-pat");
    await clickAct(pg, "convert");
    await pg.waitFor("$('#leadNeedsForm')");
    assert.match(await drawerText(pg), /Add a phone or email to convert\./);
    assert.equal(await pg.eval("return $('#rentalForm').classList.contains('open');"), false);
    await pg.eval("$('#leadNeedsPhone').value = '801-555-0123';");
    await submit(pg, "leadNeedsForm");
    await pg.waitFor("$('#rentalForm').classList.contains('open')");
    assert.equal(await rentalVal(pg, "renter-phone"), "801-555-0123");
    assert.equal(await rentalVal(pg, "sourceLeadId"), "lead-pat");
    assert.equal(fx.mem.db.contacts.get("lead-pat").phone, "801-555-0123");
  });
});

test("T10b: Business Pat's New rental form: Business, Fake Wellness Studio, renter set, notes 'Converted from lead', rate from the Pricing business table, chamber/dates/length empty", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    fx.mem.db.contacts.get("lead-pat").phone = "801-555-0123";
    await pg.eval("await loadContacts();");
    await startConvertFromDetail(pg, "lead-pat");
    const f = await pg.eval(`const f = $('#rentalFormEl'); const v = (n) => (f.querySelector('[name="' + n + '"]') || {}).value;
      return { type: v('rentalType'), biz: v('businessName'), name: v('renter-name'), phone: v('renter-phone'), notes: v('notes'), rate: v('monthlyRate'),
        chamber: v('chamberId'), start: v('startDate'), end: v('endDate'), months: $('#rentalTermMonths').value, hint: txt('#rentalRateHint'), banner: txt('#rentalLeadBanner') };`);
    assert.equal(f.type, "business");
    assert.equal(f.biz, "Fake Wellness Studio");
    assert.equal(f.name, "Pat Rivera");
    assert.equal(f.phone, "801-555-0123");
    assert.match(f.notes, /^Converted from lead/);
    assert.equal(f.chamber, "");
    assert.equal(f.start, "");
    assert.equal(f.end, "");
    assert.ok(!f.months, "length empty");
    // The rate depends on the length, so it stays empty until he picks one; then it comes from the
    // Pricing tab business table (R28), never a built-in number.
    assert.equal(f.rate, "");
    assert.equal(f.hint, "", "no hint until a length is picked (T10b2 covers it after)");
    assert.match(f.banner, /Pat Rivera/);
    await pg.eval(`const s = $('#rentalTermMonths'); s.value = '3'; s.dispatchEvent(new Event('change', { bubbles: true }));`);
    assert.equal(await rentalVal(pg, "monthlyRate"), String(PRICING.business[3]));
  });
});

test("T10c: with no matching customer the form says so, and Save without one shows the existing toast", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    await startConvertFromDetail(pg, "lead-riley");
    await pg.waitFor("txt('#rentalFormEl').includes('No customer record found for this person yet. Choose or add one below.')");
    await pg.eval(`const f = $('#rentalFormEl'); f.querySelector('[name="chamberId"]').value = 'ch2'; f.querySelector('[name="startDate"]').value = '${dayOff(10)}'; f.querySelector('[name="endDate"]').value = '${dayOff(40)}'; $('#rentalTermMonths').value = 'custom'; f.requestSubmit();`);
    await pg.waitFor("txt('#toast').includes('Choose or add a customer (with an email or a phone number) for this rental first')");
    assert.equal(await pg.eval("return $('#rentalForm').classList.contains('open');"), true);
  });
});

const fillRental = (chamber, start, end) => `const f = $('#rentalFormEl'); f.querySelector('[name="chamberId"]').value = '${chamber}'; f.querySelector('[name="startDate"]').value = '${start}'; f.querySelector('[name="endDate"]').value = '${end}'; $('#rentalTermMonths').value = 'custom'; f.querySelector('[name="monthlyRate"]').value = '500';`;
const RILEY_CUSTOMER = { key: "c-riley", name: "Riley Brooks", email: "riley.brooks@example.com", phone: "801-555-0192" };
test("T10d: a chamber already booked on those dates shows the existing confirm; Cancel keeps the form and entries", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    fx.mem.db.customers.push({ ...RILEY_CUSTOMER });
    pg.setDialogAnswer(false); // he taps Cancel
    await startConvertFromDetail(pg, "lead-riley");
    await pg.waitFor("txt('#rentalCustomerSummary').includes('riley.brooks@example.com')");
    // Someone books chamber C for those dates while the form is open (the server's conflict check).
    fx.mem.db.rentals.set("r-jamie", { id: "r-jamie", chamberId: "ch3", startDate: dayOff(20), endDate: dayOff(50), status: "scheduled", renter: { name: "Jamie Fake", email: "jamie.fake@example.com" } });
    await pg.eval(fillRental("ch3", dayOff(25), dayOff(40)) + " f.requestSubmit();");
    await pg.waitFor("true");
    const end = Date.now() + 4000;
    while (!pg.dialogs.length && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    assert.equal(pg.dialogs.length, 1);
    assert.match(pg.dialogs[0], /^Chamber already booked .+ by Jamie Fake\n\nOverride and save anyway\?$/);
    assert.equal(await pg.eval("return $('#rentalForm').classList.contains('open');"), true);
    assert.equal(await rentalVal(pg, "startDate"), dayOff(25));
    assert.equal(await rentalVal(pg, "sourceLeadId"), "lead-riley");
    assert.ok(![...fx.mem.db.rentals.values()].some((r) => r.sourceLeadId === "lead-riley"));
    assert.equal(fx.mem.db.contacts.get("lead-riley").status, "active");
  });
});

test("T10e: POST /api/admin/rentals with sourceLeadId converts the lead; 'Converted to booking' shows with View rental; the lead is in Converted", { skip: SKIP }, async () => {
  const ctx = setup({ contacts: [raw({ id: "riley", name: "Riley Brooks", phone: "801-555-0192" })] });
  const res = await ctx.r("POST", "/api/admin/rentals", { chamberId: "ch1", startDate: dayOff(2), endDate: dayOff(32), "renter-name": "Riley Brooks", "renter-phone": "801-555-0192", sourceLeadId: "riley" });
  assert.equal(res.status, 201);
  assert.equal(res.body.convertedLeadId, "riley");
  assert.equal(res.body.rental.sourceLeadId, "riley");
  assert.equal(ctx.mem.db.contacts.get("riley").status, "converted");
  assert.equal(ctx.mem.db.contacts.get("riley").convertedRentalId, res.body.rental.id);
  assert.ok(ctx.mem.db.history.some((h) => h.leadId === "riley" && h.text === "Converted to booking"));
  assert.deepEqual((await ctx.c("GET", BASE, undefined, { view: "converted" })).body.leads.map((l) => l.id), ["riley"]);
  await withPage(1280, {}, async (pg) => {
    fx.mem.db.customers.push({ ...RILEY_CUSTOMER });
    await startConvertFromDetail(pg, "lead-riley");
    await pg.waitFor("txt('#rentalCustomerSummary').includes('riley.brooks@example.com')");
    await pg.eval(fillRental("ch2", dayOff(3), dayOff(33)) + " f.requestSubmit();");
    await pg.waitFor("txt('#leadToast').includes('Converted to booking')", 8000);
    assert.equal(await pg.eval("return $$('#leadToast button').map(b => b.textContent).join();"), "View rental");
    assert.equal(fx.mem.db.contacts.get("lead-riley").status, "converted");
    await pg.waitFor("_leads && _leads.find(l => l.id === 'lead-riley').status === 'converted'");
    await pg.eval("document.querySelector('.tab-btn[data-tab=\"contacts\"]').click(); $('[data-lead-view=\"converted\"]').click();");
    await pg.waitFor("$('#contactsList tr[data-lead-id=\"lead-riley\"]')");
  });
});

test("T10f: cancelling (soft DELETE or PATCH cancelled) or hard-deleting the rental returns the lead to Active with 'Returned to Active'", async () => {
  for (const how of ["soft", "patch", "hard"]) {
    const ctx = setup({ contacts: [raw({ id: "drew", name: "Drew Parker", phone: "801-555-0131", status: "converted", prevStatus: "active", convertedRentalId: "r1", convertedAt: atOff(-2) })], rentals: [{ id: "r1", chamberId: "ch1", startDate: dayOff(-1), endDate: dayOff(60), status: "scheduled", sourceLeadId: "drew", renter: { name: "Drew Parker" } }] });
    const res = how === "soft" ? await ctx.r("DELETE", "/api/admin/rentals/r1")
      : how === "patch" ? await ctx.r("PATCH", "/api/admin/rentals/r1", { status: "cancelled" })
        : await ctx.r("DELETE", "/api/admin/rentals/r1", undefined, { hard: "true" });
    assert.equal(res.status, 200, how);
    const lead = ctx.mem.db.contacts.get("drew");
    assert.equal(lead.status, "active", how);
    assert.ok(!lead.convertedRentalId, how);
    assert.ok(ctx.mem.db.history.some((h) => h.leadId === "drew" && h.text === "Returned to Active"), how);
  }
});

test("T10g: an archived lead's card has Convert to booking, and it opens the same flow without unarchiving", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    await pg.eval("$('[data-lead-view=\"archived\"]').click();");
    await pg.waitFor("leadBtn('lead-casey', 'convert')");
    fx.requests.length = 0;
    await pg.eval("leadBtn('lead-casey', 'convert').click();");
    await pg.waitFor("$('#rentalForm').classList.contains('open')");
    assert.equal(await rentalVal(pg, "sourceLeadId"), "lead-casey");
    assert.equal(fx.mem.db.contacts.get("lead-casey").status, "archived");
    assert.ok(!fx.requests.some((r) => r.includes("unarchive")));
  });
});

// ═════════ R11 Past customers ═════════
test("T11a: Morgan's completed March rental and a Nov 26 message: Active with 'Past customer', not hidden", async () => {
  const ctx = setup({ contacts: [{ id: "m", name: "Morgan Lee", email: "morgan.lee@example.com", message: "Again for January", createdAt: "2026-11-26T15:00:00.000Z" }],
    rentals: [{ id: "r-m", chamberId: "ch2", startDate: "2026-03-02", endDate: "2026-05-31", status: "completed", renter: { name: "Morgan Lee", email: "morgan.lee@example.com" } }] });
  const m = (await ctx.c("GET", BASE, undefined, { view: "active" })).body.leads.find((l) => l.id === "m");
  assert.ok(m, "not hidden");
  assert.equal(m.status, "active");
  assert.equal(m.pastCustomer, true);
  assert.match(LX.renderCard(m, "2026-11-28"), /Past customer/);
});

test("T11b: a cancelled rental that started after first contact does not auto-convert the lead", async () => {
  const ctx = setup({ contacts: [{ id: "q", name: "Quinn Test", email: "quinn@example.com", message: "Hi", createdAt: "2026-11-10T15:00:00.000Z" }],
    rentals: [{ id: "r-q", chamberId: "ch1", startDate: "2026-11-15", endDate: "2026-12-15", status: "cancelled", renter: { name: "Quinn Test", email: "quinn@example.com" } }] });
  const res = await ctx.c("GET", BASE);
  assert.equal(res.body.leads.find((l) => l.id === "q").status, "active");
  assert.equal(res.body.counts.converted, 0);
});

// ═════════ R12 Contact buttons ═════════
test("T12a: Do-not-contact Sam's card and detail have no tel:, sms: or mailto: link and the phone is still readable", { skip: SKIP }, async () => {
  await withPage(390, {}, async (pg) => {
    const card = await pg.eval("const c = $('.lead-card[data-lead-id=\"lead-sam\"]'); return { html: c.innerHTML, text: c.innerText };");
    assert.doesNotMatch(card.html, /href="(tel|sms|mailto):/);
    assert.match(card.text, /801-555-0163/);
    await openDetail(pg, "lead-sam");
    const d = await pg.eval("return { html: $('#leadDrawer').innerHTML, text: $('#leadDrawer').innerText };");
    assert.doesNotMatch(d.html, /href="(tel|sms|mailto):/);
    assert.match(d.text, /801-555-0163/);
  });
});

test("T12b: Riley's card shows Call, Text and Email buttons", { skip: SKIP }, async () => {
  await withPage(390, {}, async (pg) => {
    const btns = await pg.eval("return $$('.lead-card[data-lead-id=\"lead-riley\"] .card-actions a').map(a => a.textContent.trim() + '=' + a.getAttribute('href').split(':')[0]);");
    assert.deepEqual(btns, ["Call=tel", "Text=sms", "Email=mailto"]);
  });
});

// ═════════ R13 Do not contact ═════════
test("T13a: Allow contact shows '<name> can be contacted again.' with Undo and the buttons return", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-sam");
    await clickAct(pg, "allow");
    await pg.waitFor("txt('#leadToast').includes('Sam Ortiz can be contacted again.')");
    assert.equal(await pg.eval("return $$('#leadToast button').map(b => b.textContent).join();"), "Undo");
    await pg.waitFor("_leadSheet && _leadSheet.status === 'ready' && $('#leadDrawer a[href^=\"tel:\"]')");
    assert.equal(fx.mem.db.contacts.get("lead-sam").doNotContact, false);
  });
});

test("T13b: Do not contact removes the promo subscriber, writes a suppression, and addPromoSubscriber then refuses the email", async () => {
  const ctx = setup({ contacts: [raw({ id: "sam", name: "Sam Ortiz", email: "Sam.Ortiz@example.com" })], promo: ["sam.ortiz@example.com"] });
  assert.equal((await ctx.c("PATCH", `${BASE}/sam`, { doNotContact: true })).status, 200);
  assert.ok(ctx.mem.db.calls.includes("removePromoSubscriber"));
  assert.equal(ctx.mem.db.promo.has("sam.ortiz@example.com"), false);
  assert.equal(ctx.mem.db.suppress.get("sam.ortiz@example.com").reason, "do_not_contact");
  // The real storage.js over an in-memory Blobs: a suppression makes addPromoSubscriber refuse.
  const stores = new Map();
  const blobs = { getStore: (opts) => {
    const name = typeof opts === "string" ? opts : opts.name;
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      get: async (k, o) => (m.has(k) ? (o && o.type === "json" ? JSON.parse(m.get(k)) : m.get(k)) : null),
      set: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); },
      list: async (o = {}) => ({ blobs: [...m.keys()].filter((k) => !o.prefix || k.startsWith(o.prefix)).map((key) => ({ key })) }),
    };
  } };
  const Module = require("module");
  const orig = Module._load;
  const file = require.resolve("../netlify/functions/_lib/storage");
  delete require.cache[file];
  Module._load = function (req, ...rest) { return req === "@netlify/blobs" ? blobs : orig.call(this, req, ...rest); };
  let storage;
  try { storage = require(file); } finally { Module._load = orig; }
  try {
    assert.ok(await storage.addPromoSubscriber({ email: "kept@example.com" }), "a normal email is still added");
    await storage.addPromoSuppression("Sam.Ortiz@example.com", "do_not_contact");
    assert.equal(await storage.isPromoSuppressed("sam.ortiz@example.com"), true);
    assert.equal(await storage.addPromoSubscriber({ email: "sam.ortiz@example.com" }), null);
  } finally { delete require.cache[file]; }
});

test("T13c: a Do-not-contact lead is left out of 'Leads to follow up' and the Due chip", async () => {
  const ctx = setup({ contacts: [raw({ id: "sam", followUpOn: dayOff(-5), doNotContact: true }), raw({ id: "jess", followUpOn: dayOff(-1) })] });
  const res = await ctx.c("GET", BASE, undefined, { view: "active", due: "1" });
  assert.equal(res.body.due, 1);
  assert.deepEqual(res.body.leads.map((l) => l.id), ["jess"]);
  const all = (await ctx.c("GET", BASE)).body.leads;
  assert.equal(LX.dueCount(all, today()), 1);
  assert.deepEqual(LX.visibleLeads(all, { view: "active", due: true, today: today() }).map((l) => l.id), ["jess"]);
});

// ═════════ R14 Phone layout ═════════
const visibleSmall = (scope) => `return $$('${scope} button, ${scope} a.btn').filter(b => b.offsetParent && getComputedStyle(b).visibility !== 'hidden').map(b => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), Math.round(r.width), Math.round(r.height)]; }).filter(([, w, h]) => w < 24 || h < 24);`;
test("T14a: at 320 px no Leads screen scrolls sideways (list, detail, add form, convert form)", { skip: SKIP }, async () => {
  const steps = [
    ["Leads list", null],
    ["lead detail", "await openLead('lead-riley');"],
    ["Add lead", "document.querySelector('#contactsList [data-lead-act=\"add\"]').click();"],
    ["Log contact", "await openLead('lead-riley'); document.querySelector('#leadDrawer [data-lead-act=\"log\"]').click();"],
    ["convert form", "await openLead('lead-pat'); $('#leadDrawer [data-lead-act=\"convert\"]').click();"],
    ["New rental (convert)", "await openLead('lead-riley'); $('#leadDrawer [data-lead-act=\"convert\"]').click(); await new Promise(r => setTimeout(r, 500));"],
  ];
  for (const [label, step] of steps) {
    await withPage(320, {}, async (pg) => {
      if (step) await pg.eval(step);
      await new Promise((r) => setTimeout(r, 150));
      const m = await pg.eval("const s = document.scrollingElement; const d = $('#leadDrawer'); const open = !$('#leadDrawerRoot').hidden; return { sw: s.scrollWidth, vw: innerWidth, dw: open ? d.scrollWidth : 0, dcw: open ? d.clientWidth : 0 };");
      assert.ok(m.sw <= m.vw, `${label}: page scrollWidth ${m.sw} > ${m.vw}`);
      assert.ok(m.dw <= m.dcw + 1, `${label}: drawer scrollWidth ${m.dw} > ${m.dcw}`);
    });
  }
});

test("T14b: every Leads button is at least 24x24 px; Convert, Edit, Log contact, Add lead and Save are at least 44 px tall", { skip: SKIP }, async () => {
  for (const width of [320, 390]) {
    await withPage(width, {}, async (pg) => {
      assert.deepEqual(await pg.eval(visibleSmall("#contactsList")), [], `list at ${width}`);
      assert.ok((await pg.eval("return $('#contactsList [data-lead-act=\"add\"]').getBoundingClientRect().height;")) >= 44, "Add lead");
      await openDetail(pg, "lead-riley");
      const h = await pg.eval(`const h = (s) => { const el = $(s); return el ? el.getBoundingClientRect().height : 0; };
        return { convert: h('#leadDrawer [data-lead-act="convert"]'), edit: h('#leadDrawer [data-lead-act="edit"]'), log: h('#leadDrawer [data-lead-act="log"]') };`);
      assert.ok(h.convert >= 44 && h.edit >= 44 && h.log >= 44, JSON.stringify(h));
      assert.deepEqual(await pg.eval(visibleSmall("#leadDrawer")), [], `detail at ${width}`);
      await clickAct(pg, "edit");
      await pg.waitFor("$('#leadForm')");
      assert.ok((await pg.eval("return $('#leadForm [type=\"submit\"]').getBoundingClientRect().height;")) >= 44, "Save changes");
      assert.deepEqual(await pg.eval(visibleSmall("#leadDrawer")), [], `edit form at ${width}`);
      await pg.eval("leadDrawerClose();");
      await startConvertFromDetail(pg, "lead-riley");
      assert.ok((await pg.eval("return $('#rentalFormEl [type=\"submit\"]').getBoundingClientRect().height;")) >= 44, "rental Save");
    });
  }
});

// ═════════ R16 Rental ↔ lead ═════════
test("T16a: a rental made from a lead shows 'From lead: <name>' and Lead notes that open the lead", { skip: SKIP }, async () => {
  await withPage(1280, { tab: "rentals" }, async (pg) => {
    await pg.waitFor("typeof _rentals !== 'undefined' && _rentals.some(r => r.id === 'r-drew')");
    await pg.eval("viewRentalDetails('r-drew');");
    await pg.waitFor("document.body.innerText.includes('From lead')");
    const t = await pg.eval("return document.body.innerText;");
    assert.match(t, /From lead: Drew Parker/);
    assert.match(t, /Lead notes/);
    await pg.eval("[...document.querySelectorAll('[data-lead-act=\"open\"][data-id=\"lead-drew\"]')].find(e => e.offsetParent).click();");
    await pg.waitFor("_leadSheet && _leadSheet.id === 'lead-drew' && _leadSheet.status === 'ready'");
    assert.match(await drawerText(pg), /Gate code/);
  });
});

test("T16b: a rental request whose email matches a lead shows Open lead", { skip: SKIP }, async () => {
  await withPage(1280, { tab: "bookings" }, async (pg) => {
    await pg.waitFor("txt('[data-panel=\"bookings\"]').includes('Riley Brooks')");
    assert.deepEqual(await pg.eval("const b = $('[data-panel=\"bookings\"] [data-lead-act=\"open\"]'); return b && [b.textContent, b.dataset.id];"), ["Open lead", "lead-riley"]);
  });
});

// ═════════ R17 Reminders ═════════
test("T17a: 3 due leads: the Home card and the Leads nav badge read 3; tapping the card opens Leads with the Due chip on", { skip: SKIP }, async () => {
  await withPage(1280, { tab: null }, async (pg) => {
    assert.equal(await pg.eval("return txt('#statLeadsDue');"), "3");
    assert.equal(await pg.eval("return txt('#leadsNavBadge');"), "3");
    assert.equal(await pg.eval("return $('[data-sortable=\"home-operations\"] .stat-block').dataset.cardKey;"), "leads-follow-up");
    await pg.eval("$('[data-card-key=\"leads-follow-up\"]').click();");
    await pg.waitFor("$('.tab-btn.active') && $('.tab-btn.active').dataset.tab === 'contacts' && _leadsUi.status === 'ready'");
    assert.equal(await pg.eval("return $('#contactsList .due-chip').getAttribute('aria-pressed');"), "true");
    assert.equal(await pg.eval("return $$('#contactsList tbody tr').length;"), 3);
  });
  await withPage(390, { tab: null, mode: { layout: { "home-operations": ["some-other-card"] } } }, async (pg) => {
    assert.equal(await pg.eval("return txt('#leadsMenuBadge');"), "3");
    assert.match(await pg.eval("return $('.nav-toggle-btn').getAttribute('aria-label');"), /3 leads to follow up/);
    assert.equal(await pg.eval("return $('[data-sortable=\"home-operations\"] .stat-block').dataset.cardKey;"), "leads-follow-up", "first even with a saved layout");
  });
});

test("T17b: when the count request fails the Home card shows 'No data yet', never 0", { skip: SKIP }, async () => {
  assert.equal(LX.homeCardValue(null), "No data yet");
  assert.equal(LX.homeCardValue(undefined), "No data yet");
  assert.equal(LX.homeCardValue(0), "0", "a real zero still reads 0");
  await withPage(1280, { tab: null, mode: { failLeads: true } }, async (pg) => {
    assert.equal(await pg.eval("return txt('#statLeadsDue');"), "No data yet");
    assert.equal(await pg.eval("return txt('#leadsNavBadge');"), "");
  });
});

test("T17c: a new form lead and a manual add with no follow-up date get followUpOn = first-contact day and count as due", async () => {
  const ctx = setup();
  await call(ctx.h.submit.handler, "POST", "/api/contact-submit", { name: "New Form", email: "new.form@example.com", message: "Hi", topic: "General" });
  const form = [...ctx.mem.db.contacts.values()][0];
  assert.equal(form.followUpOn, L.mtDay(form.firstContactAt || form.createdAt));
  const add = await addLead(ctx, { name: "Manual Two", phone: "801-555-0140", firstContactOn: dayOff(-2) });
  assert.equal(add.body.lead.followUpOn, dayOff(-2));
  assert.equal((await ctx.c("GET", BASE)).body.due, 2);
});

// ═════════ R18 Not a real lead ═════════
test("T18a: Mark not real with no reason shows 'Pick a reason.' and sends nothing", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-riley");
    await clickAct(pg, "not-real");
    await pg.waitFor("$('#leadNotRealForm')");
    fx.requests.length = 0;
    await submit(pg, "leadNotRealForm");
    await pg.waitFor("txt('#leadDrawer').includes('Pick a reason.')");
    assert.ok(!fx.requests.some((r) => r.startsWith("POST")));
  });
});

test("T18b: reason 'out_of_area' returns 400", async () => {
  const ctx = setup({ contacts: [raw({ id: "k" })] });
  assert.equal((await ctx.c("POST", `${BASE}/k/not-real`, { reason: "out_of_area" })).status, 400);
  assert.equal(ctx.mem.db.contacts.get("k").status, "active");
});

test("T18c: marking a Nov 16 lead Spam drops the Nov 16 week's real-lead count by 1; Undo restores it", async () => {
  const C = require("../netlify/functions/_lib/constellation");
  const ctx = setup({ contacts: [{ id: "s", name: "Spam Co", email: "spam@example.com", message: "Buy links", createdAt: "2026-11-16T18:00:00.000Z" }, { id: "ok", name: "Real One", email: "real@example.com", message: "Hi", createdAt: "2026-11-17T18:00:00.000Z" }] });
  const week = () => C.dedupeLeads(C.leadRecords({ contacts: [...ctx.mem.db.contacts.values()] })).filter((l) => l.firstDay >= "2026-11-16" && l.firstDay <= "2026-11-22").length;
  assert.equal(week(), 2);
  assert.equal((await ctx.c("POST", `${BASE}/s/not-real`, { reason: "spam" })).status, 200);
  assert.equal(week(), 1);
  assert.equal((await ctx.c("POST", `${BASE}/s/real`, {})).status, 200);
  assert.equal(week(), 2);
  assert.equal(ctx.mem.db.contacts.get("s").status, "active");
});

test("T18d: a Not-real lead shows no Call, Text, Email or Convert control", { skip: SKIP }, async () => {
  await withPage(390, {}, async (pg) => {
    await pg.eval("$('[data-lead-view=\"not_real\"]').click();");
    await pg.waitFor("$('.lead-card[data-lead-id=\"lead-ace\"]')");
    assert.doesNotMatch(await pg.eval("return $('.lead-card[data-lead-id=\"lead-ace\"]').innerHTML;"), /href="(tel|sms|mailto):|data-lead-act="convert"/);
    await openDetail(pg, "lead-ace");
    const d = await pg.eval("return $('#leadDrawer').innerHTML;");
    assert.doesNotMatch(d, /href="(tel|sms|mailto):|data-lead-act="convert"/);
    assert.match(d, /Mark as real lead/);
  });
});

// ═════════ R19 Serviceable ═════════
test("T19a: Kim (Serviceable = No) still counts as a real lead and her card shows 'Not serviceable'", () => {
  const C = require("../netlify/functions/_lib/constellation");
  const kim = raw({ id: "kim", name: "Kim Tran", email: "kim.tran@example.com", serviceable: "no" });
  assert.equal(C.leadRecords({ contacts: [kim] }).length, 1);
  assert.equal(L.countsAsRealLead(L.normalizeLead(kim)), true);
  assert.match(LX.renderCard(L.normalizeLead(kim), today()), /Not serviceable/);
});

// ═════════ R20 Business name ═════════
test("T20a: Business shows the Business name field; Home hides it and doesn't send it", async () => {
  const biz = LX.renderLeadForm({ mode: "add", values: { ...LX.blankForm(today()), type: "business" }, today: today() });
  const home = LX.renderLeadForm({ mode: "add", values: { ...LX.blankForm(today()), type: "home", businessName: "Stale Name" }, today: today() });
  assert.match(biz, /name="businessName"/);
  assert.doesNotMatch(home, /name="businessName"/);
  assert.equal("businessName" in LX.formPayload({ ...LX.blankForm(today()), type: "home", businessName: "Stale Name", name: "X", channel: "call" }, "add"), false);
  const res = await addLead(setup(), { name: "Home Person", phone: "801-555-0150", businessName: "Should Not Save" });
  assert.equal(res.body.lead.businessName, "");
});

// ═════════ R21–R24 Layout ═════════
test("T21a: phone '(801) 555-0177' renders on one line at 320, 390 and 1280", { skip: SKIP }, async () => {
  for (const width of [320, 390, 1280]) {
    await withPage(width, {}, async (pg) => {
      const rects = await pg.eval(`return $$('[data-lead-id="lead-taylor"] .phone').filter(e => e.offsetParent).map(e => e.getClientRects().length);`);
      assert.ok(rects.length >= 1, `phone visible at ${width}`);
      assert.ok(rects.every((n) => n === 1), `one line at ${width}: ${rects}`);
    });
  }
});

test("T22a: at 390 and 320 the Leads tab has no sideways scroll and every card's message is inside the viewport", { skip: SKIP }, async () => {
  for (const width of [390, 320]) {
    await withPage(width, {}, async (pg) => {
      const m = await pg.eval(`return { sw: document.scrollingElement.scrollWidth, vw: innerWidth,
        msgs: $$('.lead-card .msg-text').filter(e => e.offsetParent).map(e => e.getBoundingClientRect()),
        cards: $$('.lead-card').filter(e => e.offsetParent).length, table: !!($('#contactsList table') && $('#contactsList table').offsetParent) };`);
      assert.equal(m.sw, m.vw, `scrollWidth at ${width}`);
      assert.ok(m.msgs.length > 0);
      assert.equal(m.msgs.filter((r) => r.left < 0 || r.right > m.vw).length, 0, `messages outside at ${width}`);
      assert.ok(m.cards > 0 && !m.table, "stacked cards, no table");
    });
  }
});

test("T23a: with no leads the tab shows exactly 'No leads yet.'; admin-contacts test and DECISIONS are updated", { skip: SKIP }, async () => {
  assert.match(LX.renderLeadsPanel({ status: "ready", leads: [], view: "active", today: today() }), /<div class="empty-state">No leads yet\.<\/div>/);
  assert.match(fs.readFileSync(path.join(__dirname, "admin-contacts.test.js"), "utf8"), /No leads yet\\\./);
  const dec = fs.readFileSync(path.join(ROOT, "DECISIONS.md"), "utf8");
  assert.match(dec, /No leads yet\./);
  assert.doesNotMatch(dec, /No contact-form leads yet/);
  await withPage(1280, { kind: "empty" }, async (pg) => {
    assert.equal(await pg.eval("return txt('#contactsList .empty-state');"), "No leads yet.");
  });
});

test("T24a: a 60-char name, 48-char email and 2000-char note don't overflow at 320; the email breaks only at its own characters", { skip: SKIP }, async () => {
  await withPage(320, { kind: "long" }, async (pg) => {
    const c = await pg.eval(`const c = $('.lead-card[data-lead-id="lead-long"]'); return { sw: document.scrollingElement.scrollWidth, vw: innerWidth, right: c.getBoundingClientRect().right, name: txt('.lead-card[data-lead-id="lead-long"] .lead-name').length };`);
    assert.equal(c.sw, c.vw);
    assert.ok(c.right <= c.vw);
    assert.ok(c.name >= 58, "the long name is shown in full");
    await openDetail(pg, "lead-long");
    const d = await pg.eval(`const d = $('#leadDrawer'); return { sw: d.scrollWidth, cw: d.clientWidth, email: [...d.querySelectorAll('.facts dd')].map(e => e.textContent).find(t => t.includes('@')), note: Math.max(...$$('#leadDrawer .note-text').map(e => e.textContent.length)) };`);
    assert.ok(d.sw <= d.cw + 1, `drawer ${d.sw} > ${d.cw}`);
    assert.equal(d.email, "alexandria.bartholomew.featherstone@example.com", "no inserted hyphens or spaces");
    assert.ok(d.note >= 1990, "the long note is shown in full");
  });
});

// ═════════ R25 One count ═════════
test("T25a: admin-metrics, admin-campaign-leads, campaign-leads and constellation give the same real-lead count per week, without Not real", () => {
  const C = require("../netlify/functions/_lib/constellation");
  const contacts = [
    { id: "1", name: "A One", email: "a1@example.com", createdAt: "2026-11-16T18:00:00.000Z" },
    { id: "2", name: "B Two", email: "b2@example.com", createdAt: "2026-11-17T18:00:00.000Z", status: "archived" },
    { id: "3", name: "C Spam", email: "c3@example.com", createdAt: "2026-11-17T19:00:00.000Z", status: "not_real", notRealReason: "spam" },
    { id: "4", origin: "manual", manual: true, name: "D Four", phone: "801-555-0144", channel: "call", firstContactAt: "2026-11-10T19:00:00.000Z", createdAt: "2026-11-27T19:00:00.000Z" },
  ];
  const recs = C.dedupeLeads(C.leadRecords({ contacts }));
  const byWeek = recs.reduce((m, l) => { const wk = l.firstDay >= "2026-11-16" ? "w16" : "w09"; m[wk] = (m[wk] || 0) + 1; return m; }, {});
  assert.deepEqual(byWeek, { w16: 2, w09: 1 }, "back-dated to first contact; Not real left out");
  // Every reporting path counts through constellation.leadRecords: one function, one rule.
  const src = (f) => fs.readFileSync(path.join(ROOT, "netlify", "functions", f), "utf8");
  assert.match(src("_lib/campaign-leads.js"), /C\.leadRecords\(/);
  assert.match(src("admin-campaign-leads.js"), /campaign-leads/);
  assert.match(src("admin-metrics.js"), /constellation|campaign-leads|leadRecords/);
});

// ═════════ R28 Rental rate from Pricing ═════════
function rateHarness(bizPricing, homePricing) {
  const pick = (name) => {
    const i = ADMIN_HTML.indexOf(`function ${name}(`);
    assert.ok(i > 0, name);
    let depth = 0;
    for (let k = ADMIN_HTML.indexOf("{", i); k < ADMIN_HTML.length; k++) {
      if (ADMIN_HTML[k] === "{") depth++;
      else if (ADMIN_HTML[k] === "}" && --depth === 0) return ADMIN_HTML.slice(i, k + 1);
    }
    throw new Error(name);
  };
  const ctx = { _bizPricing: bizPricing, _pricing: homePricing, convertLeadIdInForm: () => "", PB_PRICING_DEFAULTS: { home: { 1: 1, 3: 3 }, business: {} }, Number, Math, parseInt, Object };
  vm.createContext(ctx);
  vm.runInContext(`${pick("rateForMonths")}\n${pick("rateForRentalMonths")}\nthis.rateForMonths = rateForMonths; this.rateForRentalMonths = rateForRentalMonths;`, ctx);
  return ctx;
}
test("T28a: Business + 3 months gives the Pricing tab business 3-month value, not rateForMonths(3)", { skip: SKIP }, async () => {
  const h = rateHarness({ 3: 1160 }, { 3: 860 });
  assert.equal(h.rateForRentalMonths(3, "business"), 1160);
  assert.notEqual(h.rateForRentalMonths(3, "business"), h.rateForMonths(3));
  assert.equal(LX.rateFromPricing(3, "business", PRICING), PRICING.business[3]);
  assert.equal(LX.rateFromPricing(3, "business", { months: PRICING.months, business: {} }), "", "no business table → empty, never a built-in number");
  await withPage(1280, { tab: "rentals", mode: { pricingMissing: true } }, async (pg) => {
    await startConvertFromDetail(pg, "lead-riley");
    await pg.eval(`const s = $('#rentalTermMonths'); s.value = '3'; s.dispatchEvent(new Event('change', { bubbles: true }));`);
    assert.equal(await rentalVal(pg, "monthlyRate"), "", "Pricing missing → empty on a convert (home)");
  });
});

test("T28b: Home + 3 months gives rateForMonths(3); with Billing Weekly the rate is not overwritten", { skip: SKIP }, async () => {
  const h = rateHarness({ 3: 1160 }, { 3: 860 });
  assert.equal(h.rateForRentalMonths(3, "residential"), h.rateForMonths(3));
  await withPage(1280, {}, async (pg) => {
    await startConvertFromDetail(pg, "lead-riley");
    const r = await pg.eval(`const f = $('#rentalFormEl'); const s = $('#rentalTermMonths');
      s.value = '3'; s.dispatchEvent(new Event('change', { bubbles: true }));
      const home = f.querySelector('[name="monthlyRate"]').value;
      const rt = f.querySelector('[name="rateType"]'); rt.value = 'weekly'; rt.dispatchEvent(new Event('change', { bubbles: true }));
      f.querySelector('[name="monthlyRate"]').value = '199';
      s.value = '6'; s.dispatchEvent(new Event('change', { bubbles: true }));
      return { home, weekly: f.querySelector('[name="monthlyRate"]').value, expect: String(rateForMonths(3)), type: f.querySelector('[name="rentalType"]').value };`);
    assert.equal(r.type, "residential");
    assert.equal(r.home, r.expect);
    assert.equal(r.home, String(PRICING.months[3]));
    assert.equal(r.weekly, "199");
  });
});

// ═════════ Non-functional ═════════
test("T-NF1: every /api/admin/contacts route returns 401 without auth", async () => {
  const mem = memStorage({ contacts: [raw({ id: "x", notes: [{ id: "n1", text: "a", at: atOff(-1) }] })] });
  const h = loadLeadHandlers(mem, { authorized: false });
  const routes = [["GET", BASE], ["POST", BASE], ["GET", `${BASE}/x`], ["PATCH", `${BASE}/x`], ["POST", `${BASE}/x/notes`], ["PATCH", `${BASE}/x/notes/n1`], ["DELETE", `${BASE}/x/notes/n1`],
    ["POST", `${BASE}/x/touches`], ["POST", `${BASE}/x/archive`], ["POST", `${BASE}/x/unarchive`], ["POST", `${BASE}/x/not-real`], ["POST", `${BASE}/x/real`]];
  for (const [m, p] of routes) {
    const res = await call(h.contacts.handler, m, p, m === "GET" || m === "DELETE" ? undefined : { name: "x" });
    assert.equal(res.status, 401, `${m} ${p}`);
    assert.equal(res.headers["Cache-Control"], "no-store");
  }
  assert.deepEqual(mem.db.calls, [], "no storage touched");
});

// ═════════ Design QA round 1 (PR #46): B1–B5 and decisions ═════════
// B1 — every text-like field is a real, tappable control.
test("T14c: every text, date, select and textarea field in the Leads drawers is at least 44x120 px, 16 px type, with a 2 px focus outline at 390 and 320", { skip: SKIP }, async () => {
  const MEASURE = `const out = []; const sel = '#leadDrawer input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"]):not([type="submit"]):not([type="button"]), #leadDrawer select, #leadDrawer textarea';
    for (const el of $$(sel)) { if (!el.offsetParent) continue; const r = el.getBoundingClientRect(); el.focus(); const cs = getComputedStyle(el);
      out.push({ n: el.name || el.id || el.tagName, h: Math.round(r.height), w: Math.round(r.width), fs: parseFloat(cs.fontSize), ow: parseFloat(cs.outlineWidth) || 0, os: cs.outlineStyle, ta: el.tagName === 'TEXTAREA' }); }
    return out;`;
  const steps = [
    ["Add lead", "document.querySelector('#contactsList [data-lead-act=\"add\"]').click();"],
    ["Add lead (business)", "document.querySelector('#contactsList [data-lead-act=\"add\"]').click(); await new Promise(r => setTimeout(r, 100)); document.querySelector('#leadForm [name=\"type\"][value=\"business\"]').click();"],
    ["Edit lead", "await openLead('lead-riley'); document.querySelector('#leadDrawer [data-lead-act=\"edit\"]').click();"],
    ["Log contact", "await openLead('lead-riley'); document.querySelector('#leadDrawer [data-lead-act=\"log\"]').click();"],
    ["Archive", "await openLead('lead-riley'); document.querySelector('#leadDrawer [data-lead-act=\"archive\"]').click();"],
    ["Lead detail (notes)", "await openLead('lead-riley');"],
  ];
  for (const width of [390, 320]) {
    for (const [label, step] of steps) {
      await withPage(width, {}, async (pg) => {
        await pg.eval(step);
        await new Promise((r) => setTimeout(r, 200));
        const fields = await pg.eval(MEASURE);
        assert.ok(fields.length > 0, `${label}: no fields found`);
        for (const f of fields) {
          assert.ok(f.h >= (f.ta ? 88 : 44), `${label} @${width}: ${f.n} is ${f.h}px tall`);
          assert.ok(f.w >= 120, `${label} @${width}: ${f.n} is ${f.w}px wide`);
          assert.ok(f.fs >= 16, `${label} @${width}: ${f.n} font ${f.fs}px`);
          assert.ok(f.ow >= 2 && f.os !== "none", `${label} @${width}: ${f.n} focus outline ${f.ow}px ${f.os}`);
        }
      });
    }
  }
});

// B2 — a blank rate on a new convert never saves a $0 rental.
const convertCustomerReady = async (pg) => {
  fx.mem.db.customers.push({ ...RILEY_CUSTOMER });
  await startConvertFromDetail(pg, "lead-riley");
  await pg.waitFor("txt('#rentalCustomerSummary').includes('riley.brooks@example.com')");
};
const rentalPosts = () => fx.bodies.filter((b) => b.method === "POST" && b.p === "/api/admin/rentals");
test("T10i: a blank rate on a convert shows 'Enter the rate first…', sends nothing and keeps the form and lead link; a typed 0 is allowed", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    await convertCustomerReady(pg);
    await pg.eval(fillRental("ch2", dayOff(10), dayOff(40)) + " f.querySelector('[name=\"monthlyRate\"]').value = ''; f.requestSubmit();");
    await pg.waitFor("txt('#toast').includes('Enter the rate first. Pick a rental length to fill it from Pricing, or type it.')");
    assert.equal(rentalPosts().length, 0, "no POST /api/admin/rentals");
    assert.equal(await pg.eval("return $('#rentalForm').classList.contains('open');"), true);
    assert.equal(await rentalVal(pg, "sourceLeadId"), "lead-riley");
    assert.equal(await rentalVal(pg, "startDate"), dayOff(10));
    assert.equal(fx.mem.db.contacts.get("lead-riley").status, "active");
    assert.equal(await pg.eval("return $('#rentalFormEl [name=\"monthlyRate\"]').getAttribute('aria-invalid');"), "true");
    // A typed 0 is allowed.
    await pg.eval("const f = $('#rentalFormEl'); f.querySelector('[name=\"monthlyRate\"]').value = '0'; f.requestSubmit();");
    await pg.waitFor("txt('#leadToast').includes('Converted to booking')", 8000);
    assert.equal(rentalPosts().length, 1);
    assert.equal(rentalPosts()[0].body.monthlyRate, "0");
  });
  // The normal New rental form is left as it was: a blank rate there is not blocked by this rule.
  await withPage(1280, { tab: "rentals" }, async (pg) => {
    const src = await pg.eval("return String(submitRental);");
    assert.match(src, /data\.sourceLeadId && !data\.id && !data\.historical && String\(data\.monthlyRate/);
  });
});

test("T10j: Cancel or an abandoned convert leaves no lead id on the next New rental; a failed save or a 409 Cancel keeps it", { skip: SKIP }, async () => {
  // Cancel, then + New rental.
  await withPage(1280, {}, async (pg) => {
    await startConvertFromDetail(pg, "lead-riley");
    assert.equal(await rentalVal(pg, "sourceLeadId"), "lead-riley");
    await pg.eval("cancelRentalForm();");
    await pg.waitFor("!$('#rentalForm').classList.contains('open')");
    await pg.eval("toggleForm('rentalForm');");
    await pg.waitFor("$('#rentalForm').classList.contains('open')");
    assert.equal(await rentalVal(pg, "sourceLeadId"), "");
    assert.equal(await pg.eval("return $('#rentalLeadBanner').hidden;"), true);
  });
  // Abandoned (form left open, he opens New rental again from the toolbar).
  await withPage(1280, {}, async (pg) => {
    await startConvertFromDetail(pg, "lead-riley");
    await pg.eval("openNewRental ? openNewRental() : toggleForm('rentalForm');");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await rentalVal(pg, "sourceLeadId"), "", "a fresh New rental carries no lead id");
  });
  // Failed save keeps the lead id and the form.
  await withPage(1280, { mode: {} }, async (pg) => {
    await convertCustomerReady(pg);
    fx.mode.failRentalWrites = true;
    await pg.eval(fillRental("ch2", dayOff(10), dayOff(40)) + " f.querySelector('[name=\"monthlyRate\"]').value = '500'; f.requestSubmit();");
    await pg.waitFor("txt('#toast').includes(\"Couldn't save the rental\")");
    assert.equal(await rentalVal(pg, "sourceLeadId"), "lead-riley");
    assert.equal(await pg.eval("return $('#rentalForm').classList.contains('open');"), true);
  });
  // 409 Cancel keeps it (T10d asserts the dialog text); here: the id after Cancel.
  await withPage(1280, {}, async (pg) => {
    pg.setDialogAnswer(false);
    await convertCustomerReady(pg);
    fx.mem.db.rentals.set("r-jamie2", { id: "r-jamie2", chamberId: "ch3", startDate: dayOff(20), endDate: dayOff(50), status: "scheduled", renter: { name: "Jamie Fake", email: "jamie.fake@example.com" } });
    await pg.eval(fillRental("ch3", dayOff(25), dayOff(40)) + " f.querySelector('[name=\"monthlyRate\"]').value = '500'; f.requestSubmit();");
    const end = Date.now() + 4000;
    while (!pg.dialogs.length && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    assert.equal(pg.dialogs.length, 1);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await rentalVal(pg, "sourceLeadId"), "lead-riley");
  });
});

test("T28c: when the Pricing request fails the rate stays empty with no built-in number, the hint reads \"Pricing didn't load. Type the rate.\", and typing a rate lets Save through", { skip: SKIP }, async () => {
  for (const kind of ["home", "business"]) {
    await withPage(1280, { mode: { pricingFail: true } }, async (pg) => {
      fx.mem.db.customers.push({ ...RILEY_CUSTOMER });
      if (kind === "business") fx.mem.db.contacts.get("lead-riley").type = "business", fx.mem.db.contacts.get("lead-riley").businessName = "Fake Studio";
      await pg.eval("await loadContacts();");
      await startConvertFromDetail(pg, "lead-riley");
      await pg.waitFor("txt('#rentalCustomerSummary').includes('riley.brooks@example.com')");
      assert.equal(await rentalVal(pg, "monthlyRate"), "", kind);
      assert.equal(await pg.eval("return txt('#rentalRateHint');"), "Pricing didn't load. Type the rate.", kind);
      await pg.eval(`const s = $('#rentalTermMonths'); s.value = '3'; s.dispatchEvent(new Event('change', { bubbles: true }));`);
      assert.equal(await rentalVal(pg, "monthlyRate"), "", "no built-in number after picking a length");
      assert.equal(await pg.eval("return txt('#rentalRateHint');"), "Pricing didn't load. Type the rate.");
      await pg.eval("const f = $('#rentalFormEl'); f.querySelector('[name=\"chamberId\"]').value = 'ch2'; f.querySelector('[name=\"startDate\"]').value = '" + dayOff(10) + "'; f.querySelector('[name=\"endDate\"]').value = '" + dayOff(100) + "'; f.requestSubmit();");
      await pg.waitFor("txt('#toast').includes('Enter the rate first')");
      assert.equal(rentalPosts().length, 0);
      await pg.eval("const f = $('#rentalFormEl'); f.querySelector('[name=\"monthlyRate\"]').value = '650'; f.requestSubmit();");
      await pg.waitFor("txt('#leadToast').includes('Converted to booking')", 8000);
      assert.equal(rentalPosts().length, 1);
    });
  }
});

// Rate hint only claims "updates when you pick a length" once a length is picked (QA §3 item 6).
test("T10b2: the rate hint appears only while a length is picked and billing is Monthly", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    fx.mem.db.contacts.get("lead-pat").phone = "801-555-0123";
    await pg.eval("await loadContacts();");
    await startConvertFromDetail(pg, "lead-pat");
    const hintShown = () => pg.eval("const h = $('#rentalRateHint'); return h.hidden ? '' : h.textContent;");
    assert.equal(await hintShown(), "", "no length yet");
    await pg.eval(`const s = $('#rentalTermMonths'); s.value = '3'; s.dispatchEvent(new Event('change', { bubbles: true }));`);
    assert.match(await hintShown(), /^From the Pricing tab business table; updates when you pick a length$/);
    await pg.eval(`const s = $('#rentalTermMonths'); s.value = 'custom'; s.dispatchEvent(new Event('change', { bubbles: true }));`);
    assert.equal(await hintShown(), "", "custom end date");
  });
});

// B3 — one tap adds the lead as a customer.
test("T10h: with no matching customer, 'Add <name> as a customer' sends one POST with the lead's name, phone and email; 'Customer added' shows and the record block fills in", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    await startConvertFromDetail(pg, "lead-riley");
    await pg.waitFor("txt('#rentalFormEl').includes('No customer record found for this person yet. Choose or add one below.')");
    const btn = await pg.eval("const b = $('#rentalAddLeadCustomer'); return b && b.offsetParent ? { t: b.textContent, primary: b.classList.contains('btn-primary'), h: b.getBoundingClientRect().height } : null;");
    assert.deepEqual({ t: btn.t, primary: btn.primary }, { t: "Add Riley Brooks as a customer", primary: true });
    assert.ok(btn.h >= 44);
    // "Add new customer" (a different person) still opens the customer form, now seeded with email and phone.
    await pg.eval("addCustomerInline();");
    assert.deepEqual(await pg.eval("const f = $('#customerFormEl'); return ['name', 'email', 'phone'].map(n => f.querySelector('[name=\"' + n + '\"]').value);"), ["Riley Brooks", "riley.brooks@example.com", "801-555-0192"]);
    // Saving that form does not blank the renter's phone and email.
    await pg.eval("$('#customerFormEl').requestSubmit();");
    await pg.waitFor("txt('#toast').includes('Customer added')");
    assert.equal(await rentalVal(pg, "renter-phone"), "801-555-0192");
    assert.equal(await rentalVal(pg, "renter-email"), "riley.brooks@example.com");
  });
  await withPage(1280, {}, async (pg) => {
    await startConvertFromDetail(pg, "lead-riley");
    await pg.waitFor("$('#rentalAddLeadCustomer') && $('#rentalAddLeadCustomer').offsetParent");
    fx.bodies.length = 0;
    await pg.eval("$('#rentalAddLeadCustomer').click();");
    await pg.waitFor("txt('#toast').includes('Customer added')");
    const posts = fx.bodies.filter((b) => b.method === "POST" && b.p === "/api/admin/customers");
    assert.equal(posts.length, 1, "one POST /api/admin/customers");
    assert.equal(posts[0].body.name, "Riley Brooks");
    assert.equal(posts[0].body.phone, "801-555-0192");
    assert.equal(posts[0].body.email, "riley.brooks@example.com");
    await pg.waitFor("txt('#rentalCustomerSummary').includes('riley.brooks@example.com') && !txt('#rentalCustomerSummary').includes('No customer record')");
    assert.equal(await rentalVal(pg, "sourceLeadId"), "lead-riley");
    assert.equal(await pg.eval("const b = $('#rentalAddLeadCustomer'); return !b || !b.offsetParent;"), true, "button gone once a customer matches");
    // Save no longer shows the missing-customer toast.
    await pg.eval(fillRental("ch2", dayOff(10), dayOff(40)) + " f.querySelector('[name=\"monthlyRate\"]').value = '500'; f.requestSubmit();");
    await pg.waitFor("txt('#leadToast').includes('Converted to booking')", 8000);
    assert.ok(!(await pg.eval("return txt('#toast');")).includes("Choose or add a customer"));
  });
  // Failure: the message shows and nothing else changes.
  await withPage(1280, { mode: { failCustomerWrite: true } }, async (pg) => {
    await startConvertFromDetail(pg, "lead-riley");
    await pg.waitFor("$('#rentalAddLeadCustomer') && $('#rentalAddLeadCustomer').offsetParent");
    const before = await pg.eval("return $('#rentalCustomerSummary').innerText;");
    await pg.eval("$('#rentalAddLeadCustomer').click();");
    await pg.waitFor("txt('#toast').includes(\"Couldn't add the customer. Try again.\")");
    assert.equal(await pg.eval("return $('#rentalCustomerSummary').innerText;"), before);
    assert.equal(await rentalVal(pg, "sourceLeadId"), "lead-riley");
    assert.equal(await pg.eval("return $('#rentalForm').classList.contains('open');"), true);
    assert.equal(fx.mem.db.customers.some((c) => c.name === "Riley Brooks"), false);
  });
});

// B4 — the Channel column fits at desktop width.
test("T22b: at 1280 the Channel column's 'Added from contact form' wraps inside the table card and scrollWidth equals the viewport width", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    const m = await pg.eval(`const card = $('#contactsList table').closest('.table-wrap, .lead-table-wrap, div') || $('#contactsList'); const cr = $('#contactsList table').parentElement.getBoundingClientRect();
      const cells = $$('#contactsList td.cell-source .last-contacted').filter(e => e.textContent.trim() === 'Added from contact form');
      return { sw: document.scrollingElement.scrollWidth, vw: innerWidth, n: cells.length, outside: cells.filter(e => { const r = e.getBoundingClientRect(); return r.right > cr.right + 0.5 || r.right > innerWidth; }).length,
        box: $('#contactsList table').getBoundingClientRect().right, wrap: cr.right, sw2: $('#contactsList table').parentElement.scrollWidth, cw2: $('#contactsList table').parentElement.clientWidth };`);
    assert.ok(m.n > 0, "a contact-form lead is listed");
    assert.equal(m.outside, 0, "text inside the card");
    assert.equal(m.sw, m.vw, "no sideways page scroll");
    assert.ok(m.sw2 <= m.cw2 + 1, `table card scrolls sideways (${m.sw2} > ${m.cw2})`);
  });
});

// B5 — rows from before this release.
test("T17d: stored rows with no followUpOn: one that arrived 3 days before the cutoff has no date, one that arrived on it is due on its arrival day; rows that already have the field are never changed", async () => {
  assert.equal(L.LEGACY_FOLLOW_UP_CUTOFF, "2026-11-14", "a literal day string, 14 days before the 2026-11-28 deploy");
  assert.match(fs.readFileSync(path.join(ROOT, "netlify/functions/_lib/leads.js"), "utf8"), /LEGACY_FOLLOW_UP_CUTOFF = "2026-11-14"/);
  const old = { id: "old-form", name: "Older Sender", email: "older.sender@example.com", message: "Hi", createdAt: "2026-11-11T17:00:00.000Z" };
  const onDay = { id: "cutoff-form", name: "Cutoff Sender", email: "cutoff.sender@example.com", message: "Hi", createdAt: "2026-11-14T17:00:00.000Z" };
  const after = { id: "after-form", name: "After Sender", email: "after.sender@example.com", message: "Hi", createdAt: "2026-11-20T17:00:00.000Z" };
  const keeps = { id: "keeps", name: "Has Field", email: "has.field@example.com", message: "Hi", createdAt: "2026-11-12T17:00:00.000Z", followUpOn: "2026-12-05" };
  const keepsNull = { id: "keeps-null", name: "Cleared Field", email: "cleared.field@example.com", message: "Hi", createdAt: "2026-11-20T17:00:00.000Z", followUpOn: null };
  const n = (row) => L.normalizeLead(row);
  assert.equal(n(old).followUpOn, null);
  assert.equal(n(onDay).followUpOn, "2026-11-14");
  assert.equal(n(after).followUpOn, "2026-11-20");
  assert.equal(n(keeps).followUpOn, "2026-12-05");
  assert.equal(n(keepsNull).followUpOn, null, "a stored null is a choice, never rewritten");
  const ctx = setup({ contacts: [old, onDay, keeps] });
  const before = JSON.stringify([...ctx.mem.db.contacts.values()]);
  const res = await ctx.c("GET", BASE, undefined, { view: "active" });
  assert.equal(JSON.stringify([...ctx.mem.db.contacts.values()]), before, "a list read never writes");
  assert.equal(res.body.leads.at(-1).id, "old-form", "the dateless old row sorts last in Active");
  assert.equal(res.body.leads.find((l) => l.id === "old-form").followUpOn, null);
});

test("T17e: a row named 'Test Person' or with the owner's email and no internal flag is never counted as due; an explicit internal:false still counts", async () => {
  const day = "2026-11-20T17:00:00.000Z";
  const rows = [
    { id: "t1", name: "Test Person", email: "someone@example.com", message: "x", createdAt: day },
    { id: "t2", name: "Matthew", email: "matthew.bailie+form@gmail.com", message: "x", createdAt: day },
    { id: "t3", name: "Real Sender", email: "real.sender@example.com", message: "x", createdAt: day },
    { id: "t4", name: "Test Named Sender", email: "named.sender@example.com", message: "x", createdAt: day, internal: false },
    { id: "t5", name: "Flagged", email: "flagged@example.com", message: "x", createdAt: day, internal: true },
  ];
  const by = Object.fromEntries(rows.map((r) => [r.id, L.normalizeLead(r)]));
  assert.deepEqual(["t1", "t2", "t3", "t4", "t5"].map((k) => by[k].internal), [true, true, false, false, true]);
  const ctx = setup({ contacts: rows });
  const res = await ctx.c("GET", BASE);
  assert.equal(res.body.due, 2, "only the real sender and the explicit internal:false row");
  // The same rule the weekly count uses.
  // Test-exclusion R6: these rows predate the release, so the stored-row rule keeps today's result.
  const { isStoredInternalLead } = require("../netlify/functions/_lib/internal-lead");
  assert.equal(isStoredInternalLead(rows[0]), true);
  assert.equal(isStoredInternalLead(rows[1]), true);
});

test("T17g: a stored contact named 'Test Person' with internal:false is included in the Home due count and the weekly real-lead count (constellation, campaign-leads, admin-metrics); the same name with no flag or internal:true is excluded from both", async () => {
  const day = "2026-11-20T17:00:00.000Z"; // Friday, America/Denver
  const counted = { id: "g-counted", name: "Test Person", email: "counted.person@example.com", message: "x", createdAt: day, internal: false };
  const noFlag = { id: "g-noflag", name: "Test Person", email: "noflag.person@example.com", message: "x", createdAt: day };
  const flagged = { id: "g-flagged", name: "Test Person", email: "flagged.person@example.com", message: "x", createdAt: day, internal: true };
  const contacts = [counted, noFlag, flagged];

  // Home due count (Leads).
  const leads = contacts.map((r) => L.normalizeLead(r));
  assert.deepEqual(leads.map((l) => [l.id, l.internal]), [["g-counted", false], ["g-noflag", true], ["g-flagged", true]]);
  assert.equal(L.dueCount(leads, "2026-11-20"), 1);
  const ctx = setup({ contacts });
  assert.equal((await ctx.c("GET", BASE)).body.due, 1, "Home due count includes only the explicit internal:false row");

  // Weekly real-lead count: constellation.leadRecords (admin-metrics and campaign-leads both go through this).
  const C = require("../netlify/functions/_lib/constellation");
  const recs = C.leadRecords({ contacts });
  assert.deepEqual(recs.map((r) => r.id).sort(), ["g-counted"], "constellation.leadRecords includes only internal:false");
  assert.equal(C.isInternal(counted), false);
  assert.equal(C.isInternal(noFlag), true);
  assert.equal(C.isInternal(flagged), true);

  const nowMs = Date.parse("2026-11-21T18:00:00.000Z");
  const cfg = C.loadConfig();

  // campaign-leads
  const CL = require("../netlify/functions/_lib/campaign-leads");
  const campaign = CL.buildCampaignReport({
    contacts, bookings: [], waitlist: [], customers: [], campaigns: [],
    config: cfg, nowMs, from: "2026-11-16", to: "2026-11-22",
    stripe: { configured: false, error: null },
  });
  assert.equal(campaign.totals.portalRealLeads, 1, "campaign-leads weekly count includes the explicit internal:false row");
  assert.equal(campaign.internal.realLeads, 2, "the no-flag and internal:true rows stay in the internal count");

  // admin-metrics: buildReport is the function admin-metrics.js calls (C.buildReport).
  const metrics = C.buildReport({
    period: "week", date: "2026-11-20", nowMs, config: cfg,
    contacts, bookings: [], waitlist: [], customers: [], machines: [], rentals: [], subs: [],
    stripe: { configured: false, error: null },
  });
  const real = metrics.rows.find((r) => r.id === "real_leads");
  assert.ok(real, "admin-metrics report has a Real leads row");
  assert.equal(real.value, 1, "admin-metrics weekly count includes the explicit internal:false row");

  // One shared helper: a stored flag of true or false wins; the name/email rule runs only when it is absent.
  const src = (f) => fs.readFileSync(path.join(ROOT, "netlify", "functions", f), "utf8");
  const helper = src("_lib/internal-lead.js");
  assert.match(helper, /function isStoredInternalLead/);
  assert.match(helper, /internal === false/);
  assert.match(src("_lib/leads.js"), /isStoredInternalLead/);
  assert.doesNotMatch(src("_lib/leads.js"), /function leadIsInternal/);
  assert.match(src("_lib/constellation.js"), /isStoredInternalLead/);
  assert.match(src("admin-metrics.js"), /require\("\.\/_lib\/constellation"\)/);
  assert.match(src("admin-metrics.js"), /C\.buildReport\(/);
  assert.match(src("_lib/campaign-leads.js"), /C\.leadRecords\(/);
  assert.match(src("_lib/campaign-leads.js"), /C\.isInternal\(/);
});

// Decision (j): Matthew's saved Home order is respected.
test("T17f: a saved Home order with the Leads card in third place keeps it in third; a saved order without it gets it first", { skip: SKIP }, async () => {
  await withPage(1280, { tab: null, mode: { layout: { "home-operations": ["active-chambers", "reserved-chambers", "leads-follow-up", "bookable-now"] } } }, async (pg) => {
    const keys = await pg.eval("return $$('[data-sortable=\"home-operations\"] [data-card-key]').map(e => e.dataset.cardKey);");
    assert.equal(keys.indexOf("leads-follow-up"), 2, keys.join());
  });
});

// Decision (p): a name-only edit on a lead that has its own rental request.
test("T6c: a name-only edit on Riley, who has his own rental request, saves", async () => {
  const ctx = setup({ contacts: [raw({ id: "riley", name: "Riley Brooks", email: "riley.brooks@example.com", phone: "801-555-0192" })],
    bookings: [{ id: "b-riley", firstName: "Riley", lastName: "Brooks", email: "riley.brooks@example.com", phone: "801-555-0192", createdAt: atOff(-2), status: "new" }] });
  const res = await ctx.c("PATCH", `${BASE}/riley`, { name: "Riley J. Brooks" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(ctx.mem.db.contacts.get("riley").name, "Riley J. Brooks");
});

// Strings changed after QA round 1.
test("T-QA1: history and tag strings from the Product Owner's rulings", async () => {
  assert.match(fs.readFileSync(path.join(ROOT, "admin-leads.js"), "utf8"), /Test or internal/);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "admin-leads.js"), "utf8"), /Internal \/ TEST/);
  assert.match(LX.renderLeadsPanel({ status: "ready", leads: [L.normalizeLead(raw({ id: "i1", name: "Test Person", internal: true }))], view: "active", today: today(), showTests: true }), /Test or internal/); // test-exclusion R10: shown behind the toggle
  const ctx = setup({ contacts: [raw({ id: "h1", name: "Hist Person", email: "hist.person@example.com", phone: "801-555-0150", status: "not_real", notRealReason: "spam" }), raw({ id: "h2", name: "Dated Person", phone: "801-555-0151", followUpOn: dayOff(3) })] });
  await ctx.c("PATCH", `${BASE}/h1`, { doNotContact: true });
  await ctx.c("PATCH", `${BASE}/h1`, { doNotContact: false });
  await ctx.c("POST", `${BASE}/h1/real`, {});
  await ctx.c("PATCH", `${BASE}/h2`, { followUpOn: dayOff(9) });
  await ctx.c("PATCH", `${BASE}/h2`, { followUpOn: "" });
  const t = (id) => ctx.mem.db.history.filter((e) => e.leadId === id).map((e) => e.text);
  assert.deepEqual(t("h1"), ["Marked Do not contact", "Contact allowed again", "Marked as a real lead again"]);
  assert.deepEqual(t("h2"), ["Follow-up set", "Follow-up cleared"]);
});

// Cosmetic notes (QA §3).
test("T-QA2: 'Fix n fields' links are underlined; long messages clamp with Show more; the converted detail shows the converted line once; an archive failure shows one error", { skip: SKIP }, async () => {
  await withPage(390, {}, async (pg) => {
    await pg.eval("document.querySelector('#contactsList [data-lead-act=\"add\"]').click();");
    await pg.waitFor("$('#leadForm')");
    await submit(pg, "leadForm");
    await pg.waitFor("$('#leadDrawer .notice.err a')");
    assert.match(await pg.eval("return getComputedStyle($('#leadDrawer .notice.err a')).textDecorationLine;"), /underline/);
  });
  await withPage(390, { kind: "long" }, async (pg) => {
    const m = await pg.eval(`const e = $('.lead-card[data-lead-id="lead-long"] .msg-text'); const b = e.parentElement.querySelector('[data-lead-act="more"]');
      return { lines: Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)), more: !!b, sw: document.scrollingElement.scrollWidth, vw: innerWidth };`);
    assert.ok(m.lines <= 3, `message is ${m.lines} lines`);
    assert.ok(m.more, "Show more");
    assert.equal(m.sw, m.vw);
    await pg.eval(`$('.lead-card[data-lead-id="lead-long"] [data-lead-act="more"]').click();`);
    const lines2 = await pg.eval(`const e = $('.lead-card[data-lead-id="lead-long"] .msg-text'); return e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight);`); assert.ok(lines2 > 4, `expands: ${lines2}`);
    const email = await pg.eval(`const a = $('.lead-card[data-lead-id="lead-long"] a[href^="mailto:"]'); const c = a.closest('.lead-card').getBoundingClientRect(); const r = a.getBoundingClientRect(); return c.right - r.right;`);
    assert.ok(email >= 8, `email has ${email}px right padding in the card`);
  });
  await withPage(390, { kind: "full", tab: null }, async (pg) => {
    await pg.eval("document.querySelector('.tab-btn[data-tab=\"contacts\"]').click(); $('[data-lead-view=\"converted\"]').click();");
    await pg.waitFor("_leadsUi.status === 'ready'");
    await pg.eval("await openLead('lead-drew');");
    const t = await pg.eval("return txt('#leadDrawer');");
    assert.equal((t.match(/Converted to booking/g) || []).length, 1, t.slice(0, 400));
  });
  await withPage(1280, {}, async (pg) => {
    await openDetail(pg, "lead-riley");
    await clickAct(pg, "archive");
    await pg.waitFor("$('#leadArchiveForm')");
    fx.mode.failWrites = true;
    await pg.eval("document.querySelector('#leadArchiveForm [name=\"reason\"]').click(); document.getElementById('leadArchiveForm').requestSubmit();");
    await pg.waitFor("txt('#leadDrawer').includes(\"Couldn't archive. Try again.\")");
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(!(await pg.eval("return txt('#leadToast');")).includes("Couldn't archive"), "the drawer error is not repeated as a toast");
  });
});

test("T-QA3: after a convert save the toast says the lead did not update when the server could not update it", { skip: SKIP }, async () => {
  await withPage(1280, {}, async (pg) => {
    await convertCustomerReady(pg);
    fx.mem.db.fail.putContactRecord = true;
    await pg.eval(fillRental("ch2", dayOff(3), dayOff(33)) + " f.querySelector('[name=\"monthlyRate\"]').value = '500'; f.requestSubmit();");
    await pg.waitFor("txt('#leadToast').includes('Rental saved. The lead did not update. Open the lead to check.')", 8000);
    assert.ok(!(await pg.eval("return txt('#leadToast');")).includes("Converted to booking"));
  });
});

test("T-NF2: screenshots come from local fixtures; outside requests are refused", () => {
  const src = fs.readFileSync(path.join(__dirname, "helpers", "leads-fixture.js"), "utf8");
  assert.match(src, /127\.0\.0\.1/);
  assert.match(src, /return "fail";/);
  assert.doesNotMatch(src, /netlify\.app|purebaric\.com/);
});

test("T-NF3: a thrown error gives a 500 with no 'stack' key", async () => {
  const mem = memStorage({ contacts: [raw({ id: "x" })] });
  mem.db.fail.listContactMessages = true;
  mem.db.fail.getContactRecord = true;
  const h = loadLeadHandlers(mem);
  for (const [m, p] of [["GET", BASE], ["GET", `${BASE}/x`], ["POST", `${BASE}/x/archive`]]) {
    const res = await call(h.contacts.handler, m, p, m === "GET" ? undefined : {});
    assert.equal(res.status, 500, `${m} ${p}`);
    assert.equal("stack" in res.body, false);
    assert.equal(res.body.error, "internal_error");
  }
});
