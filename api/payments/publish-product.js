const { json, getBearer, supabaseUser, env, supabaseServiceHeaders } = require("../_lib/razorpay");
const { setPaidProductState } = require("../_lib/marketplace");

async function supabaseUserRequest(token, path, options = {}) {
  const response = await fetch(env("SUPABASE_URL") + "/rest/v1/" + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      apikey: env("SUPABASE_ANON_KEY"),
      Authorization: "Bearer " + token,
      ...(options.headers || {})
    }
  });
  const body = await response.text();
  let data = null;
  try { data = body ? JSON.parse(body) : null; } catch (_) { data = body; }
  if (!response.ok) {
    const error = new Error("Supabase user request failed (" + response.status + "): " + JSON.stringify(data));
    error.status = response.status;
    throw error;
  }
  return data;
}

async function requireAdmin(token) {
  const user = await supabaseUser(token);
  if (!user || !user.id) return { error: "Admin session is invalid or expired." };
  const profiles = await supabaseUserRequest(
    token,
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

      const rows = await supabaseUserRequest(
        token,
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
    const notes = await supabaseUserRequest(
      token,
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
    console.error("paid product/admin action:", error.message);
    return json(res, 503, { error: error.message || "Could not securely update this paid note." });
  }
};
