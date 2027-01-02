const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { afterEach, beforeEach, test } = require("node:test");

// Mock only: construct an unsigned, deliberately invalid JWT for intercepted fetches.
const serviceRoleTestKey = [
  Buffer.from(JSON.stringify({ alg: "none", typ: "TEST-ONLY" })).toString("base64url"),
  Buffer.from(JSON.stringify({ role: "service_role", aud: "unit-test.invalid" })).toString("base64url"),
  "not-a-valid-signature"
].join(".");

const originalFetch = global.fetch;
const originalEnv = {};
const envNames = [
  "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_STORAGE_MAX_UPLOAD_BYTES", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET", "VERCEL_ENV"
];

beforeEach(() => {
  for (const name of envNames) originalEnv[name] = process.env[name];
  Object.assign(process.env, {
    SUPABASE_URL: "https://supabase.test",
    SUPABASE_ANON_KEY: "anon-test-key",
    SUPABASE_SERVICE_ROLE_KEY: serviceRoleTestKey,
    RAZORPAY_KEY_ID: "rzp_test_key",
    RAZORPAY_KEY_SECRET: "razorpay-test-secret",
    RAZORPAY_WEBHOOK_SECRET: "webhook-test-secret",
    VERCEL_ENV: "preview"
  });
});

afterEach(() => {
  global.fetch = originalFetch;
  for (const name of envNames) {
    if (originalEnv[name] === undefined) delete process.env[name];
    else process.env[name] = originalEnv[name];
  }
});

function response(status, body) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() { return text ? JSON.parse(text) : {}; },
    async text() { return text; }
  };
}

function mockResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    send(body) { this.body = body; return this; }
  };
}

function req(method, { headers = {}, body = {}, query = {} } = {}) {
  return { method, headers, body, query };
}

function authResponse(url, options) {
  assert.equal(url, "https://supabase.test/auth/v1/user");
  assert.equal(options.headers.Authorization, "Bearer buyer-access-token");
  return response(200, { id: "buyer-123" });
}

test("Preview test-status route exposes only public config for the isolated Supabase project", async () => {
  process.env.SUPABASE_URL = "https://tfuenpqfvudwgcytkwmt.supabase.co";
  process.env.SUPABASE_ANON_KEY = "preview-publishable-key";
  const handler = require("../api/payments/test-fixture-status");
  const res = mockResponse();

  await handler(req("GET", { query: { mode: "preview-config" } }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.equal(res.body.environment, "preview");
  assert.equal(res.body.supabase_project_ref, "tfuenpqfvudwgcytkwmt");
  assert.equal(res.body.supabase_url, process.env.SUPABASE_URL);
  assert.equal(res.body.supabase_anon_key, process.env.SUPABASE_ANON_KEY);
  assert.equal(res.body.auth_redirect_url, "https://test-webhook.freecvresume.co.in/payment-test-preview.html");
  assert.equal(Object.hasOwn(res.body, "SUPABASE_SERVICE_ROLE_KEY"), false);
});

test("Preview test-status config refuses a Production Supabase URL", async () => {
  process.env.SUPABASE_URL = "https://uwdxigjbfljrssjqvfou.supabase.co";
  const handler = require("../api/payments/test-fixture-status");
  const res = mockResponse();

  await handler(req("GET", { query: { mode: "preview-config" } }), res);

  assert.equal(res.statusCode, 503);
  assert.match(res.body.error, /isolated Preview database/);
});

test("Preview test-status config route is unavailable outside Preview", async () => {
  process.env.VERCEL_ENV = "production";
  const handler = require("../api/payments/test-fixture-status");
  const res = mockResponse();

  await handler(req("GET", { query: { mode: "preview-config" } }), res);

  assert.equal(res.statusCode, 404);
  assert.equal(res.body.error, "Preview-only endpoint.");
});

test("payment diagnostics return 401 when no admin bearer token is supplied", async () => {
  const handler = require("../api/payments/create-order");
  const res = mockResponse();

  await handler(req("GET", { query: { diagnostics: "1" } }), res);

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, "AUTH_REQUIRED");
});

test("payment diagnostics return 401 for an invalid session", async () => {
  global.fetch = async () => response(401, { message: "invalid token" });
  const handler = require("../api/payments/create-order");
  const res = mockResponse();

  await handler(req("GET", { headers: { authorization: "Bearer expired-token" }, query: { diagnostics: "1" } }), res);

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, "INVALID_SESSION");
});

test("payment diagnostics return 403 to a signed-in non-admin", async () => {
  global.fetch = async (url) => {
    if (String(url).endsWith("/auth/v1/user")) return response(200, { id: "user-123" });
    if (String(url).includes("/rest/v1/profiles?")) return response(200, [{ role: "buyer" }]);
    throw new Error("Unexpected request: " + url);
  };
  const handler = require("../api/payments/create-order");
  const res = mockResponse();

  await handler(req("GET", { headers: { authorization: "Bearer valid-user-token" }, query: { diagnostics: "1" } }), res);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, "ADMIN_REQUIRED");
});

test("diagnostics classify an invalid Supabase service key without exposing it", async () => {
  global.fetch = async (url) => {
    if (String(url).endsWith("/auth/v1/user")) return response(200, { id: "admin-123" });
    if (String(url).includes("/rest/v1/profiles?")) return response(401, { code: "UNAUTHORIZED_INVALID_API_KEY" });
    throw new Error("Unexpected request: " + url);
  };
  const handler = require("../api/payments/create-order");
  const res = mockResponse();

  await handler(req("GET", { headers: { authorization: "Bearer valid-admin-token" }, query: { diagnostics: "1" } }), res);

  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, "SUPABASE_SERVICE_ROLE_INVALID");
  assert.equal(res.body.stage, "admin_profile");
  assert.equal(res.body.upstream_status, 401);
  assert.equal(res.body.upstream_code, "UNAUTHORIZED_INVALID_API_KEY");
  assert.doesNotMatch(JSON.stringify(res.body), /service-role-test-key|valid-admin-token/);
});

test("diagnostics classify Supabase upstream failures safely", async () => {
  global.fetch = async (url) => {
    if (String(url).endsWith("/auth/v1/user")) return response(200, { id: "admin-123" });
    if (String(url).includes("/rest/v1/profiles?")) return response(500, { message: "database failure" });
    throw new Error("Unexpected request: " + url);
  };
  const handler = require("../api/payments/create-order");
  const res = mockResponse();

  await handler(req("GET", { headers: { authorization: "Bearer valid-admin-token" }, query: { diagnostics: "1" } }), res);

  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, "SUPABASE_UPSTREAM_ERROR");
  assert.equal(res.body.stage, "admin_profile");
  assert.equal(res.body.upstream_status, 500);
  assert.doesNotMatch(JSON.stringify(res.body), /service-role-test-key|database failure|valid-admin-token/);
});

test("Supabase service-key headers support legacy JWT and new secret key formats", () => {
  const { supabaseServiceHeaders } = require("../api/_lib/razorpay");
  process.env.SUPABASE_SERVICE_ROLE_KEY = serviceRoleTestKey;
  const legacy = supabaseServiceHeaders();
  assert.equal(legacy.apikey, serviceRoleTestKey);
  assert.equal(legacy.Authorization, "Bearer " + serviceRoleTestKey);

  process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_preview-test";
  const current = supabaseServiceHeaders();
  assert.equal(current.apikey, "sb_secret_preview-test");
  assert.equal(Object.hasOwn(current, "Authorization"), false);
});

test("Supabase admin helper rejects a publishable or anon JWT as a service key", () => {
  const { supabaseServiceHeaders } = require("../api/_lib/razorpay");
  const anonKey = "eyJhbGciOiJub25lIn0.eyJyb2xlIjoiYW5vbiJ9.signature";
  process.env.SUPABASE_SERVICE_ROLE_KEY = anonKey;
  assert.throws(
    () => supabaseServiceHeaders(),
    error => error.code === "SUPABASE_SERVICE_ROLE_INVALID" && !error.message.includes(anonKey)
  );
});

