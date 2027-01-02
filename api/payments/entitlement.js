const { json, getBearer, supabaseUser, supabaseAdmin } = require("../_lib/razorpay");

function htmlEscape(value) {
  return String(value == null ? "" : value).replace(/[&<>\"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[character]);
}

const {previewInfo,related,sections}=require("../_lib/note-seo");

async function relatedCandidates(){
  // Optional, bounded lookup. Only return titles and public IDs of readable free notes.
  const path="/rest/v1/study_notes?select=id,title&moderation_status=eq.approved&price=eq.0&category=neq._chunk&storage_path=not.is.null&order=id.desc&limit=80";
  try {
    const r=await fetch(process.env.SUPABASE_URL+path,{
      headers:{apikey:process.env.SUPABASE_ANON_KEY,Accept:"application/json"},
      signal:AbortSignal.timeout(1200)
    });
    const items=r.ok?await r.json():[];
    return Array.isArray(items)?items:[];
  } catch {return [];}
}

function shareHtml(note, price, candidates) {
  const id = encodeURIComponent(String(note.id));
  const canonical = "https://www.freecvresume.co.in/notes/" + id;
  const title = String(note.title || "Study note").slice(0, 180);
  const creator = String(note.creator || "FreeCV Study Hub").slice(0, 120);
  const category = String(note.category || "Study notes").replace(/[-_]+/g, " ").slice(0, 80);
  const subject = String(note.subject || "Study material").replace(/[-_]+/g, " ").slice(0, 80);
  const language = String(note.language || "As listed").slice(0, 40);
  const readableText = String(note.content || "Creator-provided study material.")
    .replace(/<[^>]*>/g, " ").replace(/\r\n/g,"\n").replace(/[\t ]+/g," ").replace(/\n{3,}/g,"\n\n").trim();
  // Free notes expose their stored, creator-authorized text; paid notes expose only a sample.
  const description = readableText.slice(0, price > 0 ? 500 : 12000) || "Creator-provided study material.";
  const info=previewInfo(title,description,language,price);
  const {summary,seoTitle}=info;
  const {overview,more}=sections(info,price,related(info,note.id,candidates),htmlEscape);
  const htmlLanguage = /^(hi|hindi|हिंदी|हिन्दी)$/i.test(language) ? "hi" : "en";
  const cta = "/?shared_note_id=" + id;
  const priceLabel = price > 0 ? "₹" + price.toFixed(2) : "Free";
  const action = price > 0 ? "View sample and buy securely" : "Open free note";
  const jsonLd = JSON.stringify({
    "@context": "https://schema.org", "@type": "CreativeWork", name: title,
    description: summary, author: { "@type": "Person", name: creator },
    url: canonical, inLanguage: language,
    encodingFormat: "application/pdf", isAccessibleForFree: price===0,
    ...(info.list.length?{about:info.list.map(name=>({"@type":"Thing",name}))}:{}),
    ...(price > 0 ? { offers: { "@type": "Offer", price: price.toFixed(2), priceCurrency: "INR", url: canonical } } : {})
  }).replace(/</g, "\\u003c");
  return "<!doctype html><html lang=\"" + htmlLanguage + "\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
    "<title>" + htmlEscape(seoTitle) + "</title>" +
    "<meta name=\"description\" content=\"" + htmlEscape(summary) + "\"><meta name=\"robots\" content=\"index,follow\">" +
    "<link rel=\"canonical\" href=\"" + canonical + "\"><meta property=\"og:type\" content=\"article\">" +
    "<meta property=\"og:url\" content=\"" + canonical + "\"><meta property=\"og:title\" content=\"" + htmlEscape(title) + "\">" +
    "<meta property=\"og:description\" content=\"" + htmlEscape(summary) + "\"><meta name=\"twitter:card\" content=\"summary\">" +
    "<script type=\"application/ld+json\">" + jsonLd + "</script><style>" +
    "*{box-sizing:border-box}body{margin:0;background:#f1f5f9;color:#0f172a;font:16px/1.6 system-ui,-apple-system,Segoe UI,sans-serif}" +
    "main{max-width:760px;margin:7vh auto;padding:28px;background:#fff;border:1px solid #e2e8f0;border-radius:22px;box-shadow:0 16px 48px #0f172a12}" +
    "a{color:#4338ca}.brand{font-weight:900;color:#312e81;text-decoration:none}.tag{display:inline-block;margin:18px 0 4px;padding:4px 10px;border-radius:999px;background:#eef2ff;color:#3730a3;font-size:12px;font-weight:800}" +
    "h1{line-height:1.2;margin:6px 0 8px}.meta{color:#475569;font-size:14px}.description{white-space:pre-wrap;color:#334155}" +
    ".price{font-weight:900;font-size:20px;margin:24px 0 14px}.cta{display:inline-block;background:#4338ca;color:white;text-decoration:none;font-weight:800;padding:13px 18px;border-radius:12px}" +
    ".notice{color:#64748b;font-size:12px;margin-top:18px}footer{border-top:1px solid #e2e8f0;margin-top:28px;padding-top:18px;font-size:12px;display:flex;gap:14px;flex-wrap:wrap}" +
    "main{overflow-wrap:anywhere}section,nav{margin-top:22px;padding-top:8px;border-top:1px solid #e2e8f0}h2{font-size:1.2rem;color:#312e81}h3{font-size:1rem}summary{cursor:pointer;color:#3730a3;font-weight:600;padding:10px 0}li{margin:6px 0}ul{padding-left:22px}" +
    "@media(max-width:600px){main{margin:12px;padding:22px;border-radius:18px}.cta{display:block;text-align:center}}" +
    "</style></head><body><main><a class=\"brand\" href=\"/\">FreeCVResume</a><div class=\"tag\">" + htmlEscape(category) + "</div>" +
    "<h1>" + htmlEscape(title) + "</h1><p class=\"meta\">By " + htmlEscape(creator) + " · " + htmlEscape(info.subject?.[0] || subject) + " · " + htmlEscape(info.medium || language) + "</p>" +
    "<p class=\"price\">" + htmlEscape(priceLabel) + "</p><a class=\"cta\" href=\"" + cta + "\">" + htmlEscape(action) + "</a>" +
    overview + more +
    "<article aria-label=\"" + (price > 0 ? "Public sample" : "Extracted study note text") + "\"><h2>" + (price > 0 ? "Sample preview" : "Study note — available text") + "</h2><p class=\"description\">" + htmlEscape(description) + "</p></article>" +
    "<p class=\"notice\">" + (price > 0 ? "Paid PDFs remain protected. A purchase is verified by the payment server and the private file is delivered only after buyer entitlement is confirmed." : "This is the text available from the creator’s free note. Open the original PDF to view all pages, diagrams and scanned material.") + "</p>" +
    "<footer><a href=\"/study-notes\">All published notes</a><a href=\"/about.html\">About</a><a href=\"/privacy-policy.html\">Privacy</a><a href=\"/terms.html\">Terms</a><a href=\"/contact.html\">Contact</a></footer>" +
    "</main></body></html>";
}

async function loadPublicShareNote(noteId) {
  if (!/^custom-note-[A-Za-z0-9-]{8,100}$/.test(noteId)) return null;
  const base = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!base || !anonKey) throw new Error("Public Supabase configuration is unavailable.");
  const headers = { apikey: anonKey, Accept: "application/json" };
  const query = "study_notes?select=id,title,creator,content,category,subject,language,price,moderation_status,creator_id,storage_path&id=eq." +
    encodeURIComponent(noteId) + "&moderation_status=eq.approved&limit=1";
  const response = await fetch(base + "/rest/v1/" + query, { headers });
  if (!response.ok) throw new Error("Public note lookup failed.");
  const rows = await response.json();
  const note = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
  if (!note || !note.storage_path || note.moderation_status !== "approved") return null;
  const price = Number(note.price || 0);
  if (!Number.isFinite(price) || price < 0) return null;
  if (price > 0) {
    const productResponse = await fetch(base + "/rest/v1/marketplace_products?select=id,amount_paise,currency,creator_user_id,active,delivery_ready&id=eq." +
      encodeURIComponent(noteId) + "&active=eq.true&delivery_ready=eq.true&limit=1", { headers });
    if (!productResponse.ok) throw new Error("Public product lookup failed.");
    const products = await productResponse.json();
    const product = Array.isArray(products) && products.length === 1 ? products[0] : null;
    if (!product || product.active !== true || product.delivery_ready !== true ||
        product.creator_user_id !== note.creator_id || product.currency !== "INR" ||
        Number(product.amount_paise) !== Math.round(price * 100)) return null;
  }
  return { note, price };
}

async function loadPublicNoteRows() {
  const base = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!base || !anonKey) throw new Error("Public Supabase configuration is unavailable.");
  const headers = { apikey: anonKey, Accept: "application/json" };
  const notes = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const query = "study_notes?select=id,title,language,subject,price,creator_id,storage_path&moderation_status=eq.approved&category=neq._chunk&storage_path=not.is.null&order=id.asc&limit=" +
      pageSize + "&offset=" + offset;
    const response = await fetch(base + "/rest/v1/" + query, { headers });
    if (!response.ok) throw new Error("Public sitemap note lookup failed.");
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error("Public sitemap response is invalid.");
    notes.push(...rows.filter(row => row && /^custom-note-[A-Za-z0-9-]{8,100}$/.test(String(row.id || "")) && row.storage_path));
    if (rows.length < pageSize) break;
  }
  const paidNotes = notes.filter(note => Number(note.price) > 0);
  const purchasable = new Map();
  for (let offset = 0; offset < paidNotes.length; offset += 100) {
    const group = paidNotes.slice(offset, offset + 100);
    const ids = group.map(note => String(note.id)).join(",");
    const query = "marketplace_products?select=id,amount_paise,creator_user_id,active,delivery_ready&active=eq.true&delivery_ready=eq.true&id=in.(" + ids + ")&limit=100";
    const response = await fetch(base + "/rest/v1/" + query, { headers });
    if (!response.ok) throw new Error("Public sitemap product lookup failed.");
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error("Public sitemap product response is invalid.");
    for (const row of rows) {
      if (row && row.active === true && row.delivery_ready === true) purchasable.set(row.id, row);
    }
  }
  return notes.filter(note => {
    if (!Number.isFinite(Number(note.price)) || Number(note.price) < 0) return false;
    if (Number(note.price) === 0) return true;
    const product = purchasable.get(note.id);
    return !!product && product.creator_user_id === note.creator_id && Number(product.amount_paise) === Math.round(Number(note.price) * 100);
  });
}

