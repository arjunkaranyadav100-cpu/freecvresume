const { json, getBearer, supabaseUser, supabaseAdmin } = require("../_lib/razorpay");
const { setPaidProductState } = require("../_lib/marketplace");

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

    if (action === "moderate") {
      const status = String(body.status || "");
      const reason = String(body.reason || "").trim().slice(0, 1000);
      if (!["pending", "approved", "rejected"].includes(status)) {
        return json(res, 400, { error: "Invalid moderation status." });
      }
      if (status === "rejected" && !reason) return json(res, 400, { error: "A rejection reason is required." });

      const rows = await supabaseAdmin(
        "study_notes?id=eq." + encodeURIComponent(noteId) + "&select=id,title,price,creator_id,moderation_status,storage_path,url",
        {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            moderation_status: status,
            moderation_note: reason || null,
            moderated_at: new Date().toISOString(),
            moderated_by: auth.user.id
          })
        }
      );
      if (!Array.isArray(rows) || !rows.length) throw new Error("The moderation status was not saved.");

      const updatedNote = rows[0];
      let checkoutReady = false;
      let needsPdf = false;
      let checkoutError = "";
      if (Number(updatedNote.price) > 0) {
        try {
          const product = await setPaidProductState(updatedNote, status === "approved");
          checkoutReady = product.ready;
          needsPdf = status === "approved" && !checkoutReady;
        } catch (error) {
          checkoutError = "Approval saved; secure checkout setup still needs attention.";
          console.error("moderation product sync:", error.message);
        }
      }
      return json(res, 200, {
        updated: true,
        moderation_status: status,
        checkout_ready: checkoutReady,
        needs_pdf: needsPdf,
        checkout_error: checkoutError || undefined
      });
    }

    if (action !== "publish") return json(res, 400, { error: "Unsupported admin action." });
    const notes = await supabaseAdmin(
      "study_notes?select=id,title,price,creator_id,moderation_status,storage_path,url&id=eq." +
        encodeURIComponent(noteId) + "&limit=1"
    );
    const note = Array.isArray(notes) && notes.length ? notes[0] : null;
    if (!note) return json(res, 404, { error: "Study note not found." });
    if (note.moderation_status !== "approved") return json(res, 409, { error: "Approve the note before publishing it for paid checkout." });
    if (Number(note.price) <= 0) return json(res, 400, { error: "This note is not a paid note." });
    const product = await setPaidProductState(note, true);
    if (!product.ready) {
      return json(res, 409, { error: "The original PDF is not verified in private storage. Attach the PDF before publishing checkout." });
    }
    return json(res, 200, { published: true, pdf_signature_verified: true, product: product.product });
  } catch (error) {
    const code = error && error.code === "SUPABASE_SERVICE_ROLE_INVALID"
      ? "SUPABASE_SERVICE_ROLE_INVALID"
      : error && error.status === 401
        ? "SUPABASE_SERVICE_ROLE_ACCESS_FAILED"
        : error && error.status === 403
          ? "SUPABASE_SERVICE_ROLE_FORBIDDEN"
          : "ADMIN_OPERATION_FAILED";
    console.error("paid product/admin action:", code);
    return json(res, 503, { error: "Could not securely update this note.", code });
  }
};
