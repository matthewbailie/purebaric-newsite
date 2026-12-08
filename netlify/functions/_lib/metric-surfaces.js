// Registry of every portal file that reads bookings, waitlist, contacts (leads), customers, reviews or
// the promotions list (test-exclusion spec R7). test/test-exclusion.test.js fails the build when a file
// under admin*, dashboard* or netlify/functions/_lib reads one of those stores and is not listed here,
// and when a "metric" file stops reading the one test-record rule (isStoredInternalLead, directly or
// through the named helper). Add a new count or chart here first, with the helper it reads.
//
//   metric  = shows Matthew a number, rate or position; must leave test records out
//   list    = shows rows (test rows stay visible with their "Internal / TEST" tag; Phase B R10 hides them)
//   write   = creates/edits records, sends mail, or syncs Stripe; no count
"use strict";

const METRIC_SURFACES = [
  // ── Metrics (every one reads isStoredInternalLead) ──
  { file: "admin.html", kind: "metric", fns: ["updateStats (Home cards via PurebaricAdminUtils.homeCounts)", "renderWaitlist (queue position via waitlistQueue)", "renderDashboard (PurebaricMetrics.overview)", "renderBookings (unfinishedStep1Leads)", "loadPromoList (Promotions list count, rows and Copy all emails via PurebaricAdminUtils.realPromoSubscribers / promoCount)"], rule: "homeCounts" },
  { file: "admin-utils.js", kind: "metric", fns: ["homeCounts", "waitlistQueue", "unfinishedStep1Leads", "promoCount", "realPromoSubscribers", "isStoredInternalLead"], rule: "isStoredInternalLead" },
  { file: "dashboard-metrics.js", kind: "metric", fns: ["overview().conversion (Request to rental, 90 days)"], rule: "isTestRecord" },
  { file: "admin-leads.js", kind: "metric", fns: ["counts (Leads view tabs)", "dueCount (Home: Leads to follow up)"], rule: "!l.internal" },
  { file: "netlify/functions/_lib/leads.js", kind: "metric", fns: ["normalizeLead().internal", "viewCounts", "dueCount"], rule: "isStoredInternalLead" },
  { file: "netlify/functions/admin-contacts.js", kind: "metric", fns: ["GET counts/due (L.viewCounts, L.dueCount)"], rule: "viewCounts" },
  { file: "netlify/functions/_lib/constellation.js", kind: "metric", fns: ["leadRecords", "buildReport (internalFree)", "weeklyRealLeadCount"], rule: "isStoredInternalLead" },
  { file: "netlify/functions/_lib/campaign-leads.js", kind: "metric", fns: ["buildCampaignReport"], rule: "isInternal" },
  { file: "netlify/functions/_lib/okr-tree.js", kind: "metric", fns: ["buildTree", "firstTouchLeads"], rule: "leadRecords" },
  { file: "netlify/functions/admin-metrics.js", kind: "metric", fns: ["handler → constellation.buildReport, okr-tree.buildTree"], rule: "buildReport" },
  { file: "netlify/functions/admin-campaign-leads.js", kind: "metric", fns: ["handler → campaign-leads.buildCampaignReport"], rule: "buildCampaignReport" },
  { file: "netlify/functions/_lib/delivery.js", kind: "metric", fns: ["bookingHolds (delivery capacity)"], rule: "isStoredInternalLead" },

  // ── Lists (rows shown with a tag; hidden by default in Phase B, R10) ──
  { file: "netlify/functions/admin-reviews.js", kind: "list", why: "Reviews list; the Pending reviews count is admin-utils homeCounts." },
  { file: "netlify/functions/admin-promo-list.js", kind: "list", why: "Promotions list rows; promo-join stores internal (R4). The count and the copied emails are computed in the portal (admin.html loadPromoList via admin-utils promoCount / realPromoSubscribers, registered above)." },
  { file: "netlify/functions/admin-customers.js", kind: "list", why: "Customer cards are made by Matthew (Won't, lifecycle.md section 3)." },
  { file: "dashboard-charts.js", kind: "list", why: "Draws the series dashboard-metrics.js computes (rentals only)." },

  // ── Writes, mail, Stripe, helpers (no count) ──
  { file: "netlify/functions/admin-bookings.js", kind: "write", why: "Request CRUD; R11 refuses converting a test request." },
  { file: "netlify/functions/admin-waitlist.js", kind: "write", why: "Waitlist CRUD; R11 refuses converting a test entry." },
  { file: "netlify/functions/admin-rentals.js", kind: "write", why: "Rental CRUD; R11 refuses a rental from a test source; auto-link skips test requests." },
  { file: "netlify/functions/admin-stripe-cancel.js", kind: "write", why: "Stripe cancel for a customer." },
  { file: "netlify/functions/_lib/admin.js", kind: "write", why: "Auth and JSON helpers." },
  { file: "netlify/functions/_lib/customer-key.js", kind: "write", why: "Customer matching key." },
  { file: "netlify/functions/_lib/customers.js", kind: "write", why: "Customer card helpers." },
  { file: "netlify/functions/_lib/email.js", kind: "write", why: "Notification emails (tests still email Matthew, labelled)." },
  { file: "netlify/functions/_lib/notifications.js", kind: "write", why: "Notification routing settings." },
  { file: "netlify/functions/_lib/promo.js", kind: "write", why: "Promo-code rules." },
  { file: "netlify/functions/_lib/storage.js", kind: "write", why: "Blobs reads and writes." },
  { file: "netlify/functions/_lib/stripe-billing.js", kind: "write", why: "Stripe billing sync." },
  { file: "netlify/functions/_lib/stripe-sync.js", kind: "write", why: "Stripe sync." },
  { file: "netlify/functions/_lib/ga-traffic.js", kind: "write", why: "GA4 reads; R8 filters live in withTestExclusion." },
  { file: "netlify/functions/_lib/internal-lead.js", kind: "write", why: "The rule itself." },
  { file: "netlify/functions/_lib/stored-internal.js", kind: "write", why: "Re-export of the rule." },
  { file: "netlify/functions/_lib/lead-source.js", kind: "write", why: "Write-path marker (leadSourceFields)." },
  { file: "netlify/functions/_lib/metric-surfaces.js", kind: "write", why: "This registry." },
];

module.exports = { METRIC_SURFACES };
