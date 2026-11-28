// Read-only list of contact-form submissions (the `contacts` Blobs store).
// Same admin auth as the other lists. No writes, no public route.
const { listContactMessages } = require("./_lib/storage");
const { requireAuth, json } = require("./_lib/admin");

function mapContact(row) {
  if (!row || typeof row !== "object") return null;
  const phone = String(row.phone || "").trim();
  const landing = (row.leadSource && row.leadSource.landingPath) || row.sourcePage || "";
  const out = {
    id: row.id ? String(row.id) : "",
    name: String(row.name || ""),
    email: String(row.email || ""),
    message: String(row.message || ""),
    createdAt: row.createdAt ? String(row.createdAt) : "",
    sourcePage: String(landing || ""),
    topic: String(row.topic || ""),
    internal: !!row.internal,
  };
  if (phone) out.phone = phone;
  return out;
}

function normalizeContactList(rows) {
  const list = Array.isArray(rows) ? rows.map(mapContact).filter(Boolean) : [];
  return list.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

exports.handler = async (event, context) => {
  const authErr = await requireAuth(event, context);
  if (authErr) return authErr;

  const method = event.httpMethod;
  try {
    if (method === "GET") {
      const contacts = normalizeContactList(await listContactMessages());
      return json(200, { contacts });
    }
    return json(405, { error: "method_not_allowed" });
  } catch (err) {
    console.error("admin-contacts error", err);
    return json(500, { error: err.message || "internal_error", stack: err.stack });
  }
};

exports.mapContact = mapContact;
exports.normalizeContactList = normalizeContactList;
