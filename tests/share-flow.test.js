const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { afterEach, beforeEach, test } = require("node:test");

const oldFetch = global.fetch;
const oldEnv = { url: process.env.SUPABASE_URL, anon: process.env.SUPABASE_ANON_KEY };

beforeEach(() => {
  process.env.SUPABASE_URL = "https://production-db.example";
  process.env.SUPABASE_ANON_KEY = "public-anon-test-key";
});

afterEach(() => {
  global.fetch = oldFetch;
  if (oldEnv.url === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = oldEnv.url;
  if (oldEnv.anon === undefined) delete process.env.SUPABASE_ANON_KEY;
  else process.env.SUPABASE_ANON_KEY = oldEnv.anon;
});

function response(status, data) {
  const body = JSON.stringify(data);
  return { ok: status >= 200 && status < 300, status, async json() { return JSON.parse(body); } };
}

function request(query = {}) { return { method: "GET", headers: {}, query }; }

function responseSink() {
  return {
    statusCode: 0, headers: {}, body: "",
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    send(body) { this.body = body; return this; }
  };
}

const note = {
  id: "custom-note-1733000000000-ab12", title: "Mechanics <Basics>", creator: "Creator A",
  content: "A safe description with <script>alert(1)</script> text.", category: "physics-notes",
  subject: "jee-main", language: "English", price: 29, moderation_status: "approved",
  creator_id: "owner-uuid", storage_path: "private-owner/private-note.pdf"
};

test("public paid-note share is stable, metadata-rich, and never reveals private PDF paths", async () => {
  const urls = [];
  global.fetch = async (url, options) => {
    urls.push(String(url));
    assert.equal(options.headers.apikey, "public-anon-test-key");
    assert.equal(Object.hasOwn(options.headers, "Authorization"), false);
    if (String(url).includes("study_notes?")) return response(200, [note]);
    return response(200, [{ id: note.id, amount_paise: 2900, currency: "INR", creator_user_id: note.creator_id, active: true, delivery_ready: true }]);
  };
  const handler = require("../api/payments/entitlement");
  const res = responseSink();
  await handler(request({ share: note.id }), res);

  const canonical = "https://www.freecvresume.co.in/notes/" + note.id;
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Content-Type"], "text/html; charset=utf-8");
  assert.equal(res.headers["Cache-Control"], "public, s-maxage=60, stale-while-revalidate=300");
  assert.match(res.body, /<title>Mechanics &lt;Basics&gt;/);
  assert.match(res.body, /property="og:title" content="Mechanics &lt;Basics&gt;"/);
  assert.match(res.body, /property="og:description"/);
  assert.match(res.body, new RegExp('rel="canonical" href="' + canonical.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '"'));
  assert.match(res.body, /By Creator A/);
  assert.match(res.body, /jee main/);
  assert.match(res.body, /English/);
  assert.match(res.body, /₹29\.00/);
  assert.match(res.body, /\?shared_note_id=custom-note-1733000000000-ab12/);
  assert.doesNotMatch(res.body, /private-owner|private-note\.pdf|storage_path|supabase\.co\/storage|signedURL/i);
  assert.doesNotMatch(res.body, /<script>alert\(1\)<\/script>/);
  assert.match(res.body, /alert\(1\) text/);
  assert.equal(urls.length, 3);
  assert.match(urls[2],/select=id,title&moderation_status=eq.approved&price=eq.0&category=neq._chunk&storage_path=not.is.null/);
});

test("invalid or unapproved share IDs return 404 without revealing note data", async () => {
  let calls = 0;
  global.fetch = async () => { calls += 1; return response(200, []); };
  const handler = require("../api/payments/entitlement");
  const invalid = responseSink();
  await handler(request({ share: "../../private" }), invalid);
  assert.equal(invalid.statusCode, 404);
  assert.equal(calls, 0);

  const pending = responseSink();
  await handler(request({ share: note.id }), pending);
  assert.equal(pending.statusCode, 404);
  assert.equal(pending.headers["X-Robots-Tag"], "noindex, nofollow");
  assert.equal(calls, 1);
  assert.doesNotMatch(pending.body, /private-owner|storage_path/i);
});

test("paid share requires an active delivery-ready product matching note owner and price", async () => {
  let product = { id: note.id, amount_paise: 2900, currency: "INR", creator_user_id: note.creator_id, active: false, delivery_ready: true };
  global.fetch = async url => String(url).includes("study_notes?") ? response(200, [note]) : response(200, [product]);
  const handler = require("../api/payments/entitlement");
  const inactive = responseSink();
  await handler(request({ share: note.id }), inactive);
  assert.equal(inactive.statusCode, 404);

  product = { ...product, active: true, creator_user_id: "another-owner" };
  const wrongOwner = responseSink();
  await handler(request({ share: note.id }), wrongOwner);
  assert.equal(wrongOwner.statusCode, 404);

  product = { ...product, creator_user_id: note.creator_id, amount_paise: 1000 };
  const wrongPrice = responseSink();
  await handler(request({ share: note.id }), wrongPrice);
  assert.equal(wrongPrice.statusCode, 404);
});

test("free share returns metadata without querying products and routes into the existing reader", async () => {
  const freeNote = { ...note, price: 0 };
  let productLookups = 0;
  global.fetch = async url => {
    if (String(url).includes("marketplace_products?")) { productLookups += 1; return response(200, []); }
    return response(200, [freeNote]);
  };
  const handler = require("../api/payments/entitlement");
  const res = responseSink();
  await handler(request({ share: freeNote.id }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(productLookups, 0);
  assert.match(res.body, /Open free note/);
  assert.match(res.body, /href="\/\?shared_note_id=custom-note-/);
});

test("dynamic note sitemap includes only approved, stored, purchasable custom PDFs", async () => {
  const rows = [
    { id: "custom-note-1733000000000-ab12", price: 0, creator_id: "free-owner", storage_path: "private/free.pdf" },
    { id: "custom-note-1733000000001-cd34", price: 29, creator_id: "paid-owner", storage_path: "private/paid.pdf" },
    { id: "custom-note-1733000000002-ef56", price: 30, creator_id: "other-owner", storage_path: "private/not-ready.pdf" }
  ];
  global.fetch = async (url, options) => {
    assert.equal(options.headers.apikey, "public-anon-test-key");
    assert.equal(Object.hasOwn(options.headers, "Authorization"), false);
    if (String(url).includes("study_notes?")) return response(200, rows);
    return response(200, [
      { id: rows[1].id, amount_paise: 2900, creator_user_id: "paid-owner", active: true, delivery_ready: true },
      { id: rows[2].id, amount_paise: 3000, creator_user_id: "other-owner", active: false, delivery_ready: true }
    ]);
  };
  const handler = require("../api/payments/entitlement");
  const res = responseSink();
  await handler(request({ sitemap: "1" }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Content-Type"], "application/xml; charset=utf-8");
  assert.match(res.body, /https:\/\/www\.freecvresume\.co\.in\/notes\/custom-note-1733000000000-ab12/);
  assert.match(res.body, /https:\/\/www\.freecvresume\.co\.in\/notes\/custom-note-1733000000001-cd34/);
  assert.doesNotMatch(res.body, /custom-note-1733000000002-ef56|private\/|storage_path/);
});

function browserShareContext(overrides = {}) {
  const noteData = { ...note, creator_id: "owner-1", moderation_status: "approved" };
  const state = { shared: null, copied: "", prompts: [], alerts: [] };
  const navigator = {
    share: overrides.share,
    clipboard: overrides.clipboard
  };
  const context = {
    navigator,
    window: { prompt: (...args) => state.prompts.push(args) },
    alert: message => state.alerts.push(message),
    getActiveCreatorAccount: () => overrides.account === null ? null : ({ id: "owner-1", name: "Creator A" }),
    getCustomNotesList: () => [noteData],
    isNoteOwnedByCreator: (item, account) => item.creator_id === account.id,
    encodeURIComponent,
    decodeURIComponent,
    String,
    state
  };
  const html = fs.readFileSync(path.join(__dirname, "..", "study-notes.html"), "utf8");
  const start = html.indexOf("async function shareCreatorNote(");
  const end = html.indexOf("var pdfMemoryCacheMap", start);
  assert.ok(start >= 0 && end > start, "share function should exist in the app script");
  vm.runInNewContext(html.slice(start, end), context);
  return context;
}

test("creator share uses native sharing when available and clipboard fallback otherwise", async () => {
  const native = browserShareContext({ share: async data => { nativeState.shared = data; } });
  const nativeState = native.state;
  await native.shareCreatorNote(encodeURIComponent(note.id));
  assert.equal(nativeState.shared.url, "https://www.freecvresume.co.in/notes/" + note.id);

  const fallback = browserShareContext({ clipboard: { writeText: async text => { fallbackState.copied = text; } } });
  const fallbackState = fallback.state;
  await fallback.shareCreatorNote(encodeURIComponent(note.id));
  assert.equal(fallbackState.copied, "https://www.freecvresume.co.in/notes/" + note.id);
  assert.match(fallbackState.alerts[0], /copied/i);
});

test("creator share rejects non-owner or unapproved notes and has a manual-copy fallback", async () => {
  const unapproved = browserShareContext();
  unapproved.getCustomNotesList = () => [{ ...note, creator_id: "owner-1", moderation_status: "pending", storage_path: "private" }];
  await unapproved.shareCreatorNote(encodeURIComponent(note.id));
  assert.equal(unapproved.state.shared, null);
  assert.match(unapproved.state.alerts[0], /approved/i);

  const manual = browserShareContext({ clipboard: null });
  await manual.shareCreatorNote(encodeURIComponent(note.id));
  assert.equal(manual.state.prompts[0][1], "https://www.freecvresume.co.in/notes/" + note.id);
});

test("share page and creator action do not enable ad scripts before policy readiness", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "study-notes.html"), "utf8");
  const root = path.join(__dirname, "..");
  for (const filename of fs.readdirSync(root).filter(name => name.endsWith(".html") && name !== "payment-test-preview.html")) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, filename), "utf8"), /pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js/);
  }
  assert.match(html, /Optional advertising is currently disabled/);
  const cookiePolicy = fs.readFileSync(path.join(root, "cookie-policy.html"), "utf8");
  assert.match(cookiePolicy, /Optional advertising is currently disabled throughout the website/);
  assert.doesNotMatch(cookiePolicy, /the website loads its Google AdSense script/i);
  assert.match(html, /moderation_status === "approved" && item\.storage_path/);
  assert.match(html, /syncNotesFromSupabase\(\)\.then\(function\(\) \{ return openSharedNoteFromUrl\(\); \}\)/);
  assert.match(html, /\.eq\("id", noteId\)\.eq\("moderation_status", "approved"\)/);
  assert.match(html, /\.eq\("id", noteId\)\.eq\("active", true\)\.eq\("delivery_ready", true\)/);
  const staticSitemap = fs.readFileSync(path.join(root, "sitemap.xml"), "utf8");
  for (const page of ["economics-notes.html", "geography-notes.html", "medieval-history-notes.html", "polity-notes.html", "static-gk-notes.html"]) {
    assert.match(staticSitemap, new RegExp("https://www\\.freecvresume\\.co\\.in/" + page));
    const content = fs.readFileSync(path.join(root, page), "utf8");
    assert.match(content, new RegExp('<link rel="canonical" href="https://www\\.freecvresume\\.co\\.in/' + page + '"'));
  }
  assert.match(fs.readFileSync(path.join(root, "robots.txt"), "utf8"), /https:\/\/www\.freecvresume\.co\.in\/note-sitemap\.xml/);
});

