const gcs = require("../gcs-pdf");
const { json, env, supabaseAdmin, supabaseServiceHeaders, verifyPrivatePdfSignature } = require("../razorpay");
const { isValidPrivateNotePath } = require("../marketplace");
const { maxPrivatePdfBytes } = require("../pdf-limits");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed" });
  try {
    const noteId = String((req.query || {}).note_id || "").trim();
    if (!/^custom-note-[a-zA-Z0-9-]{8,100}$/.test(noteId)) return json(res, 400, { error: "Invalid note_id." });
    const rows = await supabaseAdmin(
      "study_notes?select=id,creator_id,price,moderation_status,storage_path,url&id=eq." +
        encodeURIComponent(noteId) + "&limit=1"
    );
    const note = Array.isArray(rows) && rows.length ? rows[0] : null;
    if (!note || note.price === null || Number(note.price) !== 0 || note.moderation_status !== "approved") {
      return json(res, 404, { error: "Approved free PDF not found." });
    }
    const paidProduct = await supabaseAdmin(
      "marketplace_products?select=id&id=eq." + encodeURIComponent(noteId) + "&limit=1"
    );
    if (Array.isArray(paidProduct) && paidProduct.length) {
      return json(res, 404, { error: "This note is configured as a paid product." });
    }
    const expectedPath = String(note.storage_path || "");
    if (!note.creator_id || !isValidPrivateNotePath(note.creator_id, noteId, expectedPath) || String(note.url || "") !== "") {
      return json(res, 404, { error: "Approved free PDF is not available in private storage." });
    }
    const encodedPath = expectedPath.split("/").map(encodeURIComponent).join("/");
    const infoResponse = gcs.isCloud(expectedPath) ? await gcs.info("notes-private",expectedPath) : await fetch(
      env("SUPABASE_URL") + "/storage/v1/object/info/notes-private/" + encodedPath,
      { headers: supabaseServiceHeaders() }
    );
    if (!infoResponse.ok) return json(res, 404, { error: "Approved free PDF is not available in private storage." });
    const info = await infoResponse.json();
    const mime = String(info.contentType || info.mimetype || (info.metadata && info.metadata.mimetype) || "").toLowerCase();
    const size = Number(info.contentLength || info.size || (info.metadata && info.metadata.size) || 0);
    if ((mime && mime !== "application/pdf") || (size && size > maxPrivatePdfBytes()) ||
        !(await verifyPrivatePdfSignature(expectedPath, "notes-private"))) {
      return json(res, 415, { error: "Stored free PDF failed verification." });
    }
    if (gcs.isCloud(expectedPath)) return gcs.download(res,"notes-private",expectedPath);
    const signedResponse = await fetch(
      env("SUPABASE_URL") + "/storage/v1/object/sign/notes-private/" + encodedPath,
      {
        method: "POST",
        headers: supabaseServiceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ expiresIn: 120 })
      }
    );
    const signed = await signedResponse.json();
    if (!signedResponse.ok || !signed.signedURL) return json(res, 502, { error: "Could not create a secure PDF link." });
    const base = env("SUPABASE_URL");
    const url = signed.signedURL.startsWith("http") ? signed.signedURL : base + "/storage/v1" + signed.signedURL;
    return json(res, 200, { url, expires_in: 120 });
  } catch (error) {
    console.error("free PDF download:", error.code || error.status || "upstream_error");
    return json(res, 503, { error: "Secure free PDF download is unavailable." });
  }
};
