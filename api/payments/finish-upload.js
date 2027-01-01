const { json } = require("../_lib/razorpay");
const handlers = {
  free: require("../_lib/payment-routes/finish-free-upload"),
  paid: require("../_lib/payment-routes/finish-private-upload")
};

module.exports = function handler(req, res) {
  const kind = String((req.query || {}).kind || "");
  if (!handlers[kind]) return json(res, 404, { error: "Upload route not found." });
  return handlers[kind](req, res);
};
