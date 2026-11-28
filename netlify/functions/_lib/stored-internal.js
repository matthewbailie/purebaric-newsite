// Read-only TEST/internal detection for already-stored rows (bookings, waitlist,
// contacts). The rule lives in one place: _lib/internal-lead.js (T17g).
"use strict";

const { isStoredInternalLead } = require("./internal-lead");

module.exports = { isStoredInternalLead };
