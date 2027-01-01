const gcs = require("../gcs-pdf");
const { json, env, getBearer, supabaseUser, supabaseAdmin, supabaseServiceHeaders } = require("../razorpay");
const { hasCreatorPdfDuplicate } = require("../marketplace");
const crypto = require("crypto");
const { maxPrivatePdfBytes, isPrivatePdfSizeAllowed } = require("../pdf-limits");

async function isAdmin(userId) {
  const profiles = await supabaseAdmin("profiles?select=id,role&id=eq." + encodeURIComponent(userId) + "&limit=1");
  return Array.isArray(profiles) && profiles.length === 1 && profiles[0].role === "admin";
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const token = getBearer(req);
    if (!token) return json(res, 401, { error: "Sign in is required." });
    const user = await supabaseUser(token);
    if (!user || !user.id) return json(res, 401, { error: "Your session is invalid or expired." });
    const noteId = String((req.body || {}).note_id || "").trim();
    if (!/^custom-note-[a-zA-Z0-9-]{8,100}$/.test(noteId)) return json(res, 400, { error: "Invalid note_id." });
    const requestedSize = Number((req.body || {}).file_size_bytes || 0);
    const cloud = process.env.GCS_PDF_UPLOADS === "enabled";
    if (cloud && req.body?.supports_gcs !== true) return json(res,409,{error:"Refresh the page before uploading your PDF."});
    if ((cloud || requestedSize) && !isPrivatePdfSizeAllowed(requestedSize)) {
      return json(res, 413, { error: "PDF exceeds the configured private Storage limit.", max_file_size_bytes: maxPrivatePdfBytes() });
    }

    const rows = await supabaseAdmin("study_notes?select=id,creator_id,price&id=eq." + encodeURIComponent(noteId) + "&limit=1");
    if (!Array.isArray(rows) || !rows.length || !rows[0].creator_id) return json(res, 404, { error: "Study note not found." });
    const note = rows[0];
    if (Number(note.price) <= 0) return json(res, 400, { error: "This endpoint is only for paid notes." });
    if (note.creator_id !== user.id && !(await isAdmin(user.id))) {
      return json(res, 403, { error: "Only the note creator or a verified admin can attach this PDF." });
    }

    // This is an early UX check only; finish-private-upload re-hashes the
    // stored bytes and the database unique index is the authoritative guard.
    const requestedHash = String((req.body || {}).pdf_sha256 || "").toLowerCase();
    if (/^[a-f0-9]{64}$/.test(requestedHash)) {
      const duplicates = await supabaseAdmin(
        "study_notes?select=id,creator_id,pdf_sha256&creator_id=eq." + encodeURIComponent(note.creator_id) +
        "&pdf_sha256=eq." + requestedHash + "&id=neq." + encodeURIComponent(noteId) + "&limit=1"
      );
      if (hasCreatorPdfDuplicate(duplicates, note.creator_id, requestedHash, noteId)) {
        return json(res, 409, { error: "This creator already uploaded this exact PDF.", code: "DUPLICATE_CREATOR_PDF" });
      }
    }

    const path = note.creator_id + "/" + noteId + "/" + crypto.randomUUID() + ".pdf";
    const cloudTicket = cloud ? gcs.ticket("paid-notes-private",path,requestedSize) : null;
    // Replacing a paid PDF must stop new checkout/download access until the
    // uploaded bytes are verified and finish-private-upload marks it ready.
    await supabaseAdmin("marketplace_products?id=eq." + encodeURIComponent(noteId), {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ active: false, delivery_ready: false, updated_at: new Date().toISOString() })
    });

    if (cloud) {
      res.setHeader("Cache-Control","no-store");
      return json(res,200,cloudTicket);
    }
    const response = await fetch(
      env("SUPABASE_URL") + "/storage/v1/object/upload/sign/paid-notes-private/" +
      path.split("/").map(encodeURIComponent).join("/"),
      {
        method: "POST",
        headers: supabaseServiceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ upsert: false })
      }
    );
    const result = await response.json();
    if (!response.ok || !result.token) {
      console.error("private upload signed URL:", response.status, result && result.message ? result.message : "no token");
      return json(res, 502, { error: "Could not prepare private PDF upload. Check the server Supabase Secret key and Storage bucket." });
    }
    return json(res, 200, { bucket: "paid-notes-private", path, token: result.token, max_file_size_bytes: maxPrivatePdfBytes() });
  } catch (error) {
    console.error("private upload ticket:", error.code || error.supabaseCode || error.status || "upstream_error");
    return json(res, 503, { error: "Secure PDF upload is unavailable." });
  }
};
