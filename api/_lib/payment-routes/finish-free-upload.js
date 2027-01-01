const { json, getBearer, supabaseUser, supabaseAdmin } = require("../razorpay");
const { hashPrivatePdf, hasCreatorPdfDuplicate, isValidPrivateNotePath } = require("../marketplace");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const token = getBearer(req);
    if (!token) return json(res, 401, { error: "Sign in is required." });
    const user = await supabaseUser(token);
    if (!user || !user.id) return json(res, 401, { error: "Your session is invalid or expired." });
    const noteId = String((req.body || {}).note_id || "").trim();
    if (!/^custom-note-[a-zA-Z0-9-]{8,100}$/.test(noteId)) return json(res, 400, { error: "Invalid note_id." });

    const rows = await supabaseAdmin(
      "study_notes?select=id,creator_id,title,price,moderation_status&id=eq." + encodeURIComponent(noteId) + "&limit=1"
    );
    const note = Array.isArray(rows) && rows.length ? rows[0] : null;
    if (!note || note.creator_id !== user.id) return json(res, 404, { error: "Creator-owned note not found." });
    if (Number(note.price) > 0) return json(res, 400, { error: "Paid PDFs must use private storage." });
    if (note.moderation_status !== "pending") return json(res, 409, { error: "Only pending free notes can finalize an uploaded PDF." });

    const rightsConfirmed = (req.body || {}).rights_confirmed === true;
    // Only free, owner-authenticated, intact PDFs may be published automatically.
    // Paid products and admin moderation remain separate from this route.
    if (rightsConfirmed) {
      const paid = await supabaseAdmin("marketplace_products?select=id&id=eq." + encodeURIComponent(noteId) + "&limit=1");
      if (Array.isArray(paid) && paid.length) return json(res, 409, { error: "Paid products require the paid-note review flow." });
    }
    const path = String((req.body || {}).storage_path || "");
    if (!isValidPrivateNotePath(note.creator_id, noteId, path)) return json(res, 400, { error: "Invalid private PDF upload path." });
    const sha256 = await hashPrivatePdf(path, "notes-private");
    const duplicates = await supabaseAdmin(
      "study_notes?select=id,creator_id,pdf_sha256&creator_id=eq." + encodeURIComponent(note.creator_id) +
      "&pdf_sha256=eq." + encodeURIComponent(sha256) +
      "&id=neq." + encodeURIComponent(noteId) + "&limit=1"
    );
    if (hasCreatorPdfDuplicate(duplicates, note.creator_id, sha256, noteId)) {
      return json(res, 409, { error: "This creator already uploaded this exact PDF.", code: "DUPLICATE_CREATOR_PDF" });
    }

    let saved;
    try {
      const patch = { storage_path: path, url: "", pdf_sha256: sha256 };
      if (rightsConfirmed) {
        patch.moderation_status = "approved";
        patch.moderation_note = "Auto-published after PDF validation and creator rights attestation; subject to takedown.";
      }
      saved = await supabaseAdmin("study_notes?id=eq." + encodeURIComponent(noteId) + "&creator_id=eq." + encodeURIComponent(user.id) + "&price=eq.0&moderation_status=eq.pending", {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(patch)
      });
    } catch (error) {
      if (error && error.supabaseCode === "23505") {
        return json(res, 409, { error: "This creator already uploaded this exact PDF.", code: "DUPLICATE_CREATOR_PDF" });
      }
      throw error;
    }
    if (!Array.isArray(saved) || !saved.length || saved[0].storage_path !== path) {
      throw new Error("Verified PDF metadata could not be saved.");
    }
    return json(res, 200, { saved: true, pdf_signature_verified: true, storage_path: path, moderation_status: saved[0].moderation_status || (rightsConfirmed ? "approved" : "pending") });
  } catch (error) {
    console.error("finish free PDF upload:", error.code || error.status || "upstream_error");
    return json(res, 503, { error: "Could not verify and save the uploaded PDF." });
  }
};
