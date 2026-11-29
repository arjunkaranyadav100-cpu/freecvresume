const { json, env, getBearer, supabaseUser, supabaseAdmin, supabaseServiceKey } = require("../_lib/razorpay");
const { getPaidNote, expectedPrivatePath } = require("../_lib/marketplace");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const token = getBearer(req);
    if (!token) return json(res, 401, { error: "Sign in is required." });
    const user = await supabaseUser(token);
    if (!user || !user.id) return json(res, 401, { error: "Your session is invalid or expired." });
    const noteId = String((req.body || {}).note_id || "").trim();
    if (!/^custom-note-[a-zA-Z0-9-]{8,100}$/.test(noteId)) return json(res, 400, { error: "Invalid note_id." });

    const note = await getPaidNote(noteId);
    if (!note) return json(res, 404, { error: "Study note not found." });
    if (Number(note.price) <= 0) return json(res, 400, { error: "This endpoint is only for paid notes." });

    const isOwner = note.creator_id === user.id;
    if (!isOwner) {
      const profiles = await supabaseAdmin("profiles?select=id,role&id=eq." + encodeURIComponent(user.id) + "&limit=1");
      if (!Array.isArray(profiles) || !profiles.length || profiles[0].role !== "admin") {
        return json(res, 403, { error: "Only the note creator or an admin can attach this PDF." });
      }
    }

    const path = expectedPrivatePath(note);
    if (!path) return json(res, 409, { error: "The note is missing its creator account." });
    const serviceKey = supabaseServiceKey();
    const response = await fetch(
      env("SUPABASE_URL") + "/storage/v1/object/upload/sign/paid-notes-private/" +
      path.split("/").map(encodeURIComponent).join("/"),
      {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: "Bearer " + serviceKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ upsert: true })
      }
    );
    const result = await response.json();
    if (!response.ok || !result.token) {
      console.error("private upload signed URL:", response.status, result && result.message ? result.message : "no token");
      return json(res, 502, { error: "Could not prepare private PDF upload. Check the server Supabase Secret key and Storage bucket." });
    }
    return json(res, 200, { bucket: "paid-notes-private", path, token: result.token });
  } catch (error) {
    console.error("private upload ticket:", error.message);
    return json(res, 503, { error: error.message || "Secure PDF upload is unavailable." });
  }
};
