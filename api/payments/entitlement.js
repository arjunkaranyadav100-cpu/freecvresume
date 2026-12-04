const { json, getBearer, supabaseUser, supabaseAdmin } = require("../_lib/razorpay");

function listParam(values) {
  return "in.(" + values.map(value => encodeURIComponent(String(value)).replace(/[!'()*]/g, character =>
    "%" + character.charCodeAt(0).toString(16).toUpperCase()
  )).join(",") + ")";
}

async function loadMarketplaceHistory(user, mode) {
  if (mode === "creator") {
    const [orders, ledger] = await Promise.all([
      supabaseAdmin("marketplace_orders?select=id,note_id,amount_paise,currency,status,paid_at&creator_user_id=eq." +
        encodeURIComponent(user.id) + "&status=eq.paid&order=paid_at.desc&limit=100"),
      supabaseAdmin("creator_ledger?select=order_id,entry_type,gross_paise,creator_share_paise,platform_share_paise,net_paise,settlement_status,created_at&creator_user_id=eq." +
        encodeURIComponent(user.id) + "&order=created_at.desc&limit=500")
    ]);
    const noteIds = Array.from(new Set((orders || []).map(row => row.note_id).filter(Boolean)));
    const [products, walletRows] = await Promise.all([
      noteIds.length ? supabaseAdmin("marketplace_products?select=id,title&id=" + listParam(noteIds)) : [],
      supabaseAdmin("creator_wallets?select=views,ad_earnings&creator_id=eq." + encodeURIComponent(user.id) + "&limit=1")
    ]);
    const ledgerByOrder = new Map();
    for (const row of ledger || []) {
      const prior = ledgerByOrder.get(row.order_id) || {};
      prior[row.entry_type] = row;
      ledgerByOrder.set(row.order_id, prior);
    }
    const titleByNote = new Map((products || []).map(row => [row.id, row.title]));
    let salesEarningsPaise = 0;
    let salesCount = 0;
    const sales = (orders || []).map(order => {
      const entries = ledgerByOrder.get(order.id) || {};
      const credit = entries.sale_credit;
      if (credit) {
        salesCount += 1;
        salesEarningsPaise += Number(credit.net_paise == null ? credit.creator_share_paise : credit.net_paise);
      }
      const refund = entries.refund_debit;
      if (refund) salesEarningsPaise -= Math.abs(Number(refund.net_paise == null ? refund.creator_share_paise : refund.net_paise));
      const adjustment = entries.adjustment;
      if (adjustment) salesEarningsPaise += Number(adjustment.net_paise || 0);
      return {
        order_id: order.id,
        note_id: order.note_id,
        title: titleByNote.get(order.note_id) || "Study note",
        amount_paise: Number(order.amount_paise),
        creator_share_paise: credit ? Number(credit.creator_share_paise) : 0,
        platform_share_paise: credit ? Number(credit.platform_share_paise) : 0,
        settlement_status: credit ? credit.settlement_status : "ledger_pending",
        paid_at: order.paid_at
      };
    });
    const wallet = Array.isArray(walletRows) && walletRows[0] || {};
    return {
      mode: "creator",
      wallet: {
        sales_count: salesCount,
        sales_earnings_paise: salesEarningsPaise,
        views: Number(wallet.views || 0),
        ad_earnings_paise: Math.round(Number(wallet.ad_earnings || 0) * 100)
      },
      sales
    };
  }

  if (mode === "buyer") {
    const orders = await supabaseAdmin("marketplace_orders?select=id,note_id,amount_paise,currency,status,paid_at&buyer_user_id=eq." +
      encodeURIComponent(user.id) + "&status=eq.paid&order=paid_at.desc&limit=100");
    const noteIds = Array.from(new Set((orders || []).map(row => row.note_id).filter(Boolean)));
    const [products, entitlements] = await Promise.all([
      noteIds.length ? supabaseAdmin("marketplace_products?select=id,title&id=" + listParam(noteIds)) : [],
      supabaseAdmin("marketplace_entitlements?select=order_id,note_id,granted_at&buyer_user_id=eq." +
        encodeURIComponent(user.id) + "&order=granted_at.desc&limit=200")
    ]);
    const titleByNote = new Map((products || []).map(row => [row.id, row.title]));
    const entitledOrders = new Map((entitlements || []).map(row => [row.order_id, row]));
    return {
      mode: "buyer",
      purchases: (orders || []).map(order => ({
        order_id: order.id,
        note_id: order.note_id,
        title: titleByNote.get(order.note_id) || "Study note",
        amount_paise: Number(order.amount_paise),
        currency: order.currency,
        paid_at: order.paid_at,
        entitled: entitledOrders.has(order.id)
      }))
    };
  }
  return null;
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed" });
  res.setHeader("Cache-Control", "no-store");
  try {
    const token = getBearer(req);
    if (!token) return json(res, 401, { error: "Sign in is required." });
    const user = await supabaseUser(token);
    if (!user || !user.id) return json(res, 401, { error: "Your session is invalid or expired." });
    const historyMode = String((req.query || {}).history || "");
    if (historyMode === "creator" || historyMode === "buyer") {
      const history = await loadMarketplaceHistory(user, historyMode);
      return json(res, 200, history);
    }
    const noteId = String((req.query || {}).note_id || "").trim();
    if (!noteId) return json(res, 400, { error: "note_id is required." });
    const rows = await supabaseAdmin(
      "marketplace_entitlements?select=id,note_id,granted_at&buyer_user_id=eq." +
      encodeURIComponent(user.id) + "&note_id=eq." + encodeURIComponent(noteId) + "&limit=1"
    );
    return json(res, 200, { entitled: Array.isArray(rows) && rows.length === 1 });
  } catch (error) {
    console.error("payment account history failed", {
      status: Number.isInteger(error && error.status) ? error.status : undefined,
      code: error && error.supabaseCode
    });
    return json(res, 503, { error: "Could not confirm purchase access." });
  }
};
