// Real lying-chamber photos on the site (placement plan: purebaric-team/copy/real-photo-placement-plan-2026-11-28.md).
// Alt text and captions below are the text signed by Demand Gen & Copy on Nov 28, 2026. Any word change voids the signature.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const imgPath = (src) => path.join(ROOT, src.split("?")[0]);

const ALT = {
  p03: "Purebaric lying hyperbaric chamber on its cradle in a living room, with the 1.5 ATA concentrator beside it",
  p01: "End view of the Purebaric lying chamber, with its viewing window, in a living room",
  p02: "Purebaric 1.5 ATA concentrator and cooling unit set up beside the lying chamber",
  p06: "Hands connecting the hoses on the Purebaric 1.5 ATA concentrator",
  p04: "Close-up of the pressure gauge on the Purebaric lying chamber",
  zip: "Person zipping closed the Purebaric lying chamber in a living room",
  // Proposed; needs Demand Gen & Copy signature before this string is treated as signed.
  man: "Man zipping closed the Purebaric lying chamber in a living room",
};
const CAPTIONS = {
  p02: "1.5 ATA concentrator and cooling unit",
  p06: "Hoses connect to the concentrator",
  p04: "Built-in pressure gauge",
};
const NEW_IMAGES = [
  "images/real-lying-home-hero.webp",
  "images/real-lying-card-1800.webp",
  "images/real-lying-card-900.webp",
  "images/real-lying-share-1200x630.jpg",
  "images/real-lying-end-view-1200.webp",
  "images/real-lying-concentrator-600.webp",
  "images/real-lying-hoses-600.webp",
  "images/real-lying-gauge-600.webp",
  "images/real-lying-hoses-setup-640.webp",
  "images/real-lying-hero-woman-machines.webp",
  "images/real-lying-hero-woman-room.webp",
  "images/real-lying-hero-man-zip.webp",
  "images/real-lying-hero-woman-side.webp",
  "images/real-lying-hero-end.webp",
];

// all <img ...> tags of a page, as attribute maps
function imgTags(html) {
  return [...html.matchAll(/<img\b([^>]*)>/g)].map((m) => {
    const attrs = {};
    for (const a of m[1].matchAll(/([a-zA-Z-]+)="([^"]*)"/g)) attrs[a[1]] = a[2];
    return attrs;
  });
}
const imgBySrc = (html, name) => {
  const hits = imgTags(html).filter((t) => (t.src || "").split("?")[0] === `/images/${name}`);
  assert.equal(hits.length, 1, `exactly one <img> uses ${name}`);
  return hits[0];
};

