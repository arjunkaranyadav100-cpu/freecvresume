const { json, env, getBearer, supabaseUser, supabaseAdmin, verifyPrivatePdfSignature } = require("../_lib/razorpay");
const { isValidPrivateNotePath } = require("../_lib/marketplace");
const { buildPurchaseReturnPath } = require("../_lib/payment-return");

module.exports = async function handler(req, res) {
  // Diagnostics are restricted to signed-in admins and return only boolean status.
  if (req.method === "GET" && String((req.query || {}).diagnostics || "") === "1") {
    let diagnosticsStage = "authentication";
    try {
      const token = getBearer(req);
      if (!token) return json(res, 401, { error: "Admin sign-in is required.", code: "AUTH_REQUIRED" });
      const user = await supabaseUser(token);
      if (!user || !user.id) return json(res, 401, { error: "Preview session is invalid or expired.", code: "INVALID_SESSION" });
      diagnosticsStage = "admin_profile";
      const profiles = await supabaseAdmin(
        "profiles?select=role&id=eq." + encodeURIComponent(user.id) + "&limit=1"
      );
      if (!Array.isArray(profiles) || !profiles.length || profiles[0].role !== "admin") {
        return json(res, 403, { error: "Admin permission is required.", code: "ADMIN_REQUIRED" });
      }
    } catch (error) {
      // Log only safe metadata; never log credentials, tokens, request headers, or raw response bodies.
      const upstreamStatus = Number(error && error.status);
      const upstreamCode = String(error && error.supabaseCode || "");
      const safeUpstreamCode = /^[A-Z0-9_-]{1,64}$/.test(upstreamCode) ? upstreamCode : "";
      let code = "DIAGNOSTICS_UNAVAILABLE";
      if (diagnosticsStage === "admin_profile") {
        if (upstreamStatus === 401 || safeUpstreamCode === "UNAUTHORIZED_INVALID_API_KEY") {
          code = "SUPABASE_SERVICE_ROLE_INVALID";
        } else if (upstreamStatus === 403) {
          code = "SUPABASE_SERVICE_ROLE_FORBIDDEN";
        } else if (upstreamStatus === 404) {
          code = "SUPABASE_PROFILE_LOOKUP_FAILED";
        } else if (upstreamStatus >= 500) {
          code = "SUPABASE_UPSTREAM_ERROR";
        } else {
          code = "SUPABASE_ADMIN_LOOKUP_FAILED";
        }
      } else if (diagnosticsStage === "authentication") {
        code = "SUPABASE_AUTH_LOOKUP_FAILED";
      }
      const safeStatus = Number.isInteger(upstreamStatus) ? upstreamStatus : null;
      console.error("payment diagnostics failed", {
        stage: diagnosticsStage, code, upstreamStatus: safeStatus, upstreamCode: safeUpstreamCode || undefined
      });
      return json(res, 503, {
        error: "Diagnostics unavailable.",
        code,
        stage: diagnosticsStage,
        upstream_status: safeStatus,
        upstream_code: safeUpstreamCode || undefined
      });
    }
    const environment = process.env.VERCEL_ENV || "unknown";
    const keyId = String(process.env.RAZORPAY_KEY_ID || "").trim();
    const expectedPrefix = environment === "production" ? "rzp_live_" : environment === "preview" ? "rzp_test_" : "";
    const serviceRole = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
    const mode = keyId.startsWith("rzp_live_") ? "live" : keyId.startsWith("rzp_test_") ? "test" : "unknown";
    let adminKeyAccess = false;
    try {
      // A row-limited read verifies that the server key can access a private table without exposing its data.
      await supabaseAdmin("marketplace_entitlements?select=id&limit=1");
      adminKeyAccess = true;
    } catch (_) {}
    return json(res, 200, {
      environment,
      razorpay: {
        key_configured: Boolean(keyId),
        mode,
        mode_matches_environment: expectedPrefix ? keyId.startsWith(expectedPrefix) : null,
        secret_configured: Boolean(String(process.env.RAZORPAY_KEY_SECRET || "").trim()),
        webhook_secret_configured: Boolean(String(process.env.RAZORPAY_WEBHOOK_SECRET || "").trim())
      },
      supabase: {
        url_configured: Boolean(process.env.SUPABASE_URL),
        anon_key_configured: Boolean(process.env.SUPABASE_ANON_KEY),
        service_role_key_configured: Boolean(serviceRole),
        service_role_valid: Boolean(serviceRole) && adminKeyAccess,
        entitlements_table_access: adminKeyAccess
      }
    });
  }
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const token = getBearer(req);
    if (!token) return json(res, 401, { error: "Sign in is required before checkout." });
    const user = await supabaseUser(token);
    if (!user || !user.id) return json(res, 401, { error: "Your session is invalid or expired." });

    // Reject Test Mode keys on Production and Live keys on Preview before creating any order.
    const keyId = env("RAZORPAY_KEY_ID").trim();
    const keySecret = env("RAZORPAY_KEY_SECRET").trim();
    const expectedPrefix = process.env.VERCEL_ENV === "production" ? "rzp_live_" :
      process.env.VERCEL_ENV === "preview" ? "rzp_test_" : "";
    if (expectedPrefix && !keyId.startsWith(expectedPrefix)) {
      return json(res, 503, { error: "Razorpay key mode does not match this deployment. No order was created." });
    }
    // Production orders stay disabled until the Live webhook signature is configured.
    if (process.env.VERCEL_ENV === "production" && !String(process.env.RAZORPAY_WEBHOOK_SECRET || "").trim()) {
      return json(res, 503, { error: "Live payment webhook is not configured yet. No order was created." });
    }

    const noteId = String((req.body || {}).note_id || "").trim();
    if (!noteId) return json(res, 400, { error: "note_id is required." });

    // Only an admin-published catalog row is purchasable. Never accept price/creator from the browser.
    const products = await supabaseAdmin(
      "marketplace_products?select=id,title,amount_paise,currency,active,delivery_ready,creator_user_id&id=eq." +
      encodeURIComponent(noteId) + "&active=eq.true&delivery_ready=eq.true&limit=1"
    );
    if (!Array.isArray(products) || !products.length) {
      return json(res, 404, { error: "This note is not approved for secure PDF delivery and checkout yet." });
    }
    const product = products[0];
    const purchaseState = await findCompletedPurchase(noteId, user.id);
    if (purchaseState.entitled) {
      return json(res, 409, { error: "You already have access to this note.", entitled: true });
    }
    if (purchaseState.paidOrder) {
      return json(res, 409, {
        error: "A captured payment for this note is already recorded, but access needs review. Contact support before trying again.",
        entitled: false
      });
    }
    const amount = Number(product.amount_paise);
    if (!Number.isSafeInteger(amount) || amount < 100) {
      return json(res, 400, { error: "Invalid product price configuration." });
    }
    const currency = String(product.currency || "INR").toUpperCase();
    if (currency !== "INR") return json(res, 400, { error: "Only INR checkout is currently supported." });
    if (product.creator_user_id === user.id) {
      return json(res, 403, { error: "Creator cannot purchase their own note." });
    }

    // Re-check the approved note and its actual private PDF object before an order is created.
    const notes = await supabaseAdmin(
      "study_notes?select=id,title,price,creator_id,moderation_status,storage_path,url&id=eq." +
      encodeURIComponent(noteId) + "&limit=1"
    );
    if (!Array.isArray(notes) || !notes.length) {
      return json(res, 404, { error: "The study note record is unavailable." });
    }
    const note = notes[0];
    const expectedPath = String(note.storage_path || "");
    if (note.moderation_status !== "approved" ||
        Number(note.price) * 100 !== amount ||
        !note.creator_id ||
        !isValidPrivateNotePath(note.creator_id, noteId, expectedPath) ||
        String(note.url || "") !== "") {
      return json(res, 409, { error: "The original PDF is not verified for secure delivery yet. No payment order was created." });
    }
    if (!(await verifyPrivatePdfSignature(expectedPath))) {
      return json(res, 409, { error: "The private PDF is missing or invalid. No payment order was created." });
    }

    // Reuse an active/failed order so repeated clicks and payment retries do not create a second payable order.
    const reusableOrder = await findReusableOrder(noteId, user.id, amount, currency, keyId, keySecret, product.title);
    if (reusableOrder) {
      if (reusableOrder.conflict) {
        return json(res, 409, { error: "An earlier payment order could not be safely reused. No new order was created." });
      }
      return json(res, 200, reusableOrder);
    }

    const receipt = "fcv_" + cryptoRandomId();
    const rpResponse = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(keyId + ":" + keySecret).toString("base64"),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ amount, currency, receipt, notes: {
        note_id: noteId,
        buyer_user_id: user.id,
        return_path: buildPurchaseReturnPath(noteId)
      } })
    });
    const rpOrder = await rpResponse.json();
    if (!rpResponse.ok || !rpOrder.id) {
      console.error("create-order Razorpay response:", rpResponse.status, rpOrder && rpOrder.error && rpOrder.error.code);
      return json(res, 502, { error: "Payment provider could not create the order. No payment was taken." });
    }

    try {
      await supabaseAdmin("rpc/create_marketplace_order", {
        method: "POST",
        body: JSON.stringify({
          p_razorpay_order_id: rpOrder.id,
          p_note_id: noteId,
          p_buyer_user_id: user.id,
          p_amount_paise: amount,
          p_currency: currency
        })
      });
    } catch (error) {
      // A concurrent checkout may have won the reservation lock. Return that order rather than exposing this orphaned provider order.
      const winner = await findReusableOrder(noteId, user.id, amount, currency, keyId, keySecret, product.title);
      if (winner && !winner.conflict) return json(res, 200, winner);
      const completedPurchase = await findCompletedPurchase(noteId, user.id);
      if (completedPurchase.entitled) {
        return json(res, 409, { error: "You already have access to this note.", entitled: true });
      }
      if (completedPurchase.paidOrder) {
        return json(res, 409, {
          error: "A captured payment for this note is already recorded, but access needs review. Contact support before trying again.",
          entitled: false
        });
      }
      throw error;
    }

    return json(res, 200, {
      order_id: rpOrder.id, amount: rpOrder.amount, currency: rpOrder.currency,
      key_id: keyId, product_title: product.title,
      note_id: noteId, return_path: buildPurchaseReturnPath(noteId)
    });
  } catch (error) {
    console.error("create-order:", error.message);
    return json(res, 503, { error: "Secure checkout is temporarily unavailable. No payment was taken." });
  }
};

