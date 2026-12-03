const { listRentals, createRental, updateRental, findRentalConflict, listBookings, updateBooking, store, STORES, getRental, getContactRecord, putContactRecord, appendLeadHistory } = require("./_lib/storage");
const leads = require("./_lib/leads");

// Leads R10: a rental saved from "Convert to booking" carries sourceLeadId; the lead moves to Converted.
async function convertSourceLead(leadId, rentalId) {
  const row = await getContactRecord(leadId);
  if (!row) return false;
  const { lead } = leads.markConverted(row, rentalId);
  await putContactRecord(lead);
  try { await appendLeadHistory(leadId, { text: "Converted to booking" }); } catch (err) { console.error("lead history", err && err.message); }
  return true;
}
// Cancelling or deleting that rental returns the lead to its prior state ("Returned to Active", T10f).
async function returnSourceLead(rental) {
  if (!rental || !rental.sourceLeadId) return false;
  try {
    const row = await getContactRecord(rental.sourceLeadId);
    const back = row && leads.revertConversion(row, rental.id);
    if (!back) return false;
    await putContactRecord(back);
    try { await appendLeadHistory(rental.sourceLeadId, { text: "Returned to Active" }); } catch (err) { console.error("lead history", err && err.message); }
    return true;
  } catch (err) {
    console.error("lead return failed", err && err.message);
    return false;
  }
}
const { requireAuth, parseBody, parsePathSegments, json, adminEmail } = require("./_lib/admin");
const capture = require("./_lib/goals-capture");
const { isStale, runBillingSync } = require("./_lib/stripe-billing-job");

function buildRenter(body) {
  return {
    name: (body["renter-name"] || body.renterName || "").trim(),
    email: (body["renter-email"] || body.renterEmail || "").trim(),
    phone: (body["renter-phone"] || body.renterPhone || "").trim(),
    address: {
      street: (body["renter-street"] || "").trim(),
      city: (body["renter-city"] || "").trim(),
      state: (body["renter-state"] || "").trim(),
      zip: (body["renter-zip"] || "").trim(),
    },
  };
}

// Weekly billing is an admin-only, custom-arranged rate — never offered on
// the public site (book.html only ever sends/knows about monthly pricing).
// monthlyRate holds the dollar amount either way; rateType says which period
// it's per. Unrecognized/missing values default to "monthly" for backward
// compatibility with every rental created before this field existed.
function cleanRateType(value) {
  return value === "weekly" ? "weekly" : "monthly";
}

// "Historical rental": a past rental recorded after the fact. Only a flag on the
// record (it unlocks every chamber/machine in the admin form); it changes no
// server-side rules, so date conflicts on a unit are still detected.
const { cleanRentalType, cleanBusinessName } = require("./_lib/rental-type");

function cleanHistorical(value) {
  return value === true || value === "true" || value === "on";
}

function buildPaymentPatch(body, patch) {
  if (body.paymentStatus && ["unpaid", "partial", "paid", "refunded"].includes(body.paymentStatus)) {
    patch.paymentStatus = body.paymentStatus;
  }
  if (typeof body.paidAmount !== "undefined") patch.paidAmount = Number(body.paidAmount) || 0;
  if (typeof body.paymentMethod === "string") patch.paymentMethod = body.paymentMethod;
  if (typeof body.paymentDate === "string") patch.paymentDate = body.paymentDate || null;
}

