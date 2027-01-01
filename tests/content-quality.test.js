const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root,file),"utf8");
test("public landing provides crawlable resource links without artificial keyword or rating blocks", () => {
  const html = read("index.html");
  for (const file of ["study-guides.html","economics-notes.html","geography-notes.html","medieval-history-notes.html","polity-notes.html","static-gk-notes.html"]) {
    assert.ok(html.includes('href="/'+file+'"'));
    assert.ok(fs.existsSync(path.join(root,file)));
  }
  assert.doesNotMatch(html,/seoFullTextDirectory|generateSmartTopicSEOLines|boostNoteWithSmartSEOLines|⭐ [0-9]\.\d+ \(/);
  assert.match(html,/OCR could not extract readable text/);
  assert.match(html,/Text preview is unavailable for this file/);
  assert.match(html,/public descriptions may appear in search results/);
});
test("original guides are public and link to the functioning app tabs", () => {
  const guide = read("study-guides.html");
  assert.match(guide,/canonical" href="https:\/\/www\.freecvresume\.co\.in\/study-guides\.html"/);
  for (const tab of ["notes","typing","resume"]) assert.ok(guide.includes("href=\"/?tab="+tab+"\""));
  assert.match(read("index.html"),/new URLSearchParams\(window\.location\.search\)\.get\("tab"\)/);
  assert.match(read("sitemap.xml"),/https:\/\/www\.freecvresume\.co\.in\/study-guides\.html/);
});
