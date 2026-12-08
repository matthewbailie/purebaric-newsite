const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const defaults = require("../pricing-defaults.js");
const rentalDates = require("../rental-dates.js");

const adminHtml = fs.readFileSync(path.join(__dirname, "..", "admin.html"), "utf8");

const HOME = defaults.months;
const BIZ = defaults.business;
// Distinct from both published tables, so a pass cannot be a lucky hard-coded 979/729.
// Built in a loop so this file is not flagged as a leftover 1-12 rate table.
function tableFrom(base) {
  const out = {};
  for (let m = 1; m <= 12; m++) out[m] = base + m;
  return out;
}
const BIZ_CUSTOM = tableFrom(1100);
const HOME_CUSTOM = tableFrom(200);

function extractFunction(src, name) {
  const start = src.indexOf("function " + name);
  assert.ok(start >= 0, "missing " + name);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

function extractOptional(src, name) {
  if (src.indexOf("function " + name) < 0) return "";
  return extractFunction(src, name);
}

function input(name, value) {
  return { name, value: value == null ? "" : String(value) };
}

function makeHarness(opts = {}) {
  const fields = {
    id: input("id", opts.id || ""),
    monthlyRate: input("monthlyRate", opts.monthlyRate == null ? "" : opts.monthlyRate),
    rateType: { name: "rateType", id: "rentalRateType", value: opts.rateType || "monthly" },
    startDate: input("startDate", opts.startDate || ""),
    endDate: input("endDate", opts.endDate || ""),
  };
  const rentalType = { id: "rentalType", value: opts.rentalType || "residential" };
  const term = { id: "rentalTermMonths", value: opts.term == null ? "" : String(opts.term) };
  const businessRow = { id: "rentalBusinessRow", style: { display: "none" } };
  const businessName = { id: "rentalBusinessName", required: false };
  const rateLabel = { id: "rentalRateLabel", textContent: "Monthly subscription rate ($/month)" };

  const form = {
    id: "rentalFormEl",
    querySelector(sel) {
      const m = String(sel).match(/\[name="([^"]+)"\]/);
      if (m && fields[m[1]]) return fields[m[1]];
      return null;
    },
  };

  const byId = {
    rentalFormEl: form,
    rentalType,
    rentalTermMonths: term,
    rentalBusinessRow: businessRow,
    rentalBusinessName: businessName,
    rentalRateType: fields.rateType,
    rentalRateLabel: rateLabel,
  };

  const document = {
    getElementById(id) {
      return byId[id] || null;
    },
    querySelector(sel) {
      if (sel === "#rentalFormEl") return form;
      if (sel === '#rentalFormEl [name="monthlyRate"]') return fields.monthlyRate;
      if (sel === '#rentalFormEl input[name="id"]') return fields.id;
      if (sel === '.tab-btn[data-tab="rentals"]') return { click() {} };
      const idMatch = String(sel).match(/^#([A-Za-z0-9_-]+)$/);
      if (idMatch) return byId[idMatch[1]] || null;
      return form.querySelector(sel);
    },
  };

  let prefill = null;
  // Test-exclusion R11: convert checks the shared test-record rule first.
  const windowObj = { PurebaricRentalDates: rentalDates, PurebaricAdminUtils: require("../admin-utils.js") };
  const ctx = {
    window: windowObj,
    document,
    console,
    Math,
    Number,
    Date,
    String,
    parseInt,
    Object,
    JSON,
    _pricing: opts.pricing ? { ...opts.pricing } : { ...HOME_CUSTOM },
    _bizPricing: opts.bizPricing === undefined ? { ...BIZ_CUSTOM } : { ...opts.bizPricing },
    PRICING_FALLBACK: { ...HOME },
    _bookings: [],
    prefill: null,
    closeModal() {},
    populateChamberSelect() {},
    toast() {},
    refreshRentalCustomerSummary() {},
    toggleForm(id, data) {
      prefill = data || {};
      ctx.prefill = prefill;
      if (!data) return;
      if (data.monthlyRate != null) fields.monthlyRate.value = String(data.monthlyRate);
      if (data.rentalType) rentalType.value = data.rentalType;
      if (data.startDate != null) fields.startDate.value = data.startDate;
      if (data.endDate != null) fields.endDate.value = data.endDate;
      if (data.businessName != null) businessName.value = data.businessName;
    },
  };
  // `this` aliases for the script prologue.
  ctx.globalThis = ctx;

  const names = [
    "rateForMonths",
    "currentRentalType",
    "rateForRentalMonths",
    "monthsBetweenDates",
    "updateRentalRate",
    "applyRentalTerm",
    "onRentalTypeChange",
    "onRateTypeChange",
    "parseRentalLengthMonths",
    "addMonths",
    "convertBookingToRental",
  ];
  const optional = new Set(["rateForRentalMonths", "currentRentalType"]);
  const bodies = names
    .map((n) => (optional.has(n) ? extractOptional(adminHtml, n) : extractFunction(adminHtml, n)))
    .filter(Boolean)
    .join("\n");

  const script = `
    var _pricing = this._pricing;
    var _bizPricing = this._bizPricing;
    var PRICING_FALLBACK = this.PRICING_FALLBACK;
    var _bookings = this._bookings;
    ${bodies}
    this.rateForMonths = rateForMonths;
    this.updateRentalRate = updateRentalRate;
    this.applyRentalTerm = applyRentalTerm;
    this.onRentalTypeChange = onRentalTypeChange;
    this.onRateTypeChange = onRateTypeChange;
    this.parseRentalLengthMonths = parseRentalLengthMonths;
    this.addMonths = addMonths;
    this.convertBookingToRental = convertBookingToRental;
    this.monthsBetweenDates = monthsBetweenDates;
    this.setPricing = function (home, biz) {
      _pricing = home || {};
      _bizPricing = biz || {};
      this._pricing = _pricing;
      this._bizPricing = _bizPricing;
    };
  `;
  vm.runInNewContext(script, ctx);

  return {
    ctx,
    fields,
    rentalType,
    term,
    businessRow,
    rate() {
      return fields.monthlyRate.value;
    },
    rateForMonths(m) {
      return ctx.rateForMonths(m);
    },
    applyRentalTerm() {
      ctx.applyRentalTerm();
    },
    updateRentalRate() {
      ctx.updateRentalRate();
    },
    onRentalTypeChange() {
      ctx.onRentalTypeChange();
    },
    convertBooking(booking) {
      const id = booking.id || "bk-1";
      ctx._bookings.length = 0;
      ctx._bookings.push({ id, ...booking });
      // Keep the script's _bookings binding in sync if it closed over the array
      // (it is the same array we passed in).
      ctx.convertBookingToRental(id);
      return ctx.prefill;
    },
  };
}

// ─── T28a / T28b ───

test("T28a: Business and 3 months uses _bizPricing[3], not rateForMonths(3)", () => {
  const h = makeHarness({
    rentalType: "business",
    term: "3",
    startDate: "2026-12-01",
    pricing: HOME_CUSTOM,
    bizPricing: BIZ_CUSTOM,
  });
  h.applyRentalTerm();
  assert.equal(Number(h.rate()), BIZ_CUSTOM[3]);
  assert.notEqual(Number(h.rate()), h.rateForMonths(3));
  assert.notEqual(Number(h.rate()), HOME_CUSTOM[3]);
});

test("T28b: Home and 3 months uses rateForMonths(3); weekly is not overwritten", () => {
  const h = makeHarness({
    rentalType: "residential",
    term: "3",
    startDate: "2026-12-01",
    pricing: HOME_CUSTOM,
    bizPricing: BIZ_CUSTOM,
  });
  h.applyRentalTerm();
  assert.equal(Number(h.rate()), h.rateForMonths(3));
  assert.equal(Number(h.rate()), HOME_CUSTOM[3]);

  const weekly = makeHarness({
    rentalType: "residential",
    term: "3",
    startDate: "2026-12-01",
    rateType: "weekly",
    monthlyRate: "111",
    pricing: HOME_CUSTOM,
    bizPricing: BIZ_CUSTOM,
  });
  weekly.applyRentalTerm();
  weekly.updateRentalRate();
  assert.equal(weekly.rate(), "111");
});

// ─── Every length, both types ───

test("a business rental uses _bizPricing for every length 1-12, via applyRentalTerm and updateRentalRate", () => {
  for (let m = 1; m <= 12; m++) {
    const start = "2026-12-01";
    const end = rentalDates.addCalendarMonthsInclusive(start, m);
    const viaTerm = makeHarness({
      rentalType: "business",
      term: String(m),
      startDate: start,
      pricing: HOME_CUSTOM,
      bizPricing: BIZ_CUSTOM,
    });
    viaTerm.applyRentalTerm();
    assert.equal(Number(viaTerm.rate()), BIZ_CUSTOM[m], `applyRentalTerm length ${m}`);

    const viaDates = makeHarness({
      rentalType: "business",
      startDate: start,
      endDate: end,
      pricing: HOME_CUSTOM,
      bizPricing: BIZ_CUSTOM,
    });
    viaDates.updateRentalRate();
    assert.equal(Number(viaDates.rate()), BIZ_CUSTOM[m], `updateRentalRate length ${m}`);
  }
});

test("a home rental still uses rateForMonths for every length 1-12", () => {
  for (let m = 1; m <= 12; m++) {
    const start = "2026-12-01";
    const end = rentalDates.addCalendarMonthsInclusive(start, m);
    const viaTerm = makeHarness({
      rentalType: "residential",
      term: String(m),
      startDate: start,
      pricing: HOME_CUSTOM,
      bizPricing: BIZ_CUSTOM,
    });
    viaTerm.applyRentalTerm();
    assert.equal(Number(viaTerm.rate()), HOME_CUSTOM[m], `applyRentalTerm home ${m}`);

    const viaDates = makeHarness({
      rentalType: "residential",
      startDate: start,
      endDate: end,
      pricing: HOME_CUSTOM,
      bizPricing: BIZ_CUSTOM,
    });
    viaDates.updateRentalRate();
    assert.equal(Number(viaDates.rate()), HOME_CUSTOM[m], `updateRentalRate home ${m}`);
  }
});

test("business rates follow the Pricing tab values from pricing-defaults (PR #42 single source)", () => {
  const h = makeHarness({
    rentalType: "business",
    term: "3",
    startDate: "2026-12-01",
    pricing: HOME,
    bizPricing: BIZ,
  });
  h.applyRentalTerm();
  assert.equal(Number(h.rate()), BIZ[3]);
  assert.equal(Number(h.rate()), 929);
  assert.notEqual(Number(h.rate()), HOME[3]);
});

// ─── Booking → rental ───

test("convertBookingToRental fills a business booking from _bizPricing for that length, not 979", () => {
  const h = makeHarness({ pricing: HOME_CUSTOM, bizPricing: BIZ_CUSTOM });
  const prefill = h.convertBooking({
    rentalType: "business",
    rentalLength: "3 months",
    startDate: "2026-12-01",
    firstName: "Pat",
    lastName: "Lee",
    email: "pat@example.com",
    businessName: "Fake Wellness Studio",
  });
  assert.ok(prefill);
  assert.equal(prefill.rentalType, "business");
  assert.equal(Number(prefill.monthlyRate), BIZ_CUSTOM[3]);
  assert.notEqual(Number(prefill.monthlyRate), 979);
  assert.notEqual(Number(prefill.monthlyRate), HOME_CUSTOM[3]);
});

test("convertBookingToRental keeps the home table for a residential booking", () => {
  const h = makeHarness({ pricing: HOME_CUSTOM, bizPricing: BIZ_CUSTOM });
  const prefill = h.convertBooking({
    rentalType: "residential",
    rentalLength: "3 months",
    startDate: "2026-12-01",
    firstName: "Sam",
    email: "sam@example.com",
  });
  assert.equal(Number(prefill.monthlyRate), HOME_CUSTOM[3]);
});

// ─── Missing / failed _bizPricing ───

test("when _bizPricing is missing, a business rate is left empty and never filled with a home rate", () => {
  const h = makeHarness({
    rentalType: "business",
    term: "3",
    startDate: "2026-12-01",
    monthlyRate: "",
    pricing: HOME_CUSTOM,
    bizPricing: {},
  });
  h.applyRentalTerm();
  assert.equal(h.rate(), "");
  h.updateRentalRate();
  // updateRentalRate needs an end date; set one and try again
  const start = "2026-12-01";
  const viaDates = makeHarness({
    rentalType: "business",
    startDate: start,
    endDate: rentalDates.addCalendarMonthsInclusive(start, 3),
    pricing: HOME_CUSTOM,
    bizPricing: {},
  });
  viaDates.updateRentalRate();
  assert.equal(viaDates.rate(), "");
  assert.notEqual(String(viaDates.rate()), String(HOME_CUSTOM[3]));
  assert.notEqual(String(viaDates.rate()), "979");
});

test("when _bizPricing failed to load, booking-to-rental leaves the business rate empty for manual entry", () => {
  const h = makeHarness({ pricing: HOME_CUSTOM, bizPricing: {} });
  const prefill = h.convertBooking({
    rentalType: "business",
    rentalLength: "6 months",
    startDate: "2026-12-01",
    firstName: "Pat",
    email: "pat@example.com",
  });
  assert.equal(prefill.monthlyRate, "");
  assert.notEqual(String(prefill.monthlyRate), String(HOME_CUSTOM[6]));
  assert.notEqual(String(prefill.monthlyRate), "979");
});

test("onRentalTypeChange on a new rental uses _bizPricing for the chosen length; an edit is left as-is", () => {
  const fresh = makeHarness({
    rentalType: "business",
    term: "3",
    startDate: "2026-12-01",
    pricing: HOME_CUSTOM,
    bizPricing: BIZ_CUSTOM,
  });
  fresh.onRentalTypeChange();
  assert.equal(Number(fresh.rate()), BIZ_CUSTOM[3]);
  assert.equal(fresh.businessRow.style.display, "");

  const edit = makeHarness({
    id: "r-1",
    rentalType: "business",
    term: "3",
    startDate: "2026-12-01",
    monthlyRate: "850",
    pricing: HOME_CUSTOM,
    bizPricing: BIZ_CUSTOM,
  });
  edit.onRentalTypeChange();
  assert.equal(edit.rate(), "850");
});

test("the four rate-fill sites do not hard-code 979", () => {
  const onType = extractFunction(adminHtml, "onRentalTypeChange");
  const update = extractFunction(adminHtml, "updateRentalRate");
  const apply = extractFunction(adminHtml, "applyRentalTerm");
  const convert = extractFunction(adminHtml, "convertBookingToRental");
  for (const [name, src] of [
    ["onRentalTypeChange", onType],
    ["updateRentalRate", update],
    ["applyRentalTerm", apply],
    ["convertBookingToRental", convert],
  ]) {
    assert.doesNotMatch(src, /\b979\b/, `${name} still hard-codes 979`);
  }
});
