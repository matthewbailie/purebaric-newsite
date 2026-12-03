// The frozen Goals strings (purebaric-team/product/okr-executive/strings.md), minus the mockup-only S-PREVIEW.
const { strings } = require("../_data/okr-exec-strings.json");
module.exports = { STRINGS: Object.freeze({ ...strings }) };
