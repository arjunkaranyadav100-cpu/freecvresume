const gcs = require("./gcs-pdf");
const crypto = require("crypto");

function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json; charset=utf-8").send(body);
}
function env(name) {
  const value = process.env[name];
  if (!value) throw new Error("Missing server environment variable: " + name);
  return value;
}
function getBearer(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : "";
}
async function supabaseUser(token) {
  const response = await fetch(env("SUPABASE_URL") + "/auth/v1/user", {
    headers: { apikey: env("SUPABASE_ANON_KEY"), Authorization: "Bearer " + token }
  });
  if (!response.ok) return null;
  return response.json();
}
// Supabase legacy service_role keys are JWTs and require both headers.
// New sb_secret_* keys are opaque and must be sent only in the apikey header.
function serviceRoleKey() {
  const key = env("SUPABASE_SERVICE_ROLE_KEY").trim();
  if (key.startsWith("sb_secret_") && key.length > "sb_secret_".length) return key;
  if (!key.startsWith("eyJ")) {
    const error = new Error("SUPABASE_SERVICE_ROLE_KEY must be a Supabase service-role or secret key.");
    error.code = "SUPABASE_SERVICE_ROLE_INVALID";
    throw error;
  }
  let claims;
  try {
    const payload = key.split(".")[1];
    if (!payload) throw new Error("missing JWT payload");
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch (_) {
    const error = new Error("SUPABASE_SERVICE_ROLE_KEY is not a valid Supabase service-role key.");
    error.code = "SUPABASE_SERVICE_ROLE_INVALID";
    throw error;
  }
  if (!claims || claims.role !== "service_role") {
    const error = new Error("SUPABASE_SERVICE_ROLE_KEY is not configured with the service_role role.");
    error.code = "SUPABASE_SERVICE_ROLE_INVALID";
    throw error;
  }
  return key;
}
function supabaseServiceHeaders(extraHeaders = {}) {
  const serviceKey = serviceRoleKey();
  const headers = {
    "Content-Type": "application/json",
    ...(extraHeaders || {}),
    apikey: serviceKey
  };
  if (serviceKey.startsWith("sb_secret_")) {
    delete headers.Authorization;
  } else {
    headers.Authorization = "Bearer " + serviceKey;
  }
  return headers;
}

async function supabaseAdmin(path, options = {}) {
  const response = await fetch(env("SUPABASE_URL") + "/rest/v1/" + path, {
    ...options,
    headers: supabaseServiceHeaders(options.headers || {})
  });
  const body = await response.text();
  let data = null;
  try { data = body ? JSON.parse(body) : null; } catch (_) { data = body; }
  if (!response.ok) {
    const error = new Error("Supabase request failed (" + response.status + "): " + JSON.stringify(data));
    error.status = response.status;
    if (data && typeof data === "object" &&
        typeof data.code === "string" &&
        /^[A-Z0-9_-]{1,64}$/.test(data.code)) {
      error.supabaseCode = data.code;
    }
    throw error;
  }
  return data;
}
async function verifyPrivatePdfSignature(path, bucket = "paid-notes-private") {
  const parts = String(gcs.relative(path) || "").split("/");
  const owner = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const note = /^custom-note-[A-Za-z0-9-]{8,100}$/;
  const legacy = parts.length === 2 && owner.test(parts[0]) && /^[A-Za-z0-9_-]{1,180}\.pdf$/i.test(parts[1]);
  const versioned = parts.length === 3 && owner.test(parts[0]) && note.test(parts[1]) && owner.test(parts[2].replace(/\.pdf$/i, ""));
  if (!['paid-notes-private', 'notes-private'].includes(bucket) || (!legacy && !versioned)) return false;

  const response = gcs.isCloud(path) ? await gcs.read(bucket,path,{Range:"bytes=0-4"}) : await fetch(
    env("SUPABASE_URL") + "/storage/v1/object/" + bucket + "/" +
      parts.map(encodeURIComponent).join("/"),
    {
      headers: supabaseServiceHeaders({ Range: "bytes=0-4" })
    }
  );
  if (!response.ok || !response.body || typeof response.body.getReader !== "function") {
    if (response.body) {
      try { await response.body.cancel(); } catch (_) {}
    }
    return false;
  }

  const reader = response.body.getReader();
  let prefix = Buffer.alloc(0);
  try {
    while (prefix.length < 5) {
      const chunk = await reader.read();
      if (chunk.done) break;
      prefix = Buffer.concat([prefix, Buffer.from(chunk.value)]);
    }
  } finally {
    try { await reader.cancel(); } catch (_) {}
  }
  return prefix.length >= 5 &&
    prefix.subarray(0, 5).equals(Buffer.from("%PDF-", "ascii"));
}
function razorpaySignature(orderId, paymentId) {
  return crypto.createHmac("sha256", env("RAZORPAY_KEY_SECRET").trim())
    .update(orderId + "|" + paymentId).digest("hex");
}
function safeEqual(a, b) {
  const aa = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
module.exports = {
  json, env, getBearer, supabaseUser, supabaseAdmin, supabaseServiceHeaders,
  verifyPrivatePdfSignature, razorpaySignature, safeEqual
};
