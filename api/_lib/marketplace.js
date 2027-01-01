const gcs = require("./gcs-pdf");
const { env, supabaseAdmin, verifyPrivatePdfSignature, supabaseServiceHeaders } = require("./razorpay");
const crypto = require("crypto");
const { maxPrivatePdfBytes } = require("./pdf-limits");

async function getPaidNote(noteId) {
  const rows = await supabaseAdmin(
    "study_notes?select=id,title,price,creator_id,moderation_status,storage_path,url&id=eq." +
    encodeURIComponent(String(noteId)) + "&limit=1"
  );
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

function expectedPrivatePath(note) {
  if (!note || !note.creator_id || !note.id) return "";
  const path = String(note.storage_path || "");
  return isValidPrivateNotePath(note.creator_id, note.id, path) ? path : "";
}

function isValidPrivateNotePath(creatorId, noteId, path) {
  const parts = String(gcs.relative(path) || "").split("/");
  const owner = String(creatorId || "");
  const id = String(noteId || "");
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
  if (parts.length === 2) return parts[0] === owner && parts[1] === id + ".pdf";
  return parts.length === 3 && parts[0] === owner && parts[1] === id &&
    new RegExp("^" + uuid + "\\.pdf$", "i").test(parts[2]);
}

async function verifyPrivateNotePdf(note) {
  const path = expectedPrivatePath(note);
  if (!path || note.storage_path !== path || String(note.url || "") !== "") return false;
  const response = gcs.isCloud(path) ? await gcs.info("paid-notes-private",path) : await fetch(
    env("SUPABASE_URL") + "/storage/v1/object/info/paid-notes-private/" +
    path.split("/").map(encodeURIComponent).join("/"),
    { headers: supabaseServiceHeaders() }
  );
  if (!response.ok) return false;
  const info = await response.json();
  const mime = String(
    info.contentType || info.mimetype ||
    (info.metadata && info.metadata.mimetype) || ""
  ).toLowerCase();
  const size = Number(info.contentLength || info.size || (info.metadata && info.metadata.size) || 0);
  if ((mime && mime !== "application/pdf") || (size && size > maxPrivatePdfBytes())) return false;
  return verifyPrivatePdfSignature(path);
}

async function hashStoredPdf(bucket, path) {
  const parts = String(gcs.relative(path) || "").split("/");
  if (!['paid-notes-private', 'notes-private'].includes(bucket) || !parts.length ||
      parts.some(part => !part || part === '.' || part === '..' || /[\\\u0000-\u001f]/.test(part))) {
    throw new Error("PDF storage path is invalid.");
  }
  const response = gcs.isCloud(path) ? await gcs.read(bucket,path) : await fetch(
    env("SUPABASE_URL") + "/storage/v1/object/" + bucket + "/" +
      parts.map(encodeURIComponent).join("/"),
    { headers: supabaseServiceHeaders() }
  );
  if (!response.ok || !response.body || typeof response.body.getReader !== "function") {
    if (response.body) { try { await response.body.cancel(); } catch (_) {} }
    const error = new Error("Private PDF could not be read for verification.");
    error.status = response.status;
    throw error;
  }
  const reader = response.body.getReader();
  const digest = crypto.createHash("sha256");
  let size = 0;
  let prefix = Buffer.alloc(0);
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const bytes = Buffer.from(chunk.value);
      size += bytes.length;
      if (size > maxPrivatePdfBytes()) {
        try { await reader.cancel(); } catch (_) {}
        throw new Error("Private PDF exceeds the configured Storage upload limit.");
      }
      if (prefix.length < 5) prefix = Buffer.concat([prefix, bytes.subarray(0, 5 - prefix.length)]);
      digest.update(bytes);
    }
  } finally {
    try { reader.releaseLock(); } catch (_) {}
  }
  if (size < 200 || !prefix.subarray(0, 5).equals(Buffer.from("%PDF-", "ascii"))) {
    throw new Error("Uploaded file is not a valid PDF.");
  }
  return digest.digest("hex");
}

async function hashPrivatePdf(path, bucket = "paid-notes-private") {
  const parts = String(gcs.relative(path) || "").split("/");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const legacy = parts.length === 2 && uuid.test(parts[0]) && /^[A-Za-z0-9_-]{1,180}\.pdf$/i.test(parts[1]);
  const versioned = parts.length === 3 && uuid.test(parts[0]) && /^custom-note-[A-Za-z0-9-]{8,100}$/.test(parts[1]) && uuid.test(parts[2].replace(/\.pdf$/i, ""));
  if (!legacy && !versioned) {
    throw new Error("Private PDF path is invalid.");
  }
  return hashStoredPdf(bucket, path);
}

function hasCreatorPdfDuplicate(rows, creatorId, pdfSha256, excludedNoteId) {
  const hash = String(pdfSha256 || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash) || !creatorId || !Array.isArray(rows)) return false;
  return rows.some(row => row && String(row.creator_id || "") === String(creatorId) &&
    String(row.id || "") !== String(excludedNoteId || "") &&
    String(row.pdf_sha256 || "").toLowerCase() === hash);
}

function splitMarketplaceRevenue(grossPaise) {
  if (!Number.isSafeInteger(grossPaise) || grossPaise <= 0) {
    throw new Error("Captured gross amount must be a positive safe integer in paise.");
  }
  const gross = BigInt(grossPaise);
  // Nearest paise, ties up: round(gross * 4 / 5). The platform receives the
  // remainder, so the two shares always add back to the captured gross.
  const creator = (8n * gross + 5n) / 10n;
  const platform = gross - creator;
  return { creator_share_paise: Number(creator), platform_share_paise: Number(platform) };
}

async function setPaidProductState(note, active) {
  const amountPaise = Math.round(Number(note && note.price) * 100);
  if (!note || !note.id || !note.creator_id || !Number.isSafeInteger(amountPaise) || amountPaise < 100) {
    throw new Error("Paid note is missing its creator, ID or valid INR price.");
  }
  const ready = active === true &&
    note.moderation_status === "approved" &&
    await verifyPrivateNotePdf(note);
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

module.exports = { getPaidNote, expectedPrivatePath, isValidPrivateNotePath, verifyPrivateNotePdf, hashPrivatePdf, hashStoredPdf, hasCreatorPdfDuplicate, splitMarketplaceRevenue, setPaidProductState };