test("private PDF hashing verifies the stored bytes and uses the service-role headers", async () => {
  const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(280, 65)]);
  const expected = crypto.createHash("sha256").update(pdf).digest("hex");
  global.fetch = async (url, options) => {
    assert.equal(url, "https://supabase.test/storage/v1/object/paid-notes-private/11111111-1111-4111-8111-111111111111/custom-note-abcdefgh/33333333-3333-4333-8333-333333333333.pdf");
    assert.equal(options.headers.apikey, serviceRoleTestKey);
    assert.equal(options.headers.Authorization, "Bearer " + serviceRoleTestKey);
    const body = new ReadableStream({ start(controller) { controller.enqueue(pdf); controller.close(); } });
    return { ok: true, status: 200, body };
  };
  const { hashPrivatePdf } = require("../api/_lib/marketplace");
  assert.equal(await hashPrivatePdf("11111111-1111-4111-8111-111111111111/custom-note-abcdefgh/33333333-3333-4333-8333-333333333333.pdf"), expected);
});

test("private note paths accept legacy and immutable per-upload objects only for their owner and note", () => {
  const { isValidPrivateNotePath } = require("../api/_lib/marketplace");
  const creator = "11111111-1111-4111-8111-111111111111";
  const note = "custom-note-abcdefgh";
  assert.equal(isValidPrivateNotePath(creator, note, creator + "/" + note + ".pdf"), true);
  assert.equal(isValidPrivateNotePath(creator, note, creator + "/" + note + "/33333333-3333-4333-8333-333333333333.pdf"), true);
  assert.equal(isValidPrivateNotePath(creator, note, "22222222-2222-4222-8222-222222222222/" + note + "/33333333-3333-4333-8333-333333333333.pdf"), false);
  assert.equal(isValidPrivateNotePath(creator, note, creator + "/custom-note-otherid/33333333-3333-4333-8333-333333333333.pdf"), false);
  assert.equal(isValidPrivateNotePath(creator, note, creator + "/" + note + "/../secret.pdf"), false);
});

test("duplicate PDF rule is creator plus exact hash only", () => {
  const { hasCreatorPdfDuplicate } = require("../api/_lib/marketplace");
  const samePdf = "a".repeat(64);
  const differentPdf = "b".repeat(64);
  const anotherPdf = "c".repeat(64);
  const rows = [
    { id: "note-a", creator_id: "creator-a", pdf_sha256: samePdf, title: "History Topic A", category: "history" },
    { id: "note-b", creator_id: "creator-b", pdf_sha256: samePdf, title: "History Topic A", category: "history" },
    { id: "note-c", creator_id: "creator-a", pdf_sha256: differentPdf, title: "History Topic A", category: "history" }
  ];
  assert.equal(hasCreatorPdfDuplicate(rows, "creator-a", samePdf, "new-note"), true);
  assert.equal(hasCreatorPdfDuplicate(rows, "creator-b", samePdf, "new-note"), true);
  assert.equal(hasCreatorPdfDuplicate(rows, "creator-c", samePdf, "new-note"), false);
  assert.equal(hasCreatorPdfDuplicate(rows, "creator-a", differentPdf, "new-note"), true);
  assert.equal(hasCreatorPdfDuplicate(rows, "creator-a", anotherPdf, "new-note"), false);
  assert.equal(hasCreatorPdfDuplicate(rows, "creator-a", differentPdf, "note-c"), false);
  assert.equal(hasCreatorPdfDuplicate(rows, "creator-a", "", "new-note"), false);
});

test("Admin moderation uses service-role database access only after verifying the caller", async () => {
  const handler = require("../api/payments/publish-product");
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/auth/v1/user")) {
      assert.equal(options.headers.Authorization, "Bearer admin-access-token");
      return response(200, { id: "admin-123" });
    }
    if (String(url).includes("/rest/v1/profiles?")) {
      assert.equal(options.headers.apikey, serviceRoleTestKey);
      assert.equal(options.headers.Authorization, "Bearer " + serviceRoleTestKey);
      return response(200, [{ role: "admin" }]);
    }
    if (String(url).includes("/rest/v1/study_notes?") && options.method === "PATCH") {
      assert.equal(options.headers.apikey, serviceRoleTestKey);
      assert.equal(options.headers.Authorization, "Bearer " + serviceRoleTestKey);
      assert.deepEqual(JSON.parse(options.body), {
        moderation_status: "approved", moderation_note: null,
        moderated_at: JSON.parse(options.body).moderated_at, moderated_by: "admin-123"
      });
      return response(200, [{ id: "custom-note-abcdefgh", title: "Note", price: 0, creator_id: "creator-1", moderation_status: "approved" }]);
    }
    throw new Error("Unexpected request: " + url);
  };
  const res = mockResponse();
  await handler(req("POST", {
    headers: { authorization: "Bearer admin-access-token" },
    body: { action: "moderate", note_id: "custom-note-abcdefgh", status: "approved" }
  }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.updated, true);
  assert.equal(calls.filter(c => c.url.includes("/rest/v1/" )).length, 2);
});

test("free PDF finalization hashes stored bytes and records only verified metadata", async () => {
  const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(280, 66)]);
  const sha256 = crypto.createHash("sha256").update(pdf).digest("hex");
  const ownerId = "22222222-2222-4222-8222-222222222222";
  const objectPath = ownerId + "/custom-note-abcdefgh/33333333-3333-4333-8333-333333333333.pdf";
  const handler = require("../api/_lib/payment-routes/finish-free-upload");
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/auth/v1/user")) return response(200, { id: ownerId });
    if (String(url).includes("/storage/v1/object/notes-private/")) {
      assert.equal(options.headers.apikey, serviceRoleTestKey);
      const body = new ReadableStream({ start(controller) { controller.enqueue(pdf); controller.close(); } });
      return { ok: true, status: 200, body };
    }
    if (String(url).includes("/rest/v1/study_notes?select=id,creator_id,title,price,moderation_status")) {
      return response(200, [{ id: "custom-note-abcdefgh", creator_id: ownerId, title: "History A", price: 0, moderation_status: "pending" }]);
    }
    if (String(url).includes("/rest/v1/study_notes?select=id,creator_id,pdf_sha256")) return response(200, []);
    if (String(url).includes("/rest/v1/study_notes?id=eq.custom-note-abcdefgh")) {
      const body = JSON.parse(options.body);
      assert.equal(body.pdf_sha256, sha256);
      assert.match(body.storage_path, new RegExp("^"+ownerId+"/custom-note-abcdefgh/[0-9a-f-]{36}\\.pdf$"));
      assert.equal(body.url, "");
      return response(200, [{ storage_path: body.storage_path }]);
    }
    throw new Error("Unexpected request: " + url);
  };
  const res = mockResponse();
  await handler(req("POST", {headers:{authorization:"Bearer buyer-access-token"},body:{note_id:"custom-note-abcdefgh",storage_path:objectPath}}), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.saved, true);
  assert.equal(res.body.pdf_signature_verified, true);
  assert.equal(res.body.storage_path, objectPath);
});

