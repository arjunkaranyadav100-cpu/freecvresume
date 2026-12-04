const { json } = require("../_lib/razorpay");
const handlers = {
  free: require("../_lib/payment-routes/free-download"),
  paid: require("../_lib/payment-routes/private-download")
};

module.exports = function handler(req, res) {
  const kind = String((req.query || {}).kind || "");
  if (!handlers[kind]) return json(res, 404, { error: "Download route not found." });
  return handlers[kind](req, res);
};