test("free note public page includes available text beyond 500 characters, with HTML escaping", async()=>{
  const freeNote={...note,price:0,language:"Hindi",content:"परीक्षा अभ्यास ".repeat(70)+"\nदूरस्थ विषय की महत्वपूर्ण जानकारी <img src=x onerror=alert(1)> समाप्त।"};
  global.fetch=async()=>response(200,[freeNote]);
  const res=responseSink();
  await require("../api/payments/entitlement")(request({share:freeNote.id}),res);
  assert.equal(res.statusCode,200);
  assert.match(res.body,/<html lang="hi">/);
  assert.match(res.body,/दूरस्थ विषय की महत्वपूर्ण जानकारी/);
  assert.doesNotMatch(res.body,/<img src=x/);
  assert.match(res.body,/<article aria-label="Extracted study note text">/);
  assert.doesNotMatch(res.body,/private-owner|private-note\.pdf/);
});

test("paid public note page limits visible content to a public sample",async()=>{
  const paid={...note,content:"Sample introduction. ".repeat(32)+"PAID_ONLY_PRIVATE_TEXT"};
  global.fetch=async url=>String(url).includes("study_notes?")?response(200,[paid]):response(200,[{id:paid.id,amount_paise:2900,currency:"INR",creator_user_id:paid.creator_id,active:true,delivery_ready:true}]);
  const res=responseSink();
  await require("../api/payments/entitlement")(request({share:paid.id}),res);
  assert.equal(res.statusCode,200);
  assert.match(res.body,/Sample preview/);
  assert.doesNotMatch(res.body,/PAID_ONLY_PRIVATE_TEXT/);
});