exports.handler = async (event, context) => {
  const authErr = await requireAuth(event, context);
  if (authErr) return authErr;

  const { id } = parsePathSegments(event, "rentals");
  const method = event.httpMethod;
  const q = event.queryStringParameters || {};

  try {
    if (method === "GET" && !id) {
      // Stripe is the source of truth for billing dates and rates. If the scheduled check hasn't run
      // in the last half hour, bring rentals in line with Stripe before listing them.
      try {
        if (await isStale()) await runBillingSync({ budgetMs: 4000 });
      } catch (err) { console.error("billing sync before list failed", err.message); }
      const rentals = await listRentals({
        chamberId: q.chamberId || undefined,
        status: q.status || undefined,
      });
      return json(200, { rentals });
    }

    if (method === "POST" && !id) {
      const body = parseBody(event);
      if (!body.chamberId || !body.startDate || !body.endDate) {
        return json(400, { error: "chamberId, startDate, endDate required" });
      }
      if (body.startDate > body.endDate) {
        return json(400, { error: "startDate must be <= endDate" });
      }

      const machineId = body.machineId || null;

      // Conflict detection (chamber double-book, then the specific machine),
      // unless the caller explicitly overrides.
      if (!body.overrideConflict) {
        const chamberConflict = await findRentalConflict({
          chamberId: body.chamberId,
          startDate: body.startDate,
          endDate: body.endDate,
        });
        if (chamberConflict) {
          return json(409, {
            error: "rental_conflict",
            message: `Chamber already booked ${chamberConflict.startDate} → ${chamberConflict.endDate} by ${chamberConflict.renter?.name || "another renter"}`,
            conflict: chamberConflict,
          });
        }
        if (machineId) {
          const machineConflict = await findRentalConflict({
            machineId,
            startDate: body.startDate,
            endDate: body.endDate,
          });
          if (machineConflict) {
            return json(409, {
              error: "machine_conflict",
              message: `That machine is already assigned ${machineConflict.startDate} → ${machineConflict.endDate} (${machineConflict.renter?.name || "another rental"}). Pick a different machine.`,
              conflict: machineConflict,
            });
          }
        }
      }

      const rentalData = {
        chamberId: body.chamberId,
        machineId,
        startDate: body.startDate,
        endDate: body.endDate,
        monthlyRate: Number(body.monthlyRate) || 0,
        rateType: cleanRateType(body.rateType),
        renter: buildRenter(body),
        notes: body.notes || "",
        historical: cleanHistorical(body.historical),
        rentalType: cleanRentalType(body.rentalType),
        businessName: cleanRentalType(body.rentalType) === "business" ? cleanBusinessName(body.businessName) : "",
      };
      const sourceLeadId = typeof body.sourceLeadId === "string" && body.sourceLeadId.trim() ? body.sourceLeadId.trim().slice(0, 80) : null;
      if (sourceLeadId) rentalData.sourceLeadId = sourceLeadId;
      buildPaymentPatch(body, rentalData);
      const rental = await createRental(rentalData);
      let convertedLeadId = null;
      if (sourceLeadId) {
        try { if (await convertSourceLead(sourceLeadId, rental.id)) convertedLeadId = sourceLeadId; } catch (err) { console.error("lead convert failed", err && err.message); }
      }

      // Auto-link the originating request so a fulfilled booking doesn't linger
      // in the "Rental requests" queue when the rental is created directly (not
      // via the request's "→ Rental" button). Only when exactly one still-open
      // booking matches the renter email (mirrors the reconcile-by-email
      // fallback in admin-bookings). The explicit convert flow still PATCHes the
      // booking itself, which is where GA4 conversion analytics fire.
      let linkedBookingId = null;
      const renterEmail = rentalData.renter.email.trim().toLowerCase();
      if (renterEmail) {
        const open = ["new", "contacted", "approved"];
        const matches = (await listBookings()).filter(
          (b) => open.includes(b.status) && (b.email || "").trim().toLowerCase() === renterEmail
        );
        if (matches.length === 1) {
          await updateBooking(matches[0].id, { status: "converted", convertedRentalId: rental.id });
          linkedBookingId = matches[0].id;
        }
      }
      return json(201, { rental, linkedBookingId, convertedLeadId });
    }

    if (method === "PATCH" && id) {
      const body = parseBody(event);
      // Goals R28: Log check-in / Their answer / Undo. Handled alone (no other fields change) with an audit entry.
      if (body.checkIn || body.undoCheckIn || typeof body.renewal !== "undefined") {
        const rental = await getRental(id).catch(() => null);
        if (!rental) return json(404, { error: "not_found" });
        const by = (await adminEmail(event, context).catch(() => null)) || "Owner";
        const nowMs = Date.now();
        let next = rental, checkIn = null;
        if (body.undoCheckIn) {
          const r = capture.undoCheckIn(next, String(body.undoCheckIn), { nowMs, by });
          if (r.error) return json(404, { error: "check_in_not_found" });
          next = r.rental;
        }
        if (body.checkIn) {
          const r = capture.applyCheckIn(next, body.checkIn, { nowMs, by });
          if (r.error === "date") return json(400, { error: "check_in_date", message: "Pick a date in the last 60 days." });
          if (r.error) return json(400, { error: "check_in_how" });
          next = r.rental; checkIn = r.checkIn;
        }
        if (typeof body.renewal !== "undefined") {
          const r = body.renewal && body.renewal.restore !== undefined
            ? capture.applyRenewal(next, null, { nowMs, by, restore: body.renewal.restore })
            : capture.applyRenewal(next, body.renewal && body.renewal.answer, { nowMs, by });
          if (r.error) return json(400, { error: "renewal_answer" });
          next = r.rental;
        }
        const updated = await updateRental(id, { checkIns: next.checkIns || [], renewal: next.renewal === undefined ? null : next.renewal, audit: next.audit });
        if (!updated) return json(404, { error: "not_found" });
        return json(200, { rental: updated, checkIn });
      }
      const patch = {};
      if (body.status && ["scheduled", "active", "completed", "cancelled"].includes(body.status)) {
        patch.status = body.status;
      }
      if (body.startDate) patch.startDate = body.startDate;
      if (body.endDate) patch.endDate = body.endDate;
      if (typeof body.monthlyRate !== "undefined") patch.monthlyRate = Number(body.monthlyRate) || 0;
      if (typeof body.rateType !== "undefined") patch.rateType = cleanRateType(body.rateType);
      if (typeof body.notes === "string") patch.notes = body.notes;
      if (typeof body.historical !== "undefined") patch.historical = cleanHistorical(body.historical);
      if (typeof body.rentalType !== "undefined") {
        patch.rentalType = cleanRentalType(body.rentalType);
        patch.businessName = patch.rentalType === "business" ? cleanBusinessName(body.businessName) : "";
      }
      if (typeof body.chamberId === "string") patch.chamberId = body.chamberId;
      if (typeof body.machineId !== "undefined") patch.machineId = body.machineId || null;
      if (body.renterName || body.renterEmail || body.renterPhone || body["renter-name"]) {
        patch.renter = buildRenter(body);
      }
      buildPaymentPatch(body, patch);

      // Conflict detection on date / chamber / machine changes
      if ((patch.startDate || patch.endDate || patch.chamberId || typeof body.machineId !== "undefined") && !body.overrideConflict) {
        const merged = { ...(await listRentals()).find((r) => r.id === id), ...patch };
        if (merged.chamberId && merged.startDate && merged.endDate) {
          const conflict = await findRentalConflict({
            chamberId: merged.chamberId,
            startDate: merged.startDate,
            endDate: merged.endDate,
            excludeRentalId: id,
          });
          if (conflict) {
            return json(409, {
              error: "rental_conflict",
              message: `Conflict with existing rental ${conflict.startDate} → ${conflict.endDate} (${conflict.renter?.name || ", "})`,
              conflict,
            });
          }
          if (merged.machineId) {
            const machineConflict = await findRentalConflict({
              machineId: merged.machineId,
              startDate: merged.startDate,
              endDate: merged.endDate,
              excludeRentalId: id,
            });
            if (machineConflict) {
              return json(409, {
                error: "machine_conflict",
                message: `That machine is already assigned ${machineConflict.startDate} → ${machineConflict.endDate} (${machineConflict.renter?.name || "another rental"}). Pick a different machine.`,
              });
            }
          }
        }
      }

      const updated = await updateRental(id, patch);
      if (!updated) return json(404, { error: "not_found" });
      if (patch.status === "cancelled") await returnSourceLead(updated);
      return json(200, { rental: updated });
    }

    if (method === "DELETE" && id) {
      // ?hard=true permanently removes the rental from storage (lost forever).
      // Without the flag, sets status to "cancelled" so it stays in history.
      if (q.hard === "true") {
        const before = await getRental(id).catch(() => null);
        await store(STORES.rentals).delete(id);
        await returnSourceLead(before);
        return json(200, { ok: true, deleted: id });
      }
      const updated = await updateRental(id, { status: "cancelled" });
      if (!updated) return json(404, { error: "not_found" });
      await returnSourceLead(updated);
      return json(200, { rental: updated });
    }

    return json(405, { error: "method_not_allowed" });
  } catch (err) {
    console.error("admin-rentals error", err);
    return json(500, { error: err.message || "internal_error", stack: err.stack });
  }
};