test("creator free-PDF upload uses a signed token for the private bucket", async () => {
  const ownerId="22222222-2222-4222-8222-222222222222";
  const handler=require("../api/_lib/payment-routes/create-free-upload");
  global.fetch=async(url,options={})=>{
    const target=String(url);
    if(target.endsWith("/auth/v1/user"))return response(200,{id:ownerId});
    if(target.includes("/rest/v1/study_notes?select=id,creator_id,price,moderation_status"))
      return response(200,[{id:"custom-note-abcdefgh",creator_id:ownerId,price:0,moderation_status:"pending"}]);
    if(target.includes("/storage/v1/object/upload/sign/notes-private/")){
      assert.match(target,new RegExp("^https://supabase\\.test/storage/v1/object/upload/sign/notes-private/"+ownerId+"/custom-note-abcdefgh/[0-9a-f-]{36}\\.pdf$"));
      assert.equal(options.method,"POST");
      assert.equal(options.headers.apikey,serviceRoleTestKey);
      assert.deepEqual(JSON.parse(options.body),{upsert:false});
      return response(200,{token:"one-time-signed-upload-token"});
    }
    throw new Error("Unexpected request: "+target);
  };
  const res=mockResponse();
  await handler(req("POST",{headers:{authorization:"Bearer buyer-access-token"},body:{note_id:"custom-note-abcdefgh"}}),res);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.bucket,"notes-private");
  assert.match(res.body.path,new RegExp("^"+ownerId+"/custom-note-abcdefgh/[0-9a-f-]{36}\\.pdf$"));
  assert.equal(res.body.token,"one-time-signed-upload-token");
});

test("PDF upload limit defaults to the current 50 MiB tier and supports the configured 150 MiB boundary", () => {
  const { DEFAULT_PRIVATE_PDF_MAX_BYTES, HARD_PRIVATE_PDF_MAX_BYTES, maxPrivatePdfBytes, isPrivatePdfSizeAllowed } = require("../api/_lib/pdf-limits");
  delete process.env.SUPABASE_STORAGE_MAX_UPLOAD_BYTES;
  assert.equal(maxPrivatePdfBytes(), 50 * 1024 * 1024);
  assert.equal(isPrivatePdfSizeAllowed(DEFAULT_PRIVATE_PDF_MAX_BYTES), true);
  assert.equal(isPrivatePdfSizeAllowed(DEFAULT_PRIVATE_PDF_MAX_BYTES + 1), false);

  process.env.SUPABASE_STORAGE_MAX_UPLOAD_BYTES = String(HARD_PRIVATE_PDF_MAX_BYTES);
  assert.equal(maxPrivatePdfBytes(), 150 * 1024 * 1024);
  assert.equal(isPrivatePdfSizeAllowed(HARD_PRIVATE_PDF_MAX_BYTES), true);
  assert.equal(isPrivatePdfSizeAllowed(HARD_PRIVATE_PDF_MAX_BYTES + 1), false);

  process.env.SUPABASE_STORAGE_MAX_UPLOAD_BYTES = String(HARD_PRIVATE_PDF_MAX_BYTES + 1);
  assert.equal(maxPrivatePdfBytes(), DEFAULT_PRIVATE_PDF_MAX_BYTES, "invalid configuration must fail closed to the supported tier");
});

test("streamed PDF verification accepts exactly 150 MiB and rejects the next byte", async () => {
  const { hashStoredPdf } = require("../api/_lib/marketplace");
  const { HARD_PRIVATE_PDF_MAX_BYTES } = require("../api/_lib/pdf-limits");
  process.env.SUPABASE_STORAGE_MAX_UPLOAD_BYTES = String(HARD_PRIVATE_PDF_MAX_BYTES);
  const chunk = Buffer.alloc(6 * 1024 * 1024, 65);
  Buffer.from("%PDF-", "ascii").copy(chunk, 0);
  const path = "123e4567-e89b-12d3-a456-426614174000/custom-note-purchased123/123e4567-e89b-12d3-a456-426614174001.pdf";

  for (const trailingBytes of [0, 1]) {
    let reads = 0;
    const fullChunks = Math.floor(HARD_PRIVATE_PDF_MAX_BYTES / chunk.length);
    const remainder = HARD_PRIVATE_PDF_MAX_BYTES - fullChunks * chunk.length;
    global.fetch = async () => ({
      ok: true,
      body: {
        getReader() {
          return {
            async read() {
              if (reads < fullChunks) { reads++; return { done: false, value: chunk }; }
              if (reads === fullChunks && remainder) { reads++; return { done: false, value: chunk.subarray(0, remainder) }; }
              if (trailingBytes && reads === fullChunks + (remainder ? 1 : 0)) {
                reads++; return { done: false, value: new Uint8Array([65]) };
              }
              return { done: true };
            },
            async cancel() {}
          };
        }
      }
    });
    if (trailingBytes) {
      await assert.rejects(hashStoredPdf("paid-notes-private", path), /configured Storage upload limit/);
    } else {
      assert.match(await hashStoredPdf("paid-notes-private", path), /^[a-f0-9]{64}$/);
    }
  }
});

test("upload limit route exposes only the safe effective byte limit", async () => {
  delete process.env.SUPABASE_STORAGE_MAX_UPLOAD_BYTES;
  const handler = require("../api/payments/create-upload");
  const res = mockResponse();
  await handler(req("GET", { query: { kind: "limits" } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.equal(res.body.max_file_size_bytes, 50 * 1024 * 1024);
  assert.equal(res.body.max_file_size_mb, 50);
  assert.equal(res.body.upload_transport, "direct-private-storage");
  assert.equal(Object.hasOwn(res.body, "SUPABASE_SERVICE_ROLE_KEY"), false);
});

test("legacy upload and download URLs dispatch through shared Production functions", async () => {
  for (const [route, method, kind] of [
    ["create-upload", "GET", "free"], ["create-upload", "GET", "paid"],
    ["finish-upload", "GET", "free"], ["finish-upload", "GET", "paid"],
    ["download", "POST", "free"], ["download", "POST", "paid"]
  ]) {
    const handler = require("../api/payments/" + route);
    const res = mockResponse();
    await handler(req(method, { query: { kind } }), res);
    assert.equal(res.statusCode, 405, route + " did not dispatch " + kind);
  }
  const res = mockResponse();
  await require("../api/payments/create-upload")(req("POST", { query: { kind: "other" } }), res);
  assert.equal(res.statusCode, 404);
});

test("Production routing keeps legacy PDF API URLs mapped to their shared handler modes", () => {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "vercel.json"), "utf8"));
  const routes = new Map(config.rewrites.map(item => [item.source, item.destination]));
  assert.equal(routes.get("/api/payments/create-free-upload"), "/api/payments/create-upload?kind=free");
  assert.equal(routes.get("/api/payments/create-private-upload"), "/api/payments/create-upload?kind=paid");
  assert.equal(routes.get("/api/payments/finish-free-upload"), "/api/payments/finish-upload?kind=free");
  assert.equal(routes.get("/api/payments/finish-private-upload"), "/api/payments/finish-upload?kind=paid");
  assert.equal(routes.get("/api/payments/free-download"), "/api/payments/download?kind=free");
  assert.equal(routes.get("/api/payments/private-download"), "/api/payments/download?kind=paid");
});