test("public directory exposes server-rendered links to available notes only", async () => {
  const approved = {...note,price:0,title:"Real <title>"};
  const inactive = {...note,id:"custom-note-1733000000002-cd34",title:"Inactive paid",price:29};
  global.fetch=async url=>String(url).includes("study_notes?")?response(200,[approved,inactive]):response(200,[]);
  const res=responseSink();
  await require("../api/payments/entitlement")(request({directory:"1"}),res);
  assert.equal(res.statusCode,200);
  assert.match(res.body,/href="\/notes\/custom-note-1733000000000-ab12">Real &lt;title&gt;/);
  assert.doesNotMatch(res.body,/Inactive paid|private-owner|storage_path/);
});
test("public catalog card includes owner share action linked to canonical note", () => {
  const html=fs.readFileSync(path.join(__dirname,"..","study-notes.html"),"utf8");
  const cards=html.slice(html.indexOf("function renderCustomNotesCards()"),html.indexOf("function escapeHtml("));
  assert.match(cards,/canonicalNoteLink.*Public PDF page.*isOwner.*custom-share-btn/);
  assert.match(cards,/shareCreatorNote\(encodeURIComponent\(String\(item.id\)\)\)/);
  assert.match(html,/href="\/study-notes"/);
});
test("public note metadata edit is authenticated, owner-scoped and allowlisted", async () => {
  const oldService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  // Deliberately invalid mock key, never used against a real server.
  process.env.SUPABASE_SERVICE_ROLE_KEY = ["sb","secret","unit-test-invalid-key"].join("_");
  try {
    const calls=[];
    global.fetch=async(url,options)=>{
      calls.push({url:String(url),options});
      if(String(url).includes("/auth/v1/user")) return response(200,{id:"owner-test"});
      return {ok:true,status:200,text:async()=>JSON.stringify([{id:note.id}])};
    };
    const handler=require("../api/payments/entitlement");
    const body={note_id:note.id,title:"Correct title",badge:"Revision",content:"Original and accurate description of the PDF.",rights_confirmed:true,price:100,creator_id:"other",moderation_status:"rejected"};
    let res=responseSink();
    await handler({method:"PATCH",headers:{},body},res);
    assert.equal(res.statusCode,401);
    assert.equal(calls.length,0);
    res=responseSink();
    await handler({method:"PATCH",headers:{authorization:"Bearer test-user"},body},res);
    assert.equal(res.statusCode,200);
    assert.equal(calls.length,2);
    assert.match(calls[1].url,/creator_id=eq\.owner-test&price=eq\.0&moderation_status=eq\.approved&storage_path=not\.is\.null/);
    assert.deepEqual(JSON.parse(calls[1].options.body),{title:"Correct title",badge:"Revision",content:"Original and accurate description of the PDF."});
    global.fetch=async(url)=>String(url).includes("/auth/v1/user")?response(200,{id:"other-owner"}):({ok:true,status:200,text:async()=>"[]"});
    res=responseSink();
    await handler({method:"PATCH",headers:{authorization:"Bearer test-user"},body},res);
    assert.equal(res.statusCode,404);
  }finally{
    if(oldService===undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=oldService;
  }
});

test("geography preview produces useful public metadata and relevant links even with the wrong dropdown",async()=>{
  const item={...note,title:"geography chapter 5 (1)",category:"upsc",subject:"physics",price:0,
    content:"•\nPAGE 1\nChapter-5\nNatural vegetation and\nWildlife\nIntroduction\nBiodiversity refers to the variety of living organisms."};
  const candidate={id:"custom-note-9876543210-abcd",title:"ch.6 geo 9th <Revision>"};
  global.fetch=async url=>response(200,String(url).includes("select=id,title&")?
    [item,candidate,{...candidate,id:"../../bad",title:"Geography escape"},{...candidate,id:"custom-note-000000000",title:"Physics"}]:[item]);
  const res=responseSink();
  await require("../api/payments/entitlement")(request({share:item.id}),res);
  assert.equal(res.statusCode,200);
  assert.match(res.body,/<title>geography chapter 5 – Natural vegetation and Wildlife \| Free English PDF/);
  assert.match(res.body,/name="description" content="Read geography chapter 5 in English for free. Topics in the preview include Natural vegetation and Wildlife/);
  assert.match(res.body,/How does the preview define “Biodiversity”/);
  assert.match(res.body,/href="\/notes\/custom-note-9876543210-abcd">ch.6 geo 9th &lt;Revision&gt;/);
  assert.doesNotMatch(res.body,/Geography escape|physics/i);
  const ld=JSON.parse(res.body.match(/application\/ld\+json">(.*?)<\/script>/)[1]);
  assert.equal(ld.about[0].name,"Natural vegetation and Wildlife");
  assert.equal(ld.isAccessibleForFree,true);
});
test("Hindi chapter metadata respects sample boundaries and survives unavailable recommendations",async()=>{
  const item={...note,title:"भारतीय संविधान",language:"hindi",content:"अध्याय 1\nमौलिक अधिकार\n"+"क".repeat(510)+"\nChapter 2\nPrivate Topic\nMigration"};
  global.fetch=async url=>{
    if(String(url).includes("select=id,title&"))throw Error("offline");
    return response(200,String(url).includes("study_notes?")?[item]:[{id:item.id,amount_paise:2900,currency:"INR",creator_user_id:item.creator_id,active:true,delivery_ready:true}]);
  };
  const res=responseSink();
  await require("../api/payments/entitlement")(request({share:item.id}),res);
  assert.equal(res.statusCode,200);
  assert.match(res.body,/मौलिक अधिकार/);
  assert.match(res.body,/Paid Hindi PDF/);
  assert.doesNotMatch(res.body,/Private Topic|Migration/);
});