async function loadPublicNoteSitemap() {
  const notes = await loadPublicNoteRows();
  const urls = notes.map(note => "https://www.freecvresume.co.in/notes/" + encodeURIComponent(note.id));
  return "<?xml version=\"1.0\" encoding=\"UTF-8\"?><urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">" +
    urls.map(url => "<url><loc>" + url + "</loc></url>").join("") + "</urlset>";
}

function publicDirectoryHtml(notes) {
  const items = notes.map(note => '<li><a href="/notes/' + encodeURIComponent(note.id) + '">' +
    htmlEscape(String(note.title || "Study note").slice(0,180)) + '</a><span>' +
    htmlEscape(String(note.subject || "Study notes").replace(/[-_]+/g," ")) + ' · ' +
    htmlEscape(String(note.language || "As listed")) + ' · ' + (Number(note.price)>0 ? "₹"+Number(note.price).toFixed(2) : "Free") +
    '</span></li>').join("");
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Published Study Notes and PDFs | FreeCVResume</title><meta name="description" content="Browse published free and paid study notes with individual PDF pages."><link rel="canonical" href="https://www.freecvresume.co.in/study-notes"><meta name="robots" content="index,follow">' +
    '<style>body{font:16px/1.6 system-ui,sans-serif;color:#1e293b;background:#f1f5f9;margin:0}main{max-width:780px;margin:auto;padding:24px}a{color:#4338ca}ul{list-style:none;padding:0}li{background:white;border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin:12px 0}li a{display:block;font-weight:700}li span{font-size:.85rem;color:#64748b}footer{margin-top:2rem}</style></head><body><main><a href="/">FreeCVResume</a><h1>Published study notes</h1><p>Browse the public note pages. Each listing includes the available text or sample and a way to open its original PDF.</p><ul>' +
    (items || '<li>No public notes are available yet.</li>') + '</ul><footer><a href="/?tab=notes">Study notes marketplace</a> · <a href="/copyright-policy.html">Copyright policy</a> · <a href="/contact.html">Contact</a></footer></main></body></html>';
}

