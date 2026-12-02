const { json, env } = require("../_lib/razorpay");

const PREVIEW_SUPABASE_PROJECT_REF = "tfuenpqfvudwgcytkwmt";

module.exports = function handler(req, res) {
  if (process.env.VERCEL_ENV !== "preview") {
    return json(res, 404, { error: "Preview-only endpoint." });
  }
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });

  try {
    const url = new URL(env("SUPABASE_URL"));
    const expectedHost = PREVIEW_SUPABASE_PROJECT_REF + ".supabase.co";
    if (url.protocol !== "https:" || url.hostname !== expectedHost) {
      return json(res, 503, { error: "Preview Supabase project is not the isolated Preview database." });
    }

    const anonKey = env("SUPABASE_ANON_KEY").trim();
    res.setHeader("Cache-Control", "no-store");
    return json(res, 200, {
      environment: "preview",
      supabase_project_ref: PREVIEW_SUPABASE_PROJECT_REF,
      supabase_url: url.origin,
      supabase_anon_key: anonKey
    });
  } catch (_) {
    return json(res, 503, { error: "Preview Supabase configuration is unavailable." });
  }
};
