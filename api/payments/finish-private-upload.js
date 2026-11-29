const { json, env, getBearer, supabaseUser, supabaseAdmin, verifyPrivatePdfSignature, supabaseServiceHeaders } = require("../_lib/razorpay");
const { setPaidProductState } = require("../_lib/marketplace");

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

    const rows = await supabaseAdmin(
      "study_notes?select=id,creator_id,price,moderation_status,title&id=eq." +
      encodeURIComponent(noteId) + "&limit=1"
    );
    if (!Array.isArray(rows) || !rows.length || !rows[0].creator_id) return json(res, 404, { error: "Study note not found." });
    const note = rows[0];
    if (Number(note.price) <= 0) return json(res, 400, { error: "This endpoint is only for paid notes." });
    if (note.creator_id !== user.id && !(await isAdmin(user.id))) {
      return json(res, 403, { error: "Only the note creator or a verified admin can finalize this PDF." });
    }

    const path = note.creator_id + "/" + noteId + ".pdf";
    const check = await fetch(
      env("SUPABASE_URL") + "/storage/v1/object/info/paid-notes-private/" +
      path.split("/").map(encodeURIComponent).join("/"),
      { headers: supabaseServiceHeaders() }
    );
    if (!check.ok) return json(res, 409, { error: "Uploaded PDF could not be verified in private storage." });

    const info = await check.json();
    const mime = String(info.contentType || info.mimetype || (info.metadata && info.metadata.mimetype) || "").toLowerCase();
    const size = Number(info.contentLength || info.size || (info.metadata && info.metadata.size) || 0);
    if ((mime && mime !== "application/pdf") || (size && size > 52428800)) {
      return json(res, 415, { error: "Only PDF files up to 50 MB are accepted." });
    }
    if (!(await verifyPrivatePdfSignature(path))) {
      return json(res, 415, { error: "Uploaded file is not a valid PDF. The file must begin with the %PDF- signature." });
    }

    const savedRows = await supabaseAdmin("study_notes?id=eq." + encodeURIComponent(noteId), {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ storage_path: path, url: "" })
    });
    if (!Array.isArray(savedRows) || !savedRows.length || savedRows[0].storage_path !== path) {
      throw new Error("Private PDF was verified but the note record did not save its storage path.");
    }

    let marketplaceReady = false;
    if (savedRows[0].moderation_status === "approved") {
      const product = await setPaidProductState(savedRows[0], true);
      marketplaceReady = product.ready;
    }
    return json(res, 200, {
      saved: true,
      pdf_signature_verified: true,
      marketplace_ready: marketplaceReady,
      moderation_status: savedRows[0].moderation_status
    });
  } catch (error) {
    console.error("finish private upload:", error.message);
    return json(res, 503, { error: error.message || "Could not finalize private PDF upload." });
  }
};
