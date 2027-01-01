const { json } = require("../_lib/razorpay");
const handlers = {
  view: require("../_lib/pdf-view"),
  free: require("../_lib/payment-routes/free-download"),
  paid: require("../_lib/payment-routes/private-download")
};

module.exports = function handler(req, res) {
  const kind = String((req.query || {}).kind || "");
  if (!Object.hasOwn(handlers, kind)) return json(res, 404, { error: "Download route not found." });
  return handlers[kind](req, res);
};