test("paid creator upload issues a one-time immutable private path and disables checkout during replacement", async () => {
  const ownerId = "11111111-1111-4111-8111-111111111111";
  const calls = [];
  const handler = require("../api/_lib/payment-routes/create-private-upload");
  global.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push({ target, options });
    if (target.endsWith("/auth/v1/user")) return response(200, { id: ownerId });
    if (target.includes("/rest/v1/study_notes?select=id,creator_id,price")) {
      return response(200, [{ id: "custom-note-abcdefgh", creator_id: ownerId, price: 19 }]);
    }
    if (target.includes("/rest/v1/marketplace_products?id=eq.custom-note-abcdefgh")) {
      assert.equal(options.method, "PATCH");
      assert.deepEqual(JSON.parse(options.body), { active: false, delivery_ready: false, updated_at: JSON.parse(options.body).updated_at });
      return response(200, []);
    }
    if (target.includes("/storage/v1/object/upload/sign/paid-notes-private/")) {
      assert.match(target, new RegExp("^https://supabase\\.test/storage/v1/object/upload/sign/paid-notes-private/" + ownerId + "/custom-note-abcdefgh/[0-9a-f-]{36}\\.pdf$"));
      assert.deepEqual(JSON.parse(options.body), { upsert: false });
      return response(200, { token: "one-time-paid-upload-token" });
    }
    throw new Error("Unexpected request: " + target);
  };
  const res = mockResponse();
  await handler(req("POST", { headers: { authorization: "Bearer buyer-access-token" }, body: { note_id: "custom-note-abcdefgh" } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.bucket, "paid-notes-private");
  assert.equal(res.body.token, "one-time-paid-upload-token");
  assert.match(res.body.path, new RegExp("^" + ownerId + "/custom-note-abcdefgh/[0-9a-f-]{36}\\.pdf$"));
  const disableIndex = calls.findIndex(call => call.target.includes("marketplace_products?id="));
  const signedIndex = calls.findIndex(call => call.target.includes("/object/upload/sign/"));
  assert.ok(disableIndex >= 0 && signedIndex > disableIndex);
});

test("paid PDF finalization blocks the same creator’s exact PDF before publishing metadata", async () => {
  const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(280, 67)]);
  const sha256 = crypto.createHash("sha256").update(pdf).digest("hex");
  const ownerId = "11111111-1111-4111-8111-111111111111";
  const objectPath = ownerId + "/custom-note-abcdefgh/33333333-3333-4333-8333-333333333333.pdf";
  const handler = require("../api/_lib/payment-routes/finish-private-upload");
  const calls = [];
  global.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push({ target, options });
    if (target.endsWith("/auth/v1/user")) return response(200, { id: "admin-123" });
    if (target.includes("/rest/v1/study_notes?select=id,creator_id,price,moderation_status,title")) {
      return response(200, [{id:"custom-note-abcdefgh",creator_id:ownerId,price:29,moderation_status:"approved",title:"History"}]);
    }
    if (target.includes("/rest/v1/profiles?select=id,role")) return response(200, [{id:"admin-123",role:"admin"}]);
    if (target.includes("/storage/v1/object/info/paid-notes-private/")) {
      return response(200, {contentType:"application/pdf",contentLength:pdf.length});
    }
    if (target.includes("/storage/v1/object/paid-notes-private/")) {
      const body = new ReadableStream({start(controller){controller.enqueue(pdf);controller.close();}});
      return {ok:true,status:200,body};
    }
    if (target.includes("/rest/v1/study_notes?select=id,creator_id,pdf_sha256")) {
      assert.match(target, new RegExp("creator_id=eq\\."+ownerId));
      return response(200, [{id:"another-note",creator_id:ownerId,pdf_sha256:sha256}]);
    }
    throw new Error("Unexpected request: "+target);
  };
  const res=mockResponse();
  await handler(req("POST",{headers:{authorization:"Bearer admin-access-token"},body:{note_id:"custom-note-abcdefgh",storage_path:objectPath}}),res);
  assert.equal(res.statusCode,409);
  assert.equal(res.body.code,"DUPLICATE_CREATOR_PDF");
  assert.equal(calls.some(c=>c.target.includes("/rest/v1/study_notes?id=eq.custom-note-abcdefgh")&&c.options.method==="PATCH"),false);
});

test("free PDF download is locked until Admin approval", async () => {
  const handler = require("../api/_lib/payment-routes/free-download");
  let storageCalls = 0;
  global.fetch = async url => {
    if (String(url).includes("/rest/v1/study_notes?select=id,creator_id,price,moderation_status,storage_path,url")) {
      return response(200,[{id:"custom-note-abcdefgh",creator_id:"22222222-2222-4222-8222-222222222222",price:0,moderation_status:"pending",storage_path:null,url:""}]);
    }
    storageCalls++;
    throw new Error("Pending free-note PDF must not reach Storage.");
  };
  const res=mockResponse();
  await handler(req("GET",{query:{note_id:"custom-note-abcdefgh"}}),res);
  assert.equal(res.statusCode,404);
  assert.equal(storageCalls,0);
});

test("free PDF endpoint refuses notes that still have a paid marketplace product", async () => {
  const handler=require("../api/_lib/payment-routes/free-download");
  let storageCalls=0;
  global.fetch=async url=>{
    const target=String(url);
    if(target.includes("/rest/v1/study_notes?select=id,creator_id,price,moderation_status,storage_path,url"))
      return response(200,[{id:"custom-note-abcdefgh",creator_id:"22222222-2222-4222-8222-222222222222",price:0,moderation_status:"approved",storage_path:"22222222-2222-4222-8222-222222222222/custom-note-abcdefgh.pdf",url:""}]);
    if(target.includes("/rest/v1/marketplace_products?select=id"))return response(200,[{id:"custom-note-abcdefgh"}]);
    storageCalls++;
    throw new Error("Paid product PDF must remain entitlement-gated.");
  };
  const res=mockResponse();
  await handler(req("GET",{query:{note_id:"custom-note-abcdefgh"}}),res);
  assert.equal(res.statusCode,404);
  assert.equal(storageCalls,0);
});

test("approved free PDF receives a short-lived signed private-storage URL", async () => {
  const ownerId="22222222-2222-4222-8222-222222222222";
  const path=ownerId+"/custom-note-abcdefgh.pdf";
  const pdf=Buffer.concat([Buffer.from("%PDF-1.7\n"),Buffer.alloc(280,68)]);
  const handler=require("../api/_lib/payment-routes/free-download");
  global.fetch=async(url,options={})=>{
    const target=String(url);
    if(target.includes("/rest/v1/study_notes?select=id,creator_id,price,moderation_status,storage_path,url"))
      return response(200,[{id:"custom-note-abcdefgh",creator_id:ownerId,price:0,moderation_status:"approved",storage_path:path,url:""}]);
    if(target.includes("/rest/v1/marketplace_products?select=id"))return response(200,[]);
    if(target.includes("/storage/v1/object/info/notes-private/"))
      return response(200,{contentType:"application/pdf",contentLength:pdf.length});
    if(target.includes("/storage/v1/object/notes-private/")){
      assert.equal(options.headers.apikey,serviceRoleTestKey);
      const body=new ReadableStream({start(controller){controller.enqueue(pdf.subarray(0,5));controller.close();}});
      return {ok:true,status:206,body};
    }
    if(target.includes("/storage/v1/object/sign/notes-private/")){
      assert.equal(options.method,"POST");
      assert.deepEqual(JSON.parse(options.body),{expiresIn:120});
      return response(200,{signedURL:"/object/sign/notes-private/signed-token"});
    }
    throw new Error("Unexpected request: "+target);
  };
  const res=mockResponse();
  await handler(req("GET",{query:{note_id:"custom-note-abcdefgh"}}),res);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.expires_in,120);
  assert.equal(res.body.url,"https://supabase.test/storage/v1/object/sign/notes-private/signed-token");
});

test("Android reattachment opens the file picker before any asynchronous cache lookup", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "study-notes.html"), "utf8");
  const start = html.indexOf("function reattachPaidNotePdf(note)");
  const end = html.indexOf("async function deleteAdminStudyNote", start);
  assert.ok(start >= 0 && end > start);
  const handler = html.slice(start, end);
  assert.doesNotMatch(handler, /await\s+loadPdfBufferFromCache/);
  assert.match(handler, /picker\.addEventListener\("change"/);
  assert.match(handler, /picker\.addEventListener\("cancel"/);
  assert.ok(handler.indexOf("document.body.appendChild(picker)") < handler.indexOf("picker.click()"));
});

