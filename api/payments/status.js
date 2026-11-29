function tokenRole(value) {
  try {
    const parts = String(value || "").split(".");
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return payload && typeof payload.role === "string" ? payload.role : null;
  } catch (_) {
    return null;
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).setHeader("Content-Type", "application/json").send({ error: "Method not allowed" });
  const environment = process.env.VERCEL_ENV || "unknown";
  const keyId = process.env.RAZORPAY_KEY_ID || "";
  const expectedPrefix = environment === "production" ? "rzp_live_" : environment === "preview" ? "rzp_test_" : "";
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const serviceRoleClaim = tokenRole(serviceRole);
  const mode = keyId.startsWith("rzp_live_") ? "live" : keyId.startsWith("rzp_test_") ? "test" : "unknown";
  const body = {
    environment,
    razorpay: {
      key_configured: Boolean(keyId),
      mode,
      mode_matches_environment: expectedPrefix ? keyId.startsWith(expectedPrefix) : null,
      secret_configured: Boolean(process.env.RAZORPAY_KEY_SECRET),
      webhook_secret_configured: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET)
    },
    supabase: {
      url_configured: Boolean(process.env.SUPABASE_URL),
      anon_key_configured: Boolean(process.env.SUPABASE_ANON_KEY),
      service_role_key_configured: Boolean(serviceRole),
      service_role_claim: serviceRoleClaim || "unrecognized",
      service_role_valid: serviceRoleClaim === "service_role"
    }
  };
  return res.status(200).setHeader("Cache-Control", "no-store").setHeader("Content-Type", "application/json").send(body);
};
