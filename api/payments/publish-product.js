const { json, getBearer, supabaseUser, supabaseAdmin } = require("../_lib/razorpay");
const { getPaidNote, setPaidProductState } = require("../_lib/marketplace");

async function requireAdmin(token) {
  const user = await supabaseUser(token);
  if (!user || !user.id) return { error: "Admin session is invalid or expired." };
  const profiles = await supabaseAdmin(
    "profiles?select=id,role&id=eq." + encodeURIComponent(user.id) + "&limit=1"
  );
  if (!Array.isArray(profiles) || !profiles.length || profiles[0].role !== "admin") {
    return { error: "Admin permission is required." };
  }
  return { user };
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const token = getBearer(req);
    if (!token) return json(res, 401, { error: "Admin sign-in is required." });
    const auth = await requireAdmin(token);
    if (!auth.user) return json(res, 403, { error: auth.error });

    const body = req.body || {};
    const action = String(body.action || "publish");
    const noteId = String(body.note_id || "").trim();
    if (!noteId || noteId.length > 180) return json(res, 400, { error: "A valid note_id is required." });

    const note = await getPaidNote(noteId);
    if (!note) return json(res, 404, { error: "Study note not found." });

    // Server-side moderation replaces browser writes blocked by the secure RLS policy.
    // Keep this action on the existing route so Vercel Hobby stays within 12 functions.
    if (action === "moderate") {
      const status = String(body.status || "");
      const reason = String(body.reason || "").trim().slice(0, 1000);
      if (!["pending", "approved", "rejected"].includes(status)) {
        return json(res, 400, { error: "Invalid moderation status." });
      }
      if (status === "rejected" && !reason) {
        return json(res, 400, { error: "A rejection reason is required." });
      }
      const updatedRows = await supabaseAdmin("study_notes?id=eq." + encodeURIComponent(noteId), {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          moderation_status: status,
          moderation_note: reason || null,
          moderated_at: new Date().toISOString(),
          moderated_by: auth.user.id
        })
      });
      if (!Array.isArray(updatedRows) || !updatedRows.length) {
        throw new Error("The moderation status was not saved.");
      }

      const updatedNote = updatedRows[0];
      let checkoutReady = false;
      let needsPdf = false;
      if (Number(updatedNote.price) > 0) {
        const productResult = await setPaidProductState(updatedNote, status === "approved");
        checkoutReady = productResult.ready;
        needsPdf = status === "approved" && !checkoutReady;
      }
      return json(res, 200, {
        updated: true,
        moderation_status: status,
        checkout_ready: checkoutReady,
        needs_pdf: needsPdf
      });
    }

    if (action !== "publish") return json(res, 400, { error: "Unsupported admin action." });
    if (note.moderation_status !== "approved") {
      return json(res, 409, { error: "Approve the note before publishing it for paid checkout." });
    }
    if (Number(note.price) <= 0) return json(res, 400, { error: "This note is not a paid note." });
    const productResult = await setPaidProductState(note, true);
    if (!productResult.ready) {
      return json(res, 409, { error: "The original PDF is not verified in private storage. Attach the PDF before publishing checkout." });
    }
    return json(res, 200, {
      published: true,
      pdf_signature_verified: true,
      product: productResult.product
    });
  } catch (error) {
    console.error("paid product/admin action:", error.message);
    return json(res, 503, { error: error.message || "Could not securely update this paid note." });
  }
};
