const gcs = require("../gcs-pdf");
const { json, env, getBearer, supabaseUser, supabaseAdmin, supabaseServiceHeaders } = require("../razorpay");
const { hasCreatorPdfDuplicate } = require("../marketplace");
const crypto = require("crypto");
const { maxPrivatePdfBytes, isPrivatePdfSizeAllowed } = require("../pdf-limits");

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

    const rows = await supabaseAdmin(
      "study_notes?select=id,creator_id,price,moderation_status&id=eq." + encodeURIComponent(noteId) + "&limit=1"
    );
    const note = Array.isArray(rows) && rows.length ? rows[0] : null;
    if (!note || note.creator_id !== user.id) return json(res, 404, { error: "Creator-owned note not found." });
    if (Number(note.price) > 0) return json(res, 400, { error: "Paid PDFs must use the paid private upload route." });
    if (note.moderation_status !== "pending") return json(res, 409, { error: "Only pending free notes can upload or replace a PDF." });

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
    if (cloud) {
      res.setHeader("Cache-Control","no-store");
      return json(res,200,gcs.ticket("notes-private",path,requestedSize));
    }
    const response = await fetch(
      env("SUPABASE_URL") + "/storage/v1/object/upload/sign/notes-private/" +
        path.split("/").map(encodeURIComponent).join("/"),
      {
        method: "POST",
        headers: supabaseServiceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ upsert: false })
      }
    );
    const result = await response.json();
    if (!response.ok || !result.token) {
      console.error("free PDF signed upload:", response.status, "signed_upload_unavailable");
      return json(res, 502, { error: "Could not prepare the private PDF upload." });
    }
    return json(res, 200, { bucket: "notes-private", path, token: result.token, max_file_size_bytes: maxPrivatePdfBytes() });
  } catch (error) {
    console.error("free PDF upload ticket:", error.code || error.status || "upstream_error");
    return json(res, 503, { error: "Secure PDF upload is unavailable." });
  }
};