test("free creator PDFs use signed private storage and approval-gated downloads", () => {
  const html=fs.readFileSync(path.join(__dirname,"..","study-notes.html"),"utf8");
  const start=html.indexOf("async function uploadPdfBufferToCloud(");
  const end=html.indexOf("async function fetchPdfBufferFromCloud",start);
  assert.ok(start>=0&&end>start);
  const upload=html.slice(start,end);
  assert.match(upload,/\/api\/payments\/create-free-upload/);
  assert.match(upload,/from\("notes-private"\)\.uploadToSignedUrl/);
  assert.doesNotMatch(upload,/chunkRow\s*=/);
  assert.match(html,/\/api\/payments\/free-download\?note_id=/);
});

test("supabaseAdmin preserves status and safe API code on upstream errors", async () => {
  global.fetch = async () => response(401, { code: "UNAUTHORIZED_INVALID_API_KEY" });
  const { supabaseAdmin } = require("../api/_lib/razorpay");

  await assert.rejects(
    supabaseAdmin("profiles?select=role"),
    error => error.status === 401 && error.supabaseCode === "UNAUTHORIZED_INVALID_API_KEY"
  );
});

test("payment diagnostics expose booleans only after authenticated Admin verification", async () => {
  global.fetch = async (url) => {
    if (String(url).endsWith("/auth/v1/user")) return response(200, { id: "admin-123" });
    if (String(url).includes("/rest/v1/profiles?")) return response(200, [{ role: "admin" }]);
    if (String(url).includes("/rest/v1/marketplace_entitlements?")) return response(200, []);
    throw new Error("Unexpected request: " + url);
  };
  const handler = require("../api/payments/create-order");
  const res = mockResponse();

  await handler(req("GET", { headers: { authorization: "Bearer valid-admin-token" }, query: { diagnostics: "1" } }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.environment, "preview");
  assert.equal(res.body.razorpay.mode, "test");
  assert.equal(res.body.supabase.service_role_valid, true);
  assert.doesNotMatch(JSON.stringify(res.body), /service-role-test-key|razorpay-test-secret|webhook-test-secret/);
});

test("Preview test page obtains Supabase configuration from the Preview-only endpoint", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "payment-test-preview.html"), "utf8");
  assert.match(html, /\/api\/payments\/test-fixture-status\?mode=preview-config/);
  assert.match(html, /service_role_valid!==true/);
  assert.doesNotMatch(html, /uwdxigjbfljrssjqvfou\.supabase\.co/);
  assert.doesNotMatch(html, /SUPABASE_ANON_KEY\s*=\s*["']sb_publishable_/);
});

test("Preview payment controls require verified Admin login and support account recovery", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "payment-test-preview.html"), "utf8");
  assert.match(html, /id="admin-login-form"/);
  assert.match(html, /id="admin-email"[^>]+type="email"/);
  assert.match(html, /id="admin-password"[^>]+type="password"/);
  assert.match(html, /signInWithPassword\(/);
  assert.match(html, /Supabase Auth: /);
  assert.match(html, /auth\.resend\(\{type:"signup"/);
  assert.match(html, /resetPasswordForEmail\(/);
  assert.match(html, /auth\.updateUser\(\{password:password\}\)/);
  assert.match(html, /email_confirmed_at/);
  assert.match(html, /profiles\.role = admin/);
  assert.match(html, /PASSWORD_RECOVERY/);
  assert.match(html, /auth-actions/);
  assert.match(html, /auth:\{autoRefreshToken:true,persistSession:true,detectSessionInUrl:true\}/);
  assert.match(html, /client\.auth\.getSession\(\)/);
  assert.match(html, /event==="TOKEN_REFRESHED"/);
  assert.match(html, /emailRedirectTo:previewRedirectUrl\(\)/);
  assert.match(html, /resetPasswordForEmail\(email,\{redirectTo:previewRedirectUrl\(\)\}\)/);
  assert.match(html, /async function checkPreviewDiagnostics\(\)/);
  assert.match(html, /diagnosticFailureText\(error\)/);
  assert.match(html, /error\.upstreamCode=data\.upstream_code/);
  assert.match(html, /SUPABASE_SERVICE_ROLE_ACCESS_FAILED/);
  assert.match(html, /Payment and webhook test controls remain locked/);
  assert.doesNotMatch(html, /localhost:3000/);
  assert.match(html, /test-webhook\.freecvresume\.co\.in\/payment-test-preview\.html/);
  assert.match(html, /id="test-controls" class="row hidden"/);
});

test("payment verification completes only a captured provider payment for the authenticated buyer", async () => {
  const orderId = "order_test_123";
  const paymentId = "pay_test_123";
  const noteId = "custom-note-purchased123";
  const signature = crypto.createHmac("sha256", "razorpay-test-secret")
    .update(orderId + "|" + paymentId).digest("hex");
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/auth/v1/user")) return authResponse(url, options);
    if (String(url).includes("/v1/payments/" + paymentId)) {
      return response(200, { id: paymentId, order_id: orderId, status: "captured", currency: "INR", amount: 100, fee: 22, tax: 4 });
    }
    if (String(url).includes("/marketplace_orders?") && String(url).includes("razorpay_order_id=eq." + orderId)) {
      return response(200, [{ note_id: noteId, buyer_user_id: "buyer-123" }]);
    }
    if (String(url).endsWith("/rpc/complete_marketplace_payment")) return response(200, { verified: true });
    throw new Error("Unexpected fetch: " + url);
  };

  const handler = require("../api/payments/verify");
  const res = mockResponse();
  await handler(req("POST", {
    headers: { authorization: "Bearer buyer-access-token" },
    body: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature }
  }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.verified, true);
  assert.equal(res.body.note_id, noteId);
  assert.equal(res.body.return_path, "/?shared_note_id=" + noteId + "&purchase_return=1");
  const completion = calls.find(call => call.url.endsWith("/rpc/complete_marketplace_payment"));
  assert.ok(completion, "captured payment must reach the database completion RPC");
  assert.equal(JSON.parse(completion.options.body).p_buyer_user_id, "buyer-123");
  assert.equal(JSON.parse(completion.options.body).p_amount_paise, 100);
  assert.equal(JSON.parse(completion.options.body).p_gateway_fee_paise, 22);
  assert.equal(JSON.parse(completion.options.body).p_gateway_tax_paise, 4);
});

test("purchase return paths are bound to a valid note ID and cannot redirect off-site", () => {
  const { buildPurchaseReturnPath } = require("../api/_lib/payment-return");
  assert.equal(
    buildPurchaseReturnPath("custom-note-purchased123"),
    "/?shared_note_id=custom-note-purchased123&purchase_return=1"
  );
  assert.throws(() => buildPurchaseReturnPath("https://attacker.example"), /valid purchased note ID/);
});

test("successful checkout returns to the exact note only after server verification and entitlement checks", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "study-notes.html"), "utf8");
  const start = html.indexOf("async function openSharedNoteFromUrl()");
  const end = html.indexOf("async function shareCreatorNote", start);
  assert.ok(start >= 0 && end > start);
  const returnReader = html.slice(start, end);
  assert.match(returnReader, /purchase_return/);
  assert.match(returnReader, /entitlement\?note_id=/);
  assert.match(returnReader, /returnEntitlement\.entitled !== true/);
  assert.match(html, /verifyData\.return_path !== expectedReturnPath/);
  assert.match(html, /window\.location\.assign\(expectedReturnPath\)/);
});

test("payment verification keeps the PDF locked when Razorpay has not captured payment", async () => {
  const orderId = "order_test_456";
  const paymentId = "pay_test_456";
  const signature = crypto.createHmac("sha256", "razorpay-test-secret")
    .update(orderId + "|" + paymentId).digest("hex");
  let completionCalled = false;
  global.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/auth/v1/user")) return authResponse(url, options);
    if (String(url).includes("/v1/payments/" + paymentId)) {
      return response(200, { id: paymentId, order_id: orderId, status: "authorized", currency: "INR", amount: 100 });
    }
    if (String(url).endsWith("/rpc/complete_marketplace_payment")) completionCalled = true;
    throw new Error("Unexpected fetch: " + url);
  };

  const handler = require("../api/payments/verify");
  const res = mockResponse();
  await handler(req("POST", {
    headers: { authorization: "Bearer buyer-access-token" },
    body: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature }
  }), res);

  assert.equal(res.statusCode, 409);
  assert.equal(completionCalled, false);
});

