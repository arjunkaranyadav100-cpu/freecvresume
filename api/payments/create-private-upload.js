const { json, env, getBearer, supabaseUser, supabaseAdmin, supabaseServiceHeaders } = require("../_lib/razorpay");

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

    const rows = await supabaseAdmin("study_notes?select=id,creator_id,price&id=eq." + encodeURIComponent(noteId) + "&limit=1");
    if (!Array.isArray(rows) || !rows.length || !rows[0].creator_id) return json(res, 404, { error: "Study note not found." });
    const note = rows[0];
    if (Number(note.price) <= 0) return json(res, 400, { error: "This endpoint is only for paid notes." });
    if (note.creator_id !== user.id && !(await isAdmin(user.id))) {
      return json(res, 403, { error: "Only the note creator or a verified admin can attach this PDF." });
    }

    const path = note.creator_id + "/" + noteId + ".pdf";
    const response = await fetch(
      env("SUPABASE_URL") + "/storage/v1/object/upload/sign/paid-notes-private/" +
      path.split("/").map(encodeURIComponent).join("/"),
      {
        method: "POST",
        headers: supabaseServiceHeaders({ "Content-Type": "application/json" }),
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
