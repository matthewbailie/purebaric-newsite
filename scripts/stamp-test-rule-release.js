#!/usr/bin/env node
// Build step: stamp TEST_RULE_RELEASE_AT (test-exclusion spec R6) so no hand edit is needed at merge.
//
// Why: rows saved with no stored test flag before the release keep the old name/email rule, so no
// portal number moves on deploy day; rows after it are real (the new code flags every record it
// writes). The release time must be the deploy time, never a fixed time that is already past.
//
// How: the build runs this after `npm test`. It reads the file the LIVE site already serves
// (https://purebaric.com/test-rule-release.js, a read-only GET):
//   - 404 (first deploy of the rule): stamp build time + MARGIN_MINUTES. The margin covers the
//     gap between the build and the publish; a later release time is always safe, because rows
//     saved by the new code carry an explicit flag and an explicit flag wins.
//   - 200 with a time: keep it, so later deploys never move it forward.
//   - anything else (network error, 5xx, unreadable body): fail a production build, so the old
//     deploy stays live; other contexts (previews, local) stamp now.
// The result is written to test-rule-release.js in the repo root. Browser and server both read it;
// the committed copy holds a placeholder that only local tests and previews of unstamped code see.
"use strict";
const fs = require("fs");
const path = require("path");

const LIVE_URL = "https://purebaric.com/test-rule-release.js";
const MARGIN_MINUTES = 30;
const OUT_FILE = path.join(__dirname, "..", "test-rule-release.js");
const TIME_RE = /var releaseAt = "(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)";/;

function render(releaseAt) {
  return `// Written by scripts/stamp-test-rule-release.js at build time (test-exclusion R6). Do not hand edit.
(function (root) {
  var releaseAt = "${releaseAt}";
  if (typeof module === "object" && module.exports) module.exports = { releaseAt: releaseAt };
  else if (root) root.PB_TEST_RULE_RELEASE_AT = releaseAt;
})(typeof window !== "undefined" ? window : globalThis);
`;
}

async function resolveReleaseAt({ fetchFn = fetch, nowMs = Date.now(), context = process.env.CONTEXT || "", url = LIVE_URL } = {}) {
  const production = context === "production";
  const stampNow = () => ({ releaseAt: new Date(nowMs + MARGIN_MINUTES * 60000).toISOString(), source: "stamped" });
  let res;
  try {
    res = await fetchFn(url, { method: "GET", headers: { "Cache-Control": "no-cache" } });
  } catch (err) {
    if (production) throw new Error(`could not read the live release time (${err && err.message}); not deploying`);
    return stampNow();
  }
  if (res.status === 404) return stampNow();
  if (res.ok) {
    const m = TIME_RE.exec(await res.text());
    if (m && Number.isFinite(Date.parse(m[1]))) return { releaseAt: m[1], source: "kept" };
  }
  if (production) throw new Error(`could not read the live release time (HTTP ${res.status}); not deploying`);
  return stampNow();
}

async function run(opts = {}) {
  const r = await resolveReleaseAt(opts);
  fs.writeFileSync(opts.file || OUT_FILE, render(r.releaseAt));
  return r;
}

module.exports = { MARGIN_MINUTES, LIVE_URL, render, resolveReleaseAt, run };

if (require.main === module) {
  run().then((r) => console.log(`test-rule-release: ${r.source} ${r.releaseAt} (context ${process.env.CONTEXT || "local"})`))
    .catch((err) => { console.error("test-rule-release: " + err.message); process.exit(1); });
}