test("private PDF download requires an entitlement and signs only the stored private path", async () => {
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/auth/v1/user")) return authResponse(url, options);
    if (String(url).includes("marketplace_entitlements?")) return response(200, [{ id: "grant-1" }]);
    if (String(url).includes("study_notes?")) return response(200, [{ id:"custom-note-paid",creator_id:"123e4567-e89b-12d3-a456-426614174000",storage_path: "123e4567-e89b-12d3-a456-426614174000/custom-note-paid.pdf" }]);
    if (String(url).includes("/storage/v1/object/sign/paid-notes-private/")) {
      return response(200, { signedURL: "/object/sign/paid-notes-private/test?token=signed" });
    }
    throw new Error("Unexpected fetch: " + url);
  };

  const handler = require("../api/_lib/payment-routes/private-download");
  const res = mockResponse();
  await handler(req("GET", {
    headers: { authorization: "Bearer buyer-access-token" },
    query: { note_id: "custom-note-paid" }
  }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.url, "https://supabase.test/storage/v1/object/sign/paid-notes-private/test?token=signed");
  const signCall = calls.find(call => call.url.includes("/storage/v1/object/sign/"));
  assert.ok(signCall.url.endsWith("123e4567-e89b-12d3-a456-426614174000/custom-note-paid.pdf"));
  assert.equal(JSON.parse(signCall.options.body).expiresIn, 120);
});

test("private PDF download refuses users without a matching purchase entitlement", async () => {
  let signCalled = false;
  global.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/auth/v1/user")) return authResponse(url, options);
    if (String(url).includes("marketplace_entitlements?")) return response(200, []);
    if (String(url).includes("/storage/v1/object/sign/")) signCalled = true;
    throw new Error("Unexpected fetch: " + url);
  };

  const handler = require("../api/_lib/payment-routes/private-download");
  const res = mockResponse();
  await handler(req("GET", {
    headers: { authorization: "Bearer buyer-access-token" },
    query: { note_id: "custom-note-paid" }
  }), res);

  assert.equal(res.statusCode, 403);
  assert.equal(signCalled, false);
});

test("webhook rejects an invalid signature before writing purchase records", async () => {
  let databaseCalled = false;
  global.fetch = async (url, options = {}) => {
    if (String(url).includes("/rest/v1/")) databaseCalled = true;
    throw new Error("Unexpected fetch: " + url);
  };
  const handler = require("../api/payments/webhook");
  const request = new EventEmitter();
  request.method = "POST";
  request.headers = { "x-razorpay-event-id": "evt_test_invalid", "x-razorpay-signature": "bad-signature" };
  const res = mockResponse();
  const body = Buffer.from(JSON.stringify({ event: "payment.captured" }));
  const pending = handler(request, res);
  request.emit("data", body);
  request.emit("end");
  await pending;

  assert.equal(res.statusCode, 400);
  assert.equal(databaseCalled, false);
});

test("captured webhook records the event and delegates payment completion to Supabase", async () => {
  const eventId = "evt_test_captured";
  const raw = Buffer.from(JSON.stringify({
    event: "payment.captured",
    payload: { payment: { entity: {
      id: "pay_test_captured", order_id: "order_test_captured", status: "captured", currency: "INR", amount: 100
    } } }
  }));
  const signature = crypto.createHmac("sha256", "webhook-test-secret").update(raw).digest("hex");
  let rpcRequest;
  global.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/rpc/complete_marketplace_payment_webhook")) {
      rpcRequest = JSON.parse(options.body);
      return response(200, { verified: true });
    }
    throw new Error("Unexpected fetch: " + url);
  };

  const handler = require("../api/payments/webhook");
  const request = new EventEmitter();
  request.method = "POST";
  request.headers = { "x-razorpay-event-id": eventId, "x-razorpay-signature": signature };
  const res = mockResponse();
  const pending = handler(request, res);
  request.emit("data", raw);
  request.emit("end");
  await pending;

  assert.equal(res.statusCode, 200);
  assert.deepEqual(rpcRequest, {
    p_event_id: eventId,
    p_razorpay_order_id: "order_test_captured",
    p_razorpay_payment_id: "pay_test_captured",
    p_amount_paise: 100,
    p_gateway_fee_paise: null,
    p_gateway_tax_paise: null
  });
});

test("captured webhook replay keeps the event identity stable and returns success", async () => {
  const eventId = "evt_test_captured_replay";
  const raw = Buffer.from(JSON.stringify({
    event: "payment.captured",
    payload: { payment: { entity: {
      id: "pay_test_captured_replay", order_id: "order_test_captured_replay", status: "captured", currency: "INR", amount: 100
    } } }
  }));
  const signature = crypto.createHmac("sha256", "webhook-test-secret").update(raw).digest("hex");
  const rpcCalls = [];
  const storedEventIds = new Set();
  const order = { status: "created", entitlementCount: 0 };
  global.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/rpc/complete_marketplace_payment_webhook")) {
      const rpc = JSON.parse(options.body);
      rpcCalls.push(rpc);
      storedEventIds.add(rpc.p_event_id);
      if (order.status === "paid") return response(200, { already_paid: true });
      order.status = "paid";
      order.entitlementCount = 1;
      return response(200, { verified: true, entitlement_granted: true });
    }
    throw new Error("Unexpected fetch: " + url);
  };

  const handler = require("../api/payments/webhook");
  for (let attempt = 0; attempt < 2; attempt++) {
    const request = new EventEmitter();
    request.method = "POST";
    request.headers = { "x-razorpay-event-id": eventId, "x-razorpay-signature": signature };
    const res = mockResponse();
    const pending = handler(request, res);
    request.emit("data", raw);
    request.emit("end");
    await pending;
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { received: true });
  }

  assert.equal(rpcCalls.length, 2);
  assert.deepEqual(rpcCalls[0], rpcCalls[1]);
  assert.equal(rpcCalls[0].p_event_id, eventId);
  assert.equal(storedEventIds.size, 1);
  assert.equal(order.status, "paid");
  assert.equal(order.entitlementCount, 1);
});

test("failed webhook records the failure and only marks a still-created order failed", async () => {
  const eventId = "evt_test_failed";
  const raw = Buffer.from(JSON.stringify({
    event: "payment.failed",
    payload: { payment: { entity: {
      id: "pay_test_failed", order_id: "order_test_failed", error_code: "BAD_REQUEST_ERROR"
    } } }
  }));
  const signature = crypto.createHmac("sha256", "webhook-test-secret").update(raw).digest("hex");
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/rpc/record_marketplace_webhook_event")) return response(200, null);
    if (String(url).includes("/marketplace_orders?razorpay_order_id=eq.")) return response(204, "");
    throw new Error("Unexpected fetch: " + url);
  };

  const handler = require("../api/payments/webhook");
  const request = new EventEmitter();
  request.method = "POST";
  request.headers = { "x-razorpay-event-id": eventId, "x-razorpay-signature": signature };
  const res = mockResponse();
  const pending = handler(request, res);
  request.emit("data", raw);
  request.emit("end");
  await pending;

  assert.equal(res.statusCode, 200);
  const patch = calls.find(call => call.url.includes("/marketplace_orders?razorpay_order_id=eq."));
  assert.ok(patch.url.includes("&status=eq.created"));
  const patchBody = JSON.parse(patch.options.body);
  assert.equal(patchBody.status, "failed");
  assert.ok(Number.isFinite(Date.parse(patchBody.updated_at)));
});

