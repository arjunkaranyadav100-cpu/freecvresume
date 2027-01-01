const { json } = require("../_lib/razorpay");
const { maxPrivatePdfBytes } = require("../_lib/pdf-limits");
const handlers = {
  free: require("../_lib/payment-routes/create-free-upload"),
  paid: require("../_lib/payment-routes/create-private-upload"),
  ocr: require("../_lib/cloud-ocr")
};

module.exports = function handler(req, res) {
  const kind = String((req.query || {}).kind || "");
  if (req.method === "GET" && kind === "limits") {
    const maxFileSizeBytes = maxPrivatePdfBytes();
    res.setHeader("Cache-Control", "no-store");
    return json(res, 200, {
      max_file_size_bytes: maxFileSizeBytes,
      max_file_size_mb: Math.floor(maxFileSizeBytes / (1024 * 1024)),
      upload_transport: "direct-private-storage"
    });
  }
  if (!handlers[kind]) return json(res, 404, { error: "Upload route not found." });
  return handlers[kind](req, res);
};