async function findCompletedPurchase(noteId, buyerId) {
  const [entitlements, paidOrders] = await Promise.all([
    supabaseAdmin(
      "marketplace_entitlements?select=id&buyer_user_id=eq." + encodeURIComponent(buyerId) +
      "&note_id=eq." + encodeURIComponent(noteId) + "&limit=1"
    ),
    supabaseAdmin(
      "marketplace_orders?select=id&buyer_user_id=eq." + encodeURIComponent(buyerId) +
      "&note_id=eq." + encodeURIComponent(noteId) + "&status=eq.paid&limit=1"
    )
  ]);
  return {
    entitled: Array.isArray(entitlements) && entitlements.length > 0,
    paidOrder: Array.isArray(paidOrders) && paidOrders.length > 0
  };
}

async function findReusableOrder(noteId, buyerId, amount, currency, keyId, keySecret, productTitle) {
  const rows = await supabaseAdmin(
    "marketplace_orders?select=razorpay_order_id,amount_paise,currency,status&buyer_user_id=eq." +
    encodeURIComponent(buyerId) + "&note_id=eq." + encodeURIComponent(noteId) +
    "&status=in.(created,failed)&order=created_at.desc&limit=1"
  );
  if (!Array.isArray(rows) || !rows.length) return null;

  const orderId = String(rows[0].razorpay_order_id || "");
  if (!orderId || Number(rows[0].amount_paise) !== amount || String(rows[0].currency).toUpperCase() !== currency) {
    return { conflict: true };
  }

  const response = await fetch("https://api.razorpay.com/v1/orders/" + encodeURIComponent(orderId), {
    headers: { Authorization: "Basic " + Buffer.from(keyId + ":" + keySecret).toString("base64") }
  });
  let providerOrder = {};
  try { providerOrder = await response.json(); } catch (_) {}
  if (!response.ok ||
      providerOrder.id !== orderId ||
      Number(providerOrder.amount) !== amount ||
      String(providerOrder.currency || "").toUpperCase() !== currency ||
      !providerOrder.notes ||
      String(providerOrder.notes.note_id || "") !== noteId ||
      String(providerOrder.notes.buyer_user_id || "") !== buyerId ||
      !["created", "attempted"].includes(providerOrder.status)) {
    return { conflict: true };
  }

  return {
    order_id: orderId,
    amount: providerOrder.amount,
    currency: providerOrder.currency,
    key_id: keyId,
    product_title: productTitle,
    note_id: noteId,
    return_path: buildPurchaseReturnPath(noteId),
    reused: true
  };
}

function cryptoRandomId() {
  return require("crypto").randomBytes(8).toString("hex");
}