test("failed webhook replay records one event and never downgrades a paid order", async () => {
  const eventId = "evt_test_failed_replay";
  const raw = Buffer.from(JSON.stringify({
    event: "payment.failed",
    payload: { payment: { entity: {
      id: "pay_test_failed_replay", order_id: "order_test_failed_replay", error_code: "BAD_REQUEST_ERROR"
    } } }
  }));
  const signature = crypto.createHmac("sha256", "webhook-test-secret").update(raw).digest("hex");
  const eventIds = new Set();
  const paidOrder = { status: "paid" };
  let patchAttempts = 0;
  global.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/rpc/record_marketplace_webhook_event")) {
      eventIds.add(JSON.parse(options.body).p_event_id);
      return response(200, null);
    }
    if (String(url).includes("/marketplace_orders?razorpay_order_id=eq.")) {
      patchAttempts++;
      assert.ok(String(url).includes("&status=eq.created"));
      if (paidOrder.status === "created") {
        paidOrder.status = JSON.parse(options.body).status;
      }
      return response(204, "");
    }
    throw new Error("Unexpected fetch: " + url);
  };

  const handler = require("../api/payments/webhook");
  for (let attempt = 0; attempt < 2; attempt++) {
    const request = new EventEmitter();
    request.method = "POST";
    request.headers = { "x-razorpay-event-id": eventId, "x-razorpay-signature": signature };
    const res = mockResponse();
    const pending = handler(request, res);
    request.emit("data", raw);
    request.emit("end");
    await pending;
    assert.equal(res.statusCode, 200);
  }

  assert.equal(eventIds.size, 1);
  assert.equal(patchAttempts, 2);
  assert.equal(paidOrder.status, "paid");
});

test("create-order blocks a prior paid order even if its entitlement is missing", async () => {
  let providerOrderCreated = false;
  global.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith("/auth/v1/user")) return authResponse(url, options);
    if (target.includes("/marketplace_products?")) {
      return response(200, [{
        id: "custom-note-paid", title: "Paid note", amount_paise: 100, currency: "INR",
        active: true, delivery_ready: true, creator_user_id: "creator-456"
      }]);
    }
    if (target.includes("/marketplace_entitlements?")) return response(200, []);
    if (target.includes("/marketplace_orders?") && target.includes("status=eq.paid")) {
      return response(200, [{ id: "already-paid-order" }]);
    }
    if (target === "https://api.razorpay.com/v1/orders") providerOrderCreated = true;
    throw new Error("Unexpected fetch: " + target);
  };

  const handler = require("../api/payments/create-order");
  const res = mockResponse();
  await handler(req("POST", {
    headers: { authorization: "Bearer buyer-access-token" },
    body: { note_id: "custom-note-paid" }
  }), res);

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.entitled, false);
  assert.match(res.body.error, /captured payment.*already recorded/i);
  assert.equal(providerOrderCreated, false);
});

test("create-order reports an in-flight paid purchase instead of exposing a racing provider order", async () => {
  let entitlementRead = 0;
  let providerOrderCreated = false;
  const noteId = "custom-note-race-123";
  const storagePath = "123e4567-e89b-12d3-a456-426614174000/" + noteId + ".pdf";
  global.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith("/auth/v1/user")) return authResponse(url, options);
    if (target.includes("/marketplace_products?")) {
      return response(200, [{
        id: noteId, title: "Paid note", amount_paise: 100, currency: "INR",
        active: true, delivery_ready: true, creator_user_id: "123e4567-e89b-12d3-a456-426614174000"
      }]);
    }
    if (target.includes("/marketplace_entitlements?")) {
      entitlementRead++;
      return response(200, entitlementRead === 1 ? [] : [{ id: "concurrent-entitlement" }]);
    }
    if (target.includes("/marketplace_orders?") && target.includes("status=eq.paid")) return response(200, []);
    if (target.includes("/study_notes?")) {
      return response(200, [{
        id: noteId, title: "Paid note", price: 1, creator_id: "123e4567-e89b-12d3-a456-426614174000",
        moderation_status: "approved", storage_path: storagePath, url: ""
      }]);
    }
    if (target.includes("/storage/v1/object/paid-notes-private/")) {
      let read = false;
      return {
        ok: true,
        body: {
          getReader() {
            return {
              async read() {
                if (read) return { done: true };
                read = true;
                return { done: false, value: new Uint8Array(Buffer.from("%PDF-", "ascii")) };
              },
              async cancel() {}
            };
          }
        }
      };
    }
    if (target.includes("/marketplace_orders?") && target.includes("status=in.")) return response(200, []);
    if (target === "https://api.razorpay.com/v1/orders" && options.method === "POST") {
      providerOrderCreated = true;
      return response(200, { id: "order-race-orphan", amount: 100, currency: "INR" });
    }
    if (target.endsWith("/rpc/create_marketplace_order")) {
      return response(400, { message: "A successful payment already exists for this buyer and note" });
    }
    throw new Error("Unexpected fetch: " + target);
  };

  const handler = require("../api/payments/create-order");
  const res = mockResponse();
  await handler(req("POST", {
    headers: { authorization: "Bearer buyer-access-token" },
    body: { note_id: noteId }
  }), res);

  assert.equal(providerOrderCreated, true);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.entitled, true);
  assert.equal(res.body.order_id, undefined);
  assert.equal(entitlementRead, 2);
});

test("Preview purchase harness creates only one order per fixture before checkout", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "study-notes.html"), "utf8");
  const start = html.indexOf("async function startRazorpayPreviewTest()");
  const end = html.indexOf("async function cleanupRazorpayPreviewTest()", start);
  assert.ok(start >= 0 && end > start, "Preview test function should exist");
  const source = html.slice(start, end);
  assert.equal((source.match(/\/api\/payments\/create-order/g) || []).length, 1);
  assert.doesNotMatch(source, /orders\[1\]|Failure in the second mock payment/);
});

test("creator revenue split uses integer paise, proportional 80:20 rounding, and conserves gross", () => {
  const { splitMarketplaceRevenue } = require("../api/_lib/marketplace");
  assert.deepEqual(splitMarketplaceRevenue(10000), { creator_share_paise: 8000, platform_share_paise: 2000 });
  for (const gross of [100, 101, 199, 500, 900, 999, 12345, 1000000]) {
    const split = splitMarketplaceRevenue(gross);
    assert.equal(split.creator_share_paise + split.platform_share_paise, gross);
    assert.ok(Math.abs(split.creator_share_paise - gross * 4 / 5) <= 0.5);
  }
  assert.throws(() => splitMarketplaceRevenue(0), /positive safe integer/);
});

