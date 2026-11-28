// TEST and internal entries are excluded from real-lead counts and from every
// analytics send. Internal = the browser flag (?internal=1 → pb_internal, sent
// as pb_internal=1 with the form), a name with the word "test", an email whose
// local part has a "test" token, or the owner's own address (any gmail dot/+tag
// form). Mirrors isInternalLead() in /pb-metrics.js.
function isInternalLead({ name = "", firstName = "", lastName = "", email = "", flag = "" } = {}) {
  if (String(flag) === "1") return true;
  const fullName = [name, firstName, lastName].filter(Boolean).join(" ");
  if (/\btest\b/i.test(fullName)) return true;
  const e = String(email || "").trim().toLowerCase();
  if (!e) return false;
  const [local, domain] = e.split("@");
  if (domain === "gmail.com" && local.split("+")[0].replace(/\./g, "") === "matthewbailie") return true;
  return /(^|[._+\-])test([._+\-]|\d|$)/.test(local || "");
}

// An explicit stored `internal` flag (true or false) wins in every count (Leads
// Home due, weekly real-lead counts in constellation / campaign-leads /
// admin-metrics). The name/email rule above runs only when the flag is absent
// (T17g). Read-only: never writes the result back.
function isStoredInternalLead(rec = {}) {
  if (rec.internal === true) return true;
  if (rec.internal === false) return false;
  return isInternalLead({
    name: rec.name || "",
    firstName: rec.firstName || "",
    lastName: rec.lastName || "",
    email: rec.email || "",
  });
}

module.exports = { isInternalLead, isStoredInternalLead };
