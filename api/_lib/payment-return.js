function buildPurchaseReturnPath(noteId) {
  const id = String(noteId || "");
  if (!/^custom-note-[A-Za-z0-9-]{8,100}$/.test(id)) {
    throw new Error("A valid purchased note ID is required for the return path.");
  }
  return "/?shared_note_id=" + encodeURIComponent(id) + "&purchase_return=1";
}

module.exports = { buildPurchaseReturnPath };