test("creator history endpoint returns only the signed-in creator's ledger-backed wallet and sales", async () => {
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/auth/v1/user")) return authResponse(url, options);
    if (String(url).includes("/marketplace_orders?")) return response(200, [{
      id: "order-row-1", note_id: "custom-note-owned", amount_paise: 900, currency: "INR", status: "paid", paid_at: "2026-12-04T09:09:09Z"
    }]);
    if (String(url).includes("/creator_ledger?")) return response(200, [{
      order_id: "order-row-1", entry_type: "sale_credit", gross_paise: 900,
      creator_share_paise: 700, platform_share_paise: 200, net_paise: 700, settlement_status: "pending"
    }]);
    if (String(url).includes("/marketplace_products?")) return response(200, [{ id: "custom-note-owned", title: "History notes" }]);
    if (String(url).includes("/study_notes?select=verified_views")) return response(200, [{ verified_views: 12, views: 999 }]);
    if (String(url).includes("/rpc/creator_verified_ad_summary")) {
      assert.deepEqual(JSON.parse(options.body), { p_creator_user_id: "buyer-123" });
      return response(200, { total_paise: 5000, notes: { "custom-note-owned": 5000 } });
    }
    throw new Error("Unexpected fetch: " + url);
  };
  const handler = require("../api/payments/entitlement");
  const res = mockResponse();
  await handler(req("GET", { headers: { authorization: "Bearer buyer-access-token" }, query: { history: "creator" } }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.equal(res.body.wallet.sales_count, 1);
  assert.equal(res.body.wallet.views, 12);
  assert.equal(res.body.wallet.sales_earnings_paise, 700);
  assert.equal(res.body.wallet.ad_earnings_paise, 5000);
  assert.deepEqual(res.body.ad_earnings_by_note, { "custom-note-owned": 5000 });
  assert.equal(res.body.sales[0].platform_share_paise, 200);
  assert.equal(res.body.sales[0].title, "History notes");
  assert.ok(calls.filter(call => call.url.includes("/rest/v1/")).every(call => call.options.headers.apikey === serviceRoleTestKey));
  assert.ok(calls.filter(call => call.url.includes("/rest/v1/")).every(call => call.options.headers.Authorization === "Bearer " + serviceRoleTestKey));
});

test("buyer history endpoint scopes purchases and entitlement status to the signed-in buyer", async () => {
  global.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/auth/v1/user")) return authResponse(url, options);
    if (String(url).includes("/marketplace_orders?")) {
      assert.match(String(url), /buyer_user_id=eq\.buyer-123/);
      return response(200, [{ id: "order-row-1", note_id: "custom-note-owned", amount_paise: 900, currency: "INR", status: "paid", paid_at: "2026-12-04T09:09:09Z" }]);
    }
    if (String(url).includes("/marketplace_products?")) return response(200, [{ id: "custom-note-owned", title: "History notes" }]);
    if (String(url).includes("/marketplace_entitlements?")) {
      assert.match(String(url), /buyer_user_id=eq\.buyer-123/);
      return response(200, [{ order_id: "order-row-1", note_id: "custom-note-owned", granted_at: "2026-12-04T09:09:10Z" }]);
    }
    throw new Error("Unexpected fetch: " + url);
  };
  const handler = require("../api/payments/entitlement");
  const res = mockResponse();
  await handler(req("GET", { headers: { authorization: "Bearer buyer-access-token" }, query: { history: "buyer" } }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.purchases.length, 1);
  assert.equal(res.body.purchases[0].entitled, true);
  assert.equal(res.body.purchases[0].title, "History notes");
  assert.equal(JSON.stringify(res.body).includes("buyer-123"), false);
});

test("Production ledger migration keeps fees separate and makes captured replay idempotently repair shares", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase/migrations/20261204094012_marketplace_revenue_split_and_history.sql"), "utf8");
  assert.match(sql, /round\(o\.amount_paise::numeric \* 7 \/ 9\)/i);
  assert.match(sql, /platform_share := o\.amount_paise - creator_share/i);
  assert.match(sql, /gateway_fee_paise = coalesce\(p_gateway_fee_paise, gateway_fee_paise\)/i);
  assert.match(sql, /gateway_tax_paise = coalesce\(p_gateway_tax_paise, gateway_tax_paise\)/i);
  assert.match(sql, /on conflict \(event_id\) do nothing/i);
  assert.match(sql, /from public, anon, authenticated/i);
  assert.match(sql, /to service_role/i);
});

test("edited browser scripts remain syntactically valid JavaScript", () => {
  for (const filename of ["study-notes.html", "payment-test-preview.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "..", filename), "utf8");
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    for (const [, attributes, source] of scripts) {
      if (/\bsrc\s*=/.test(attributes) || /application\/ld\+json/i.test(attributes)) continue;
      new vm.Script(source, { filename });
    }
  }
});

test("rights-confirmed free PDF is auto-published only after verified bytes", async () => {
  const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(280, 66)]);
  const ownerId="22222222-2222-4222-8222-222222222222";
  const objectPath=ownerId+"/custom-note-abcdefgh/33333333-3333-4333-8333-333333333333.pdf";
  const handler=require("../api/_lib/payment-routes/finish-free-upload");
  let verified=false, published=false;
  global.fetch=async(url,options={})=>{
    const target=String(url);
    if(target.endsWith("/auth/v1/user"))return response(200,{id:ownerId});
    if(target.includes("/rest/v1/study_notes?select=id,creator_id,title,price,moderation_status"))return response(200,[{id:"custom-note-abcdefgh",creator_id:ownerId,price:0,moderation_status:"pending"}]);
    if(target.includes("/rest/v1/marketplace_products?"))return response(200,[]);
    if(target.includes("/storage/v1/object/notes-private/")){verified=true;return {ok:true,status:200,body:new ReadableStream({start(c){c.enqueue(pdf);c.close();}})};}
    if(target.includes("/rest/v1/study_notes?select=id,creator_id,pdf_sha256"))return response(200,[]);
    if(target.includes("/rest/v1/study_notes?id=eq.")){
      const body=JSON.parse(options.body);
      assert.equal(verified,true);assert.match(target,/moderation_status=eq.pending/);assert.match(target,/price=eq.0/);
      assert.equal(body.moderation_status,"approved");assert.equal(body.pdf_sha256,crypto.createHash("sha256").update(pdf).digest("hex"));
      published=true;return response(200,[{storage_path:body.storage_path,moderation_status:"approved"}]);
    }
    throw new Error("Unexpected route "+target);
  };
  const res=mockResponse();
  await handler(req("POST",{headers:{authorization:"Bearer creator"},body:{note_id:"custom-note-abcdefgh",storage_path:objectPath,rights_confirmed:true}}),res);
  assert.equal(res.statusCode,200);assert.equal(res.body.moderation_status,"approved");assert.equal(published,true);
});

test("a different account cannot finalize another creator's PDF",async()=>{
  const handler=require("../api/_lib/payment-routes/finish-free-upload");
  global.fetch=async(url)=>{
    if(String(url).endsWith("/auth/v1/user"))return response(200,{id:"other-user"});
    if(String(url).includes("/rest/v1/study_notes?"))return response(200,[{id:"custom-note-abcdefgh",creator_id:"owner",price:0,moderation_status:"pending"}]);
    throw new Error("Unexpected write");
  };
  const res=mockResponse();
  await handler(req("POST",{headers:{authorization:"Bearer other"},body:{note_id:"custom-note-abcdefgh",storage_path:"anything",rights_confirmed:true}}),res);
  assert.equal(res.statusCode,404);
});

test("catalog discards stale browser notes and exposes approved notes to a different creator",async()=>{
  const html=fs.readFileSync(path.join(__dirname,"..","study-notes.html"),"utf8");
  const source=html.slice(html.indexOf("var catalogSyncGeneration = 0;"),html.indexOf("// =========================================================================\n// UPLOAD, SANITIZE"));
  let saved=[{id:"stale-local"}];
  const rows=[{id:"published",creator_id:"A",moderation_status:"approved"},{id:"pending-A",creator_id:"A",moderation_status:"pending"},{id:"pending-B",creator_id:"B",moderation_status:"pending"}];
  let viewer={id:"B"};
  const query={select(){return this},neq(){return this},order(){return this},range(){return Promise.resolve({data:rows,error:null})}};
  const sandbox={sbClient:{from(){return query}},getActiveCreatorAccount:()=>viewer,isNoteOwnedByCreator:(note,acc)=>!!acc&&note.creator_id===acc.id,saveCustomNotesList:(notes)=>{saved=notes},renderCustomNotesCards(){},renderCreatorDashboard(){},updateDynamicSEOForNotes(){},filterMainStudyNotes(){},console};
  vm.createContext(sandbox);
  vm.runInContext(source,sandbox);
  await sandbox.syncNotesFromSupabase();
  assert.equal(saved.map(n=>n.id).join(","),"published,pending-B");
  viewer=null;await sandbox.syncNotesFromSupabase();
  assert.equal(saved.map(n=>n.id).join(","),"published");
});
