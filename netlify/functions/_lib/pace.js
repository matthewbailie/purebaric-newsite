// One pace-based status rule per key result (Goals spec R3; reference: product/okr-executive/src/pace.py).
// Statuses: ok | risk | off | few | nt | nodata. Days are America/Denver calendar days (YYYY-MM-DD).
// Used by the Goals page (_lib/okr-exec.js) and by the report rows in _lib/constellation.js, so the
// Goals page, Home figures and Demand Gen's scorecard read the same call.
const EPS = 1e-9;
const dayMs = (d) => Date.parse(d + "T00:00:00Z");
const daysBetween = (a, b) => Math.round((dayMs(b) - dayMs(a)) / 86400000);

// A count toward a target by a deadline (KR1, KR2, I6). expected = start + (target − start) × done ÷ total.
// On track at or above expected; At risk if the rest is reachable at ≤ maxPerWeek (and fits the free chambers);
// Off track otherwise.
function deadlineStatus({ actual, target, startVal = 0, startDay, deadlineDay, today, maxPerWeek = 1, free = null }) {
  const total = daysBetween(startDay, deadlineDay);
  const done = Math.max(0, Math.min(total, daysBetween(startDay, today)));
  const left = daysBetween(today, deadlineDay);
  const expected = startVal + (target - startVal) * (total > 0 ? done / total : 1);
  if (actual >= target) return { status: "ok", expected: target };
  const gap = target - actual;
  if (free != null && gap > free) return { status: "off", expected }; // not enough free chambers left to reach it
  if (actual >= expected - EPS) return { status: "ok", expected };
  const needed = left > 0 ? gap / (left / 7) : Infinity;
  if (needed > maxPerWeek + EPS) return { status: "off", expected };
  return { status: "risk", expected };
}

// A weekly flow (KR5). expected = target × completed days ÷ 7 (Monday = 0, so Monday morning is never red).
// Off track if what is left needs more than maxPerDay for the days left (today included).
function weeklyLeadsStatus({ actual, targetPerWeek = 3, daysCompleted, maxPerDay = 1, periodDays = 7 }) {
  const target = targetPerWeek * (periodDays / 7);
  const expected = target * daysCompleted / periodDays;
  if (actual >= expected - EPS) return { status: "ok", expected };
  const leftDays = periodDays - daysCompleted;
  return { status: target - actual > maxPerDay * leftDays + EPS ? "off" : "risk", expected };
}

// Hold or grow (KR4).
function mrrStatus({ now, start, avgRate }) {
  if (now >= start) return "ok";
  return start - now >= avgRate ? "off" : "risk";
}

// A share judged directly (KR6, I7).
function shareStatus({ num, den, target = 0.75, low = 0.5, minN = 8 }) {
  if (den < minN) return "few";
  const r = num / den;
  return r >= target - EPS ? "ok" : r >= low - EPS ? "risk" : "off";
}

// Goal header = worst of its key results; Too few is neutral and shows only when every key result is too few.
const WORST = ["off", "risk", "nodata", "nt", "ok", "few"];
function goalStatus(list) {
  const s = (list || []).filter(Boolean);
  if (!s.length) return "nodata";
  if (s.every((x) => x === "few")) return "few";
  return WORST.find((w) => w !== "few" && s.includes(w)) || "ok";
}

// Report-row words for the same calls (constellation rows, Home, scorecard).
const ROW_STATUS = { ok: "on_track", risk: "at_risk", off: "off_track", few: "too_thin", nt: "not_tracked", nodata: "no_data" };

module.exports = { deadlineStatus, weeklyLeadsStatus, mrrStatus, shareStatus, goalStatus, daysBetween, WORST, ROW_STATUS };