async function editPublishedFreeNote(req,res) {
  res.setHeader("Cache-Control","no-store");
  try {
    const token=getBearer(req);
    if (!token) return json(res,401,{error:"Sign in is required."});
    const user=await supabaseUser(token);
    if (!user || !user.id) return json(res,401,{error:"Sign in again."});
    const b=req.body || {};
    if (typeof b.note_id !== "string" || !/^custom-note-[A-Za-z0-9-]{8,100}$/.test(b.note_id) || b.rights_confirmed !== true ||
        typeof b.title !== "string" || typeof b.badge !== "string" || typeof b.content !== "string")
      return json(res,400,{error:"A valid note, text fields and rights confirmation are required."});
    const patch={title:b.title.trim(),badge:b.badge.trim() || "STUDY NOTES",content:b.content.trim()};
    if(!patch.title || patch.title.length>180 || patch.badge.length>80 || patch.content.length<20 || patch.content.length>12000)
      return json(res,400,{error:"Check the public title and description lengths."});
    // Only an owner-confirmed, already approved, stored free note may update its text fields.
    // Price, creator, PDF location, review state and paid listing remain unchanged.
    const filter="study_notes?id=eq."+encodeURIComponent(b.note_id)+"&creator_id=eq."+encodeURIComponent(user.id)+"&price=eq.0&moderation_status=eq.approved&storage_path=not.is.null";
    const rows=await supabaseAdmin(filter+"&select=id", {method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify(patch)});
    if (!Array.isArray(rows) || rows.length!==1 || rows[0].id!==b.note_id) return json(res,404,{error:"No editable published free note belongs to this account."});
    return json(res,200,{saved:true});
  } catch(error) {
    console.error("public note edit failed",error && (error.supabaseCode || error.status) || "upstream_error");
    return json(res,503,{error:"Cloud edit could not be saved."});
  }
}

