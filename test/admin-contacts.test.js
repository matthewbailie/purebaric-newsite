// Admin Contacts list: the authenticated GET endpoint and the HTML the portal
// renders from it. Auth, sort, field mapping, empty/malformed rows, omitted
// phone, and XSS escaping of name and message are all covered here.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const Module = require("module");
const {
  formatContactList,
  formatContactSubmitted,
  escapeHtml,
} = require("../admin-utils");

const FN = path.join(__dirname, "..", "netlify", "functions");

function loadWithStubs(handlerFile, stubs) {
  const resolved = {};
  for (const [rel, impl] of Object.entries(stubs)) resolved[path.join(FN, rel.endsWith(".js") ? rel : rel + ".js")] = impl;
  const orig = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (parent && parent.filename) {
      let full = path.resolve(path.dirname(parent.filename), req);
      if (!full.endsWith(".js") && !full.endsWith(".json")) full += ".js";
      if (resolved[full]) return resolved[full];
    }
    return orig.call(this, req, parent, ...rest);
  };
  try {
    const file = path.join(FN, handlerFile);
    delete require.cache[file];
    return require(file);
  } finally { Module._load = orig; }
}

const adminHelpers = (requireAuth) => ({
  requireAuth,
  parseBody: (e) => (e.body ? JSON.parse(e.body) : {}),
  parsePathSegments: (e, seg) => {
    const parts = String(e.path || "").split("/").filter(Boolean);
    const i = parts.indexOf(seg);
    return { id: i >= 0 ? parts[i + 1] || null : null, action: null };
  },
  json: (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
});
const adminOk = () => adminHelpers(async () => null);
const admin401 = () => adminHelpers(async () => ({ statusCode: 401, body: JSON.stringify({ error: "unauthorized" }) }));
const call = (handler, method, p, body) => handler({ httpMethod: method, path: p, body: body && JSON.stringify(body), queryStringParameters: {}, headers: {} }, {});
const load = (auth, rows) => loadWithStubs("admin-contacts.js", {
  "_lib/storage": { listContactMessages: async () => rows },
  "_lib/admin": auth,
});

const older = {
  id: "c-old",
  name: "Jordan Lee",
  email: "jordan@example.com",
  phone: "801-555-0100",
  topic: "Question about a rental",
  message: "Do you deliver to Provo?",
  createdAt: "2026-11-20T18:00:00.000Z",
  leadSource: { landingPath: "/pricing" },
  internal: false,
};
const newer = {
  id: "c-new",
  name: "Alex Test",
  email: "alex@test.example",
  phone: "  ",
  topic: "Other",
  message: "Just checking hours.",
  createdAt: "2026-11-27T20:15:00.000Z",
  leadSource: { landingPath: "/contact" },
  internal: true,
};

test("contacts: 401 without auth", async () => {
  const { handler } = load(admin401(), [newer]);
  const res = await call(handler, "GET", "/api/admin/contacts");
  assert.equal(res.statusCode, 401);
  assert.match(res.body, /unauthorized/);
});

// Leads (spec v4) replaced the #43 read-only list: GET now returns { leads, counts, due, today, updatedAt }.
// The full lifecycle is covered in test/leads-acceptance.test.js; these keep the #43 basics.
const loadFull = (rows) => loadWithStubs("admin-contacts.js", {
  "_lib/storage": {
    listContactMessages: async () => rows,
    listWaitlist: async () => [], listBookings: async () => [], listManualCustomers: async () => [], listRentals: async () => [],
    listPromoSuppressions: async () => [],
  },
  "_lib/admin": adminOk(),
});

test("contacts: field mapping, phone kept as text, message and source page carried", async () => {
  const { handler } = loadFull([older, newer]);
  const res = await call(handler, "GET", "/api/admin/contacts");
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Cache-Control"], "no-store");
  const body = JSON.parse(res.body);
  assert.ok(Array.isArray(body.leads));
  assert.deepEqual(body.leads.map((c) => c.id).sort(), ["c-new", "c-old"]);
  const first = body.leads.find((c) => c.id === "c-new");
  const second = body.leads.find((c) => c.id === "c-old");
  assert.equal(first.name, "Alex Test");
  assert.equal(first.email, "alex@test.example");
  assert.equal(first.phone, "", "blank phone stays empty");
  assert.equal(first.messages[0].text, "Just checking hours.");
  assert.equal(first.firstContactAt, "2026-11-27T20:15:00.000Z");
  assert.equal(first.sourcePage, "/contact");
  assert.equal(first.internal, true);
  assert.equal(second.phone, "801-555-0100");
  assert.equal(second.sourcePage, "/pricing");
  assert.equal(second.topic, "Question about a rental");
  assert.equal(second.internal, false);
  assert.equal(second.origin, "form");
});

test("contacts: empty list", async () => {
  const { handler } = loadFull([]);
  const res = await call(handler, "GET", "/api/admin/contacts");
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.deepEqual(body.leads, []);
  assert.deepEqual(body.counts, { active: 0, archived: 0, converted: 0, not_real: 0 });
  assert.equal(body.due, 0);
});

test("contacts: malformed or missing records are skipped or tolerated", async () => {
  const { handler } = loadFull([
    null,
    "bad",
    { id: "no-date", name: "Sam", email: "sam@example.com", message: "Hi", leadSource: null },
    { id: "c-ok", name: "Pat", email: "pat@example.com", message: "Hello", createdAt: "2026-11-21T12:00:00.000Z" },
    undefined,
  ]);
  const res = await call(handler, "GET", "/api/admin/contacts");
  assert.equal(res.statusCode, 200);
  const { leads } = JSON.parse(res.body);
  assert.deepEqual(leads.map((c) => c.id).sort(), ["c-ok", "no-date"]);
  const undated = leads.find((c) => c.id === "no-date");
  assert.equal(undated.firstContactAt, "");
  assert.equal(undated.sourcePage, "");
  assert.equal(undated.followUpOn, null);
});

test("contacts: unknown methods are refused", async () => {
  const { handler } = loadFull([newer]);
  for (const [method, p] of [
    ["PUT", "/api/admin/contacts"],
    ["DELETE", "/api/admin/contacts"],
    ["PATCH", "/api/admin/contacts"],
  ]) {
    const res = await call(handler, method, p, { name: "x" });
    assert.equal(res.statusCode, 405, `${method} ${p}`);
  }
});

test("formatContactSubmitted: America/Denver, and empty when the timestamp is missing", () => {
  // 18:26 UTC on 24 Nov 2026 is 11:26 AM MST (UTC-7).
  assert.equal(formatContactSubmitted("2026-11-24T18:26:00.000Z"), "Nov 24, 2026, 11:26 AM MT");
  assert.equal(formatContactSubmitted(""), "");
  assert.equal(formatContactSubmitted("not-a-date"), "");
});

test("formatContactList: empty state", () => {
  const html = formatContactList([]);
  assert.match(html, /empty-state/);
  assert.match(html, /No leads yet\./);
  assert.doesNotMatch(html, /No contact messages yet/);
  assert.doesNotMatch(html, /<table/);
});

test("formatContactList: escapes name and message, omits phone when absent, shows TEST and source page", () => {
  const html = formatContactList([
    {
      id: "c-xss",
      name: `<script>alert("xss")</script>`,
      email: "safe@example.com",
      message: `Hello <img src=x onerror="alert(1)"> & "quotes"`,
      createdAt: "2026-11-27T20:15:00.000Z",
      sourcePage: "/contact?q=<bad>",
      topic: "Other",
      internal: true,
    },
    {
      id: "c-phone",
      name: "Jordan Lee",
      email: "jordan@example.com",
      phone: "801-555-0100",
      message: "Do you deliver to Provo?",
      createdAt: "2026-11-20T18:00:00.000Z",
      sourcePage: "/pricing",
      topic: "Question about a rental",
      internal: false,
    },
  ]);
  assert.match(html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /Hello &lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; &amp; &quot;quotes&quot;/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /Internal \/ TEST/);
  assert.match(html, /\/contact\?q=&lt;bad&gt;/);
  assert.match(html, /801-555-0100/);
  assert.match(html, /jordan@example.com/);
  const xssRow = html.split("<tr").find((r) => r.includes("safe@example.com")) || "";
  assert.ok(xssRow, "xss contact row is present");
  assert.doesNotMatch(xssRow, /801-555-0100/);
  assert.match(html, /Nov 27, 2026, 1:15 PM MT/);
  assert.match(html, />Source page</);
  assert.match(html, />Received</);
  assert.match(html, />Contact</);
  assert.match(html, />Message</);
  assert.equal(escapeHtml(`<a href="x">`), "&lt;a href=&quot;x&quot;&gt;");
});

test("formatContactList: valid email and phone become mailto and tel links; visible text is unchanged", () => {
  const html = formatContactList([{
    id: "c-phone",
    name: "Jordan Lee",
    email: "jordan@example.com",
    phone: "801-555-0100",
    message: "Do you deliver to Provo?",
    createdAt: "2026-11-20T18:00:00.000Z",
    sourcePage: "/pricing",
  }]);
  assert.match(html, /<a class="contacts-link" href="mailto:jordan@example.com">jordan@example.com<\/a>/);
  assert.match(html, /<a class="contacts-link" href="tel:8015550100">801-555-0100<\/a>/);
  assert.match(html, /class="contacts-received"/);
  assert.doesNotMatch(html, /style="white-space:nowrap"/);
});

test("formatContactList: invalid email or phone stays plain escaped text, with no href", () => {
  const html = formatContactList([{
    id: "c-bad",
    name: "Sam",
    email: 'javascript:alert(1)@evil.com',
    phone: 'javascript:alert(1)',
    message: "Hi",
    createdAt: "2026-11-20T18:00:00.000Z",
  }]);
  assert.doesNotMatch(html, /href\s*=/i);
  assert.doesNotMatch(html, /mailto:/i);
  assert.doesNotMatch(html, /tel:/i);
  assert.match(html, /javascript:alert\(1\)@evil.com/);
  assert.match(html, /javascript:alert\(1\)/);
});

test("formatContactList: quote or javascript: in email or phone cannot inject an href", () => {
  const html = formatContactList([{
    id: "c-inj",
    name: "Pat",
    email: 'foo@bar.com" onclick="alert(1)',
    phone: '+18015550100" onclick="alert(1)',
    message: "Hi",
    createdAt: "2026-11-20T18:00:00.000Z",
  }]);
  assert.doesNotMatch(html, /href\s*=/i);
  assert.doesNotMatch(html, /mailto:/i);
  assert.doesNotMatch(html, /tel:/i);
  assert.doesNotMatch(html, /onclick="/);
  assert.match(html, /foo@bar.com&quot; onclick=&quot;alert\(1\)/);
  assert.match(html, /\+18015550100&quot; onclick=&quot;alert\(1\)/);
});

test("admin Leads labels: nav and heading read Leads, empty state is exact, no helper line", () => {
  const { readFileSync } = require("node:fs");
  const { join } = require("node:path");
  const html = readFileSync(join(__dirname, "..", "admin.html"), "utf8");
  assert.match(html, /data-tab="contacts" data-title="Leads"><span class="tab-label">Leads<\/span>/);
  assert.match(html, /data-panel="contacts"/);
  const start = html.indexOf('data-panel="contacts"');
  const panel = html.slice(start, html.indexOf("</section>", start) + 10);
  assert.match(panel, /<h2>Leads<\/h2>/);
  assert.doesNotMatch(panel, /Contacts/);
  assert.doesNotMatch(panel, /<p /);
  assert.doesNotMatch(panel, /renter-line/);
  assert.match(html, /@media \(min-width: 640px\)/);
  assert.match(html, /a\.contacts-link/);
  assert.match(html, /text-decoration: underline/);
});

test("formatContactList: missing fields do not throw and leave empty cells", () => {
  const html = formatContactList([{ id: "bare" }]);
  assert.match(html, /data-table/);
  assert.doesNotMatch(html, /undefined/);
  assert.doesNotMatch(html, /null/);
  assert.doesNotMatch(html, /Internal \/ TEST/);
});
