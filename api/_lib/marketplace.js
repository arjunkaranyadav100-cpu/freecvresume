const { env, supabaseAdmin, verifyPrivatePdfSignature } = require("./razorpay");

async function getPaidNote(noteId) {
  const rows = await supabaseAdmin(
    "study_notes?select=id,title,price,creator_id,moderation_status,storage_path,url&id=eq." +
    encodeURIComponent(String(noteId)) + "&limit=1"
  );
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

function expectedPrivatePath(note) {
  if (!note || !note.creator_id || !note.id) return "";
  return String(note.creator_id) + "/" + String(note.id) + ".pdf";
}

async function verifyPrivateNotePdf(note) {
  const path = expectedPrivatePath(note);
  if (!path || note.storage_path !== path || String(note.url || "") !== "") return false;
  const serviceKey = require("./razorpay").supabaseServiceKey();
  const response = await fetch(
    env("SUPABASE_URL") + "/storage/v1/object/info/paid-notes-private/" +
    path.split("/").map(encodeURIComponent).join("/"),
    { headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey } }
  );
  if (!response.ok) return false;
  const info = await response.json();
  const mime = String(
    info.contentType || info.mimetype ||
    (info.metadata && info.metadata.mimetype) || ""
  ).toLowerCase();
  const size = Number(info.contentLength || info.size || (info.metadata && info.metadata.size) || 0);
  if (mime && mime !== "application/pdf") return false;
  if (size && size > 52428800) return false;
  return verifyPrivatePdfSignature(path);
}

async function setPaidProductState(note, active) {
  if (!note || Number(note.price) <= 0 || note.moderation_status !== "approved") {
    if (note && note.id) {
      await supabaseAdmin("marketplace_products?id=eq." + encodeURIComponent(note.id), {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ active: false, delivery_ready: false, updated_at: new Date().toISOString() })
      });
    }
    return { ready: false, product: null };
  }

  const amountPaise = Math.round(Number(note.price) * 100);
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 100) {
    throw new Error("Paid note price must be at least ₹1 and a whole number of paise.");
  }

  const ready = active === true && await verifyPrivateNotePdf(note);
  const rows = await supabaseAdmin("marketplace_products?on_conflict=id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({
      id: note.id,
      title: note.title,
      amount_paise: amountPaise,
      currency: "INR",
      creator_user_id: note.creator_id,
      active: !!ready,
      delivery_ready: !!ready,
      updated_at: new Date().toISOString()
    })
  });
  return { ready: !!ready, product: Array.isArray(rows) ? rows[0] || null : rows };
}

module.exports = { getPaidNote, expectedPrivatePath, verifyPrivateNotePdf, setPaidProductState };