function sendShareNotFound(res) {
  res.status(404).setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Cache-Control", "no-store");
  return res.send("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"robots\" content=\"noindex\"><title>Note unavailable | FreeCVResume</title><main><h1>Note unavailable</h1><p>This approved PDF listing is not currently available.</p><a href=\"/\">Visit FreeCVResume</a></main></html>");
}

function listParam(values) {
  return "in.(" + values.map(value => encodeURIComponent(String(value)).replace(/[!'()*]/g, character =>
    "%" + character.charCodeAt(0).toString(16).toUpperCase()
  )).join(",") + ")";
}

async function loadMarketplaceHistory(user, mode) {
  if (mode === "creator") {
    const [orders, ledger] = await Promise.all([
      supabaseAdmin("marketplace_orders?select=id,note_id,amount_paise,currency,status,paid_at&creator_user_id=eq." +
        encodeURIComponent(user.id) + "&status=eq.paid&order=paid_at.desc&limit=100"),
      supabaseAdmin("creator_ledger?select=order_id,entry_type,gross_paise,creator_share_paise,platform_share_paise,net_paise,settlement_status,created_at&creator_user_id=eq." +
        encodeURIComponent(user.id) + "&order=created_at.desc&limit=500")
    ]);
    const noteIds = Array.from(new Set((orders || []).map(row => row.note_id).filter(Boolean)));
    const [products, walletRows, verifiedAds] = await Promise.all([
      noteIds.length ? supabaseAdmin("marketplace_products?select=id,title&id=" + listParam(noteIds)) : [],
      supabaseAdmin("study_notes?select=verified_views&creator_id=eq." + encodeURIComponent(user.id) + "&category=neq._chunk"),
      supabaseAdmin("rpc/creator_verified_ad_summary", {
        method: "POST", body: JSON.stringify({ p_creator_user_id: user.id })
      })
    ]);
    const ledgerByOrder = new Map();
    for (const row of ledger || []) {
      const prior = ledgerByOrder.get(row.order_id) || {};
      prior[row.entry_type] = row;
      ledgerByOrder.set(row.order_id, prior);
    }
    const titleByNote = new Map((products || []).map(row => [row.id, row.title]));
    let salesEarningsPaise = 0;
    let salesCount = 0;
    const sales = (orders || []).map(order => {
      const entries = ledgerByOrder.get(order.id) || {};
      const credit = entries.sale_credit;
      if (credit) {
        salesCount += 1;
        salesEarningsPaise += Number(credit.net_paise == null ? credit.creator_share_paise : credit.net_paise);
      }
      const refund = entries.refund_debit;
      if (refund) salesEarningsPaise -= Math.abs(Number(refund.net_paise == null ? refund.creator_share_paise : refund.net_paise));
      const adjustment = entries.adjustment;
      if (adjustment) salesEarningsPaise += Number(adjustment.net_paise || 0);
      return {
        order_id: order.id,
        note_id: order.note_id,
        title: titleByNote.get(order.note_id) || "Study note",
        amount_paise: Number(order.amount_paise),
        creator_share_paise: credit ? Number(credit.creator_share_paise) : 0,
        platform_share_paise: credit ? Number(credit.platform_share_paise) : 0,
        settlement_status: credit ? credit.settlement_status : "ledger_pending",
        paid_at: order.paid_at
      };
    });
    const verifiedViews = (walletRows || []).reduce((total,row) => total + Number(row.verified_views || 0), 0);
    return {
      mode: "creator",
      wallet: {
        sales_count: salesCount,
        sales_earnings_paise: salesEarningsPaise,
        views: verifiedViews,
        ad_earnings_paise: Number(verifiedAds.total_paise || 0)
      },
      sales,
      ad_earnings_by_note: verifiedAds.notes || {}
    };
  }

  if (mode === "buyer") {
    const orders = await supabaseAdmin("marketplace_orders?select=id,note_id,amount_paise,currency,status,paid_at&buyer_user_id=eq." +
      encodeURIComponent(user.id) + "&status=eq.paid&order=paid_at.desc&limit=100");
    const noteIds = Array.from(new Set((orders || []).map(row => row.note_id).filter(Boolean)));
    const [products, entitlements] = await Promise.all([
      noteIds.length ? supabaseAdmin("marketplace_products?select=id,title&id=" + listParam(noteIds)) : [],
      supabaseAdmin("marketplace_entitlements?select=order_id,note_id,granted_at&buyer_user_id=eq." +
        encodeURIComponent(user.id) + "&order=granted_at.desc&limit=200")
    ]);
    const titleByNote = new Map((products || []).map(row => [row.id, row.title]));
    const entitledOrders = new Map((entitlements || []).map(row => [row.order_id, row]));
    return {
      mode: "buyer",
      purchases: (orders || []).map(order => ({
        order_id: order.id,
        note_id: order.note_id,
        title: titleByNote.get(order.note_id) || "Study note",
        amount_paise: Number(order.amount_paise),
        currency: order.currency,
        paid_at: order.paid_at,
        entitled: entitledOrders.has(order.id)
      }))
    };
  }
  return null;
}

module.exports = async function handler(req, res) {
  if (req.method==="POST" && req.query?.examPublish==="1") return require("../_lib/exam-publish").manual(req,res);
  if (["GET","HEAD"].includes(req.method) && req.query?.examPage) return require("../_lib/exam-pages").handler(req,res);
  if (req.method === "GET" && req.query?.examUpdates === "1") return require("../_lib/exam-updates").handler(req,res);
  if (req.method === "PATCH") return editPublishedFreeNote(req,res);
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed" });
  if (String((req.query || {}).directory || "") === "1") {
    try {
      const notes = await loadPublicNoteRows();
      res.setHeader("Content-Type","text/html; charset=utf-8");
      res.setHeader("Cache-Control","public, s-maxage=60, stale-while-revalidate=300");
      res.setHeader("X-Content-Type-Options","nosniff");
      res.setHeader("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
      return res.status(200).send(publicDirectoryHtml(notes));
    } catch(error) {
      res.status(503).setHeader("Content-Type","text/html; charset=utf-8");
      res.setHeader("Cache-Control","no-store");
      res.setHeader("X-Robots-Tag","noindex, nofollow");
      return res.send("<!doctype html><title>Notes temporarily unavailable</title><h1>Notes temporarily unavailable</h1><a href='/'>Home</a>");
    }
  }
  if (String((req.query || {}).sitemap || "") === "1") {
    try {
      const xml = await loadPublicNoteSitemap();
      res.setHeader("Content-Type", "application/xml; charset=utf-8");
      res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=900");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.status(200).send(xml);
    } catch (error) {
      console.error("public note sitemap lookup failed", {
        status: Number.isInteger(error && error.status) ? error.status : undefined,
        code: error && error.supabaseCode
      });
      res.status(503).setHeader("Content-Type", "application/xml; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      return res.send("<?xml version=\"1.0\" encoding=\"UTF-8\"?><urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\"></urlset>");
    }
  }
  const shareId = String((req.query || {}).share || "").trim();
  if (shareId) {
    try {
      const result = await loadPublicShareNote(shareId);
      if (!result) return sendShareNotFound(res);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
      res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      return res.status(200).send(shareHtml(result.note, result.price, await relatedCandidates()));
    } catch (error) {
      console.error("public note share lookup failed", {
        status: Number.isInteger(error && error.status) ? error.status : undefined,
        code: error && error.supabaseCode
      });
      res.status(503).setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      res.setHeader("Cache-Control", "no-store");
      return res.send("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><title>Temporarily unavailable | FreeCVResume</title><main><h1>Note temporarily unavailable</h1><p>Please try this share link again shortly.</p><a href=\"/\">Visit FreeCVResume</a></main></html>");
    }
  }
  res.setHeader("Cache-Control", "no-store");
  try {
    const token = getBearer(req);
    if (!token) return json(res, 401, { error: "Sign in is required." });
    const user = await supabaseUser(token);
    if (!user || !user.id) return json(res, 401, { error: "Your session is invalid or expired." });
    const historyMode = String((req.query || {}).history || "");
    if (historyMode === "creator" || historyMode === "buyer") {
      const history = await loadMarketplaceHistory(user, historyMode);
      return json(res, 200, history);
    }
    const noteId = String((req.query || {}).note_id || "").trim();
    if (!noteId) return json(res, 400, { error: "note_id is required." });
    const rows = await supabaseAdmin(
      "marketplace_entitlements?select=id,note_id,granted_at&buyer_user_id=eq." +
      encodeURIComponent(user.id) + "&note_id=eq." + encodeURIComponent(noteId) + "&limit=1"
    );
    return json(res, 200, { entitled: Array.isArray(rows) && rows.length === 1 });
  } catch (error) {
    console.error("payment account history failed", {
      status: Number.isInteger(error && error.status) ? error.status : undefined,
      code: error && error.supabaseCode
    });
    return json(res, 503, { error: "Could not confirm purchase access." });
  }
};
