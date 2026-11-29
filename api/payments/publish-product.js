const { json, getBearer, supabaseUser, supabaseAdmin } = require("../_lib/razorpay");
const { getPaidNote, setPaidProductState } = require("../_lib/marketplace");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const token = getBearer(req);
    if (!token) return json(res, 401, { error: "Admin sign-in is required." });
    const user = await supabaseUser(token);
    if (!user || !user.id) return json(res, 401, { error: "Admin session is invalid or expired." });

    // The admin role is read from the protected server-side profile row, never from browser data.
    const profiles = await supabaseAdmin(
      "profiles?select=id,role&id=eq." + encodeURIComponent(user.id) + "&limit=1"
    );
    if (!Array.isArray(profiles) || !profiles.length || profiles[0].role !== "admin") {
      return json(res, 403, { error: "Admin permission is required to publish paid notes." });
    }

    const noteId = String((req.body || {}).note_id || "").trim();
    if (!noteId || noteId.length > 180) return json(res, 400, { error: "A valid note_id is required." });

    const note = await getPaidNote(noteId);
    if (!note) return json(res, 404, { error: "Study note not found." });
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
    console.error("publish paid product:", error.message);
    return json(res, 503, { error: "Could not securely publish this paid note." });
  }
};