// image size, from the file header
function size(file) {
  const b = fs.readFileSync(file);
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const t = b.toString("ascii", 12, 16);
    if (t === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (t === "VP8L") { const v = b.readUInt32LE(21); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
    if (t === "VP8X") return { w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      assert.equal(b[i], 0xff);
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  throw new Error("unknown image format: " + file);
}

// metadata: webp EXIF/XMP/ICCP chunks, jpeg APP1 (Exif/XMP), APP2 (ICC), APP13 (Photoshop), COM
function metadataFound(file) {
  const b = fs.readFileSync(file);
  const found = [];
  if (b.toString("ascii", 0, 4) === "RIFF") {
    let i = 12;
    while (i + 8 <= b.length) {
      const id = b.toString("ascii", i, i + 4), len = b.readUInt32LE(i + 4);
      if (["EXIF", "XMP ", "ICCP"].includes(id)) found.push(id);
      i += 8 + len + (len & 1);
    }
  } else {
    let i = 2;
    while (i + 4 <= b.length && b[i] === 0xff) {
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m === 0xda) break;
      if (m === 0xe1 || m === 0xe2 || m === 0xed || m === 0xfe) found.push("APP/COM 0x" + m.toString(16));
      i += 2 + len;
    }
  }
  // belt and braces: GPS / camera strings anywhere in the bytes
  const text = b.toString("latin1");
  for (const s of ["Exif", "GPSLatitude", "GPSLongitude", "Canon", "Lightroom", "http://ns.adobe.com", "<x:xmpmeta"]) if (text.includes(s)) found.push(s);
  return found;
}

const home = read("index.html"), chambers = read("chambers.html"), how = read("how-it-works.html");

test("P1 Home price box, lying card: photo 03 at 16:9, lazy, signed alt", () => {
  const t = imgBySrc(home, "real-lying-card-1800.webp");
  assert.equal(t.alt, ALT.p03);
  assert.equal(t.width, "1800"); assert.equal(t.height, "1013");
  assert.equal(t.loading, "lazy");
  assert.ok(!("fetchpriority" in t));
  assert.match(t.srcset, /real-lying-card-900\.webp 900w/);
  assert.deepEqual(size(imgPath(t.src)), { w: 1800, h: 1013 });
  assert.deepEqual(size(imgPath("images/real-lying-card-900.webp")), { w: 900, h: 506 });
  // it sits inside the lying card, before its "Book now" link
  const card = home.match(/<div class="chamber" data-pz-interest="lying">[\s\S]*?<\/div>\s*<\/div>/)[0];
  assert.ok(card.includes("real-lying-card-1800.webp"));
  assert.ok(card.indexOf("real-lying-card-1800.webp") < card.indexOf("/book?chamber=lying"));
  // the sitting card keeps its own image
  assert.match(home, /<div class="chamber" data-pz-interest="sitting">\s*<img src="\/images\/chamber-sitting\.jpg\?v=1"/);
});

test("P2 Home hero: photo 03 is slide 1 (LCP), Charity's video is slide 2, not lazy, preloaded, signed alt, in the lightbox", () => {
  const html = home.slice(home.indexOf('<div class="hero">'));
  const slides = [...html.slice(0, html.indexOf("hero-dots")).matchAll(/<(video|img) class="slide[^>]*>/g)].map((m) => m[0]);
  assert.match(slides[0], /^<img class="slide active"/);
  assert.ok(slides[0].includes('src="/images/real-lying-home-hero.webp"'));
  assert.match(slides[1], /^<video class="slide" id="heroVideo"/);
  assert.ok(!/class="slide active"/.test(slides[1]), "video is not the active slide");
  assert.ok(!/\bautoplay\b/.test(slides[1]), "video has no autoplay attribute");
  assert.ok(slides[2].includes("real-lying-hero-woman-machines.webp"), "slide 3 is the woman-with-machines photo");
  const t = imgBySrc(home, "real-lying-home-hero.webp");
  assert.equal(t.alt, ALT.p03);
  assert.equal(t.width, "1672"); assert.equal(t.height, "941");
  assert.ok(!("loading" in t), "hero is not lazy-loaded");
  assert.equal(t.fetchpriority, "high");
  assert.deepEqual(size(imgPath(t.src)), { w: 1672, h: 941 });
  assert.match(home, /<link rel="preload" as="image" href="\/images\/real-lying-home-hero\.webp" fetchpriority="high">/);
  assert.match(home, /var LBI=\['\/images\/real-lying-home-hero\.webp',/);
  assert.ok(!home.includes("chamber-living.webp"), "the old first hero image is gone from Home");
});

test("P2b hero file is under 200 KB", () => {
  const bytes = fs.statSync(path.join(ROOT, "images/real-lying-home-hero.webp")).size;
  assert.ok(bytes < 200 * 1024, `hero is ${bytes} bytes`);
});

test("Home hero slides 3-7 are the marketing-shoot lying photos, then the sitting chamber; all lazy with alt text", () => {
  const html = home.slice(home.indexOf('<div class="hero">'));
  const slides = [...html.slice(0, html.indexOf("hero-dots")).matchAll(/<(video|img) class="slide[^>]*>/g)].map((m) => m[0]);
  assert.equal(slides.length, 8, "7 photos + Charity's video");
  const imgSlideTags = imgTags(html.slice(0, html.indexOf("hero-dots")));
  const expected = [
    ["real-lying-hero-woman-machines.webp", ALT.zip],
    ["real-lying-hero-woman-room.webp", ALT.zip],
    ["real-lying-hero-man-zip.webp", ALT.man],
    ["real-lying-hero-woman-side.webp", ALT.zip],
    ["real-lying-hero-end.webp", ALT.p01],
    ["chamber-sitting.jpg", "Purebaric 1.5 ATA sitting chamber in a modern living room"],
  ];
  // img tags in the hero: slide 1 is the room photo, then the six below (video is not an img)
  assert.equal(imgSlideTags.length, 7);
  expected.forEach(([file, alt], i) => {
    const tag = imgSlideTags[i + 1];
    assert.ok(tag.src.includes(file), tag.src);
    assert.equal(tag.alt, alt);
    assert.equal(tag.loading, "lazy");
    assert.ok(!("fetchpriority" in tag), `${file} is not the LCP`);
    if (!file.startsWith("chamber-sitting")) {
      assert.equal(tag.width, "1672");
      assert.equal(tag.height, "941");
      assert.deepEqual(size(imgPath("images/" + file)), { w: 1672, h: 941 });
    }
  });
  assert.ok(home.includes("View all 7 photos"));
  assert.match(home, /var LBI=\['\/images\/real-lying-home-hero\.webp','\/images\/real-lying-hero-woman-machines\.webp','\/images\/real-lying-hero-woman-room\.webp','\/images\/real-lying-hero-man-zip\.webp','\/images\/real-lying-hero-woman-side\.webp','\/images\/real-lying-hero-end\.webp','\/images\/chamber-sitting\.jpg\?v=1'\];/);
  const heroHtml = html.slice(0, html.indexOf("hero-dots"));
  for (const gone of ["chamber-den.webp", "chamber-homegym.webp", "chamber-basement.webp", "chamber-gym.webp"]) {
    assert.ok(!heroHtml.includes(gone), `${gone} removed from the hero`);
  }
});

test("Home hero slide 5 is the man-zipping photo with the proposed alt", () => {
  const html = home.slice(home.indexOf('<div class="hero">'));
  const slides = [...html.slice(0, html.indexOf("hero-dots")).matchAll(/<(video|img) class="slide[^>]*>/g)].map((m) => m[0]);
  assert.ok(slides[4].includes("real-lying-hero-man-zip.webp"), slides[4]);
  assert.ok(slides[4].includes(ALT.man), slides[4]);
  assert.ok(slides[4].includes('style="object-position:center 40%"'), slides[4]);
});

test("P3 Chambers lying feature: photo 01 at 3:2, lazy, signed alt", () => {
  const t = imgBySrc(chambers, "real-lying-end-view-1200.webp");
  assert.equal(t.alt, ALT.p01);
  assert.equal(t.width, "1200"); assert.equal(t.height, "800");
  assert.equal(t.loading, "lazy");
  assert.deepEqual(size(imgPath(t.src)), { w: 1200, h: 800 });
  const feature = chambers.match(/<div class="feature-img">[\s\S]*?<\/div>/)[0];
  assert.ok(feature.includes("real-lying-end-view-1200.webp"));
  assert.ok(feature.includes("spec-pill"), "the spec pill stays on the feature image");
});

test("P4 Chambers photo row: photos 02, 06, 04 at 1:1 with the three signed captions, in order", () => {
  const row = chambers.match(/<ul class="comes-with">[\s\S]*?<\/ul>/)[0];
  const figs = [...row.matchAll(/<figure>([\s\S]*?)<\/figure>/g)].map((m) => m[1]);
  assert.equal(figs.length, 3);
  const expected = [
    ["real-lying-concentrator-600.webp", ALT.p02, CAPTIONS.p02],
    ["real-lying-hoses-600.webp", ALT.p06, CAPTIONS.p06],
    ["real-lying-gauge-600.webp", ALT.p04, CAPTIONS.p04],
  ];
  figs.forEach((f, i) => {
    const [file, alt, cap] = expected[i];
    const t = imgTags(f)[0];
    assert.equal(t.src, `/images/${file}`);
    assert.equal(t.alt, alt);
    assert.equal(t.width, "600"); assert.equal(t.height, "600");
    assert.equal(t.loading, "lazy");
    assert.deepEqual(size(imgPath(t.src)), { w: 600, h: 600 });
    assert.equal(f.match(/<figcaption>([^<]*)<\/figcaption>/)[1], cap);
  });
  // the row sits between the lying feature and the sitting chamber
  assert.ok(chambers.indexOf('data-pz-interest="lying"') < chambers.indexOf("comes-with\">"));
  assert.ok(chambers.indexOf('class="comes-with"') < chambers.indexOf('data-pz-interest="sitting"'));
});

test("P5 How it works, in-home setup step: photo 06 at 4:5, lazy, signed alt", () => {
  const t = imgBySrc(how, "real-lying-hoses-setup-640.webp");
  assert.equal(t.alt, ALT.p06);
  assert.equal(t.width, "640"); assert.equal(t.height, "800");
  assert.equal(t.loading, "lazy");
  assert.deepEqual(size(imgPath(t.src)), { w: 640, h: 800 });
  const step = how.match(/<li><span class="step-num">3<\/span>[\s\S]*?<\/li>/)[0];
  assert.match(step, /In-home setup and training/);
  assert.ok(step.includes("real-lying-hoses-setup-640.webp"));
});

test("P6 OG, Twitter and JSON-LD images point to one existing 1200x630 file", () => {
  const url = "https://purebaric.com/images/real-lying-share-1200x630.jpg";
  assert.ok(home.includes(`<meta property="og:image" content="${url}">`));
  assert.ok(home.includes(`<meta name="twitter:image" content="${url}">`));
  const ld = JSON.parse(home.match(/<script type="application\/ld\+json">\s*([\s\S]*?)<\/script>/)[1]);
  assert.equal(ld.image, url);
  assert.deepEqual(size(imgPath(url.replace("https://purebaric.com", ""))), { w: 1200, h: 630 });
  assert.ok(!home.includes("chamber-hero.jpg"), "Home no longer shares the old image");
});

test("every new image file exists, and nothing in it carries EXIF, XMP, ICC or GPS data", () => {
  for (const f of NEW_IMAGES) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} exists`);
    assert.deepEqual(metadataFound(path.join(ROOT, f)), [], `${f} has metadata`);
  }
});

test("photos 05 and 07 and the shoot video stay off the site; source file names are not used", () => {
  const banned = /photo-(05|07|12)|video-01|d6c2cab3|9de9d03b|0ba719df|30841add|5b38e534|a3a0e810|c0a81823|f9a8aec5|56c15c27|f623b6c9|70d0bbc7|8954391b/;
  const files = fs.readdirSync(ROOT).filter((f) => /\.(html|js|css|xml|json)$/.test(f));
  for (const dir of ["images", "media", "blog", "hyperbaric-chamber-rental", "use-cases"]) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) files.push(path.join(dir, f));
  }
  for (const f of files) {
    if (f === path.join("test", "real-photos.test.js")) continue;
    assert.ok(!banned.test(f), `${f}: file name`);
    if (/\.(html|js|css|xml|json)$/.test(f)) assert.ok(!banned.test(fs.readFileSync(path.join(ROOT, f), "utf8")), `${f}: content`);
  }
  const imgs = fs.readdirSync(path.join(ROOT, "images")).filter((f) => f.startsWith("real-"));
  assert.deepEqual(imgs.sort(), NEW_IMAGES.map((f) => path.basename(f)).sort(), "the only new files are the nine listed");
});

test("untouched placements: book page, business page, sitting card, founder photo", () => {
  for (const f of ["book.html", "business.html"]) assert.ok(!read(f).includes("real-lying"), `${f} unchanged`);
  assert.ok(!read("about.html").includes("real-lying"));
  assert.match(read("about.html"), /founder-matthew/);
  assert.ok(!/real-lying/.test(read("chambers.html").match(/<div class="soon-card">[\s\S]*?<\/div>\s*<\/div>/)[0]));
});

test("new text has no medical claims", () => {
  const texts = [...Object.values(ALT), ...Object.values(CAPTIONS)];
  for (const s of texts) assert.ok(!/\b(treat|cure|heal|therap|disease|medical|diagnos|FDA|oxygen)/i.test(s), s);
});
