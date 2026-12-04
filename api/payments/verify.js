const { json, env, getBearer, supabaseUser, supabaseAdmin, razorpaySignature, safeEqual } = require("../_lib/razorpay");
const { buildPurchaseReturnPath } = require("../_lib/payment-return");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const token = getBearer(req);
    if (!token) return json(res, 401, { error: "Sign in is required." });
    const user = await supabaseUser(token);
    if (!user || !user.id) return json(res, 401, { error: "Your session is invalid or expired." });

    const keyId = env("RAZORPAY_KEY_ID").trim();
    const keySecret = env("RAZORPAY_KEY_SECRET").trim();
    const expectedPrefix = process.env.VERCEL_ENV === "production" ? "rzp_live_" :
      process.env.VERCEL_ENV === "preview" ? "rzp_test_" : "";
    if (expectedPrefix && !keyId.startsWith(expectedPrefix)) {
      return json(res, 503, { error: "Razorpay key mode does not match this deployment. PDF remains locked." });
    }

    const body = req.body || {};
    const orderId = String(body.razorpay_order_id || "");
    const paymentId = String(body.razorpay_payment_id || "");
    const signature = String(body.razorpay_signature || "");
    if (!orderId || !paymentId || !signature) return json(res, 400, { error: "Payment verification fields are incomplete." });
    if (!safeEqual(razorpaySignature(orderId, paymentId), signature)) {
      return json(res, 400, { error: "Payment signature is invalid." });
    }

    const paymentResponse = await fetch("https://api.razorpay.com/v1/payments/" + encodeURIComponent(paymentId), {
      headers: { Authorization: "Basic " + Buffer.from(keyId + ":" + keySecret).toString("base64") }
    });
    const payment = await paymentResponse.json();
    if (!paymentResponse.ok || payment.order_id !== orderId || payment.status !== "captured" || payment.currency !== "INR") {
      return json(res, 409, { error: "Payment is not captured. The PDF remains locked." });
    }
    if (String(payment.amount) === "" || !Number.isSafeInteger(Number(payment.amount))) {
      return json(res, 400, { error: "Invalid captured amount." });
    }

    // Resolve the canonical return target from the server-owned order row.
    // Never accept a browser-supplied URL or let it redirect to an arbitrary host.
    const orderRows = await supabaseAdmin(
      "marketplace_orders?select=note_id,buyer_user_id&razorpay_order_id=eq." +
      encodeURIComponent(orderId) + "&buyer_user_id=eq." + encodeURIComponent(user.id) + "&limit=1"
    );
    if (!Array.isArray(orderRows) || !orderRows.length || !orderRows[0].note_id ||
        orderRows[0].buyer_user_id !== user.id) {
      return json(res, 404, { error: "Payment order was not found for this buyer." });
    }
    const noteId = String(orderRows[0].note_id);
    const returnPath = buildPurchaseReturnPath(noteId);

    const result = await supabaseAdmin("rpc/complete_marketplace_payment", {
      method: "POST",
      body: JSON.stringify({
        p_razorpay_order_id: orderId,
        p_razorpay_payment_id: paymentId,
        p_buyer_user_id: user.id,
        p_amount_paise: Number(payment.amount),
        p_gateway_fee_paise: Number.isSafeInteger(Number(payment.fee)) ? Number(payment.fee) : null,
        p_gateway_tax_paise: Number.isSafeInteger(Number(payment.tax)) ? Number(payment.tax) : null
      })
    });
    return json(res, 200, { verified: true, result, note_id: noteId, return_path: returnPath });
  } catch (error) {
    console.error("payment verify:", error.message);
    return json(res, 503, { error: "We could not verify this payment. The PDF will remain locked until verification succeeds." });
  }
};
