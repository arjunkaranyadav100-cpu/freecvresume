const { json, getBearer, supabaseUser, supabaseAdmin } = require("../_lib/razorpay");
const { getPaidNote, setPaidProductState } = require("../_lib/marketplace");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const token = getBearer(req);
    if (!token) return json(res, 401, { error: "Admin sign-in is required." });
    const user = await supabaseUser(token);
    if (!user || !user.id) return json(res, 401, { error: "Admin session is invalid or expired." });

    const profiles = await supabaseAdmin("profiles?select=id,role&id=eq." + encodeURIComponent(user.id) + "&limit=1");
    if (!Array.isArray(profiles) || !profiles.length || profiles[0].role !== "admin") {
      return json(res, 403, { error: "Admin permission is required." });
    }

    const noteId = String((req.body || {}).note_id || "").trim();
    const status = String((req.body || {}).status || "");
    const reason = String((req.body || {}).reason || "").trim().slice(0, 1000);
    if (!noteId || noteId.length > 180) return json(res, 400, { error: "A valid note_id is required." });
    if (!["pending", "approved", "rejected"].includes(status)) return json(res, 400, { error: "Invalid moderation status." });
    if (status === "rejected" && !reason) return json(res, 400, { error: "A rejection reason is required." });

    const note = await getPaidNote(noteId);
    if (!note) return json(res, 404, { error: "Study note not found." });
    const updatedRows = await supabaseAdmin("study_notes?id=eq." + encodeURIComponent(noteId), {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        moderation_status: status,
        moderation_note: reason || null,
        moderated_at: new Date().toISOString(),
        moderated_by: user.id
      })
    });
    if (!Array.isArray(updatedRows) || !updatedRows.length) {
      throw new Error("The moderation status was not saved.");
    }

    const updatedNote = updatedRows[0];
    let checkoutReady = false;
    let needsPdf = false;
    if (Number(updatedNote.price) > 0) {
      if (status === "approved") {
        const productResult = await setPaidProductState(updatedNote, true);
        checkoutReady = productResult.ready;
        needsPdf = !checkoutReady;
      } else {
        await setPaidProductState(updatedNote, false);
      }
    }
    return json(res, 200, {
      updated: true,
      moderation_status: status,
      checkout_ready: checkoutReady,
      needs_pdf: needsPdf
    });
  } catch (error) {
    console.error("moderate note:", error.message);
    return json(res, 503, { error: error.message || "Could not update note moderation." });
  }
};
