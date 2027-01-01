const {getVisionClient,visionHeaders} = require("./vision-auth");
const { json, getBearer, supabaseUser, supabaseAdmin } = require("./razorpay");
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_IMAGE_BYTES / 3);
function validJpeg(image) {
  if (typeof image !== "string" || image.length < 16 || image.length > MAX_BASE64_LENGTH ||
    image.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) return false;
  const bytes = Buffer.from(image, "base64");
  return bytes.length <= MAX_IMAGE_BYTES && bytes.length >= 4 &&
    bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
}
function createCloudOcrHandler(deps = {}) {
  const authenticate = deps.authenticate || supabaseUser;
  const reserve = deps.reserve || (async userId => supabaseAdmin("rpc/reserve_cloud_ocr_page", {
    method:"POST", body:JSON.stringify({p_user:userId})
  }));
  const request = deps.request || fetch;
  const getKey = deps.getKey || (() => (process.env.GOOGLE_VISION_API_KEY || "").trim());
  const getClient = deps.getClient || getVisionClient;
  return async function handler(req,res) {
    res.setHeader("Cache-Control","no-store");
    let client;
    try { client = getClient(); } catch (_) { return json(res,503,{available:false,error:"OCR configuration unavailable."}); }
    if (req.method === "GET") return json(res,200,{available:!!client || !!getKey(), monthly_account_limit:30});
    if (req.method !== "POST") return json(res,405,{error:"Method not allowed."});
    try {
      const key = getKey();
      if (!client && !key) return json(res,503,{error:"Advanced OCR is not configured yet. Use local OCR.",code:"OCR_NOT_CONFIGURED"});
      const token = getBearer(req);
      if (!token) return json(res,401,{error:"Sign in before using advanced OCR."});
      const user = await authenticate(token);
      if (!user || !user.id || user.is_anonymous || !(user.email_confirmed_at || user.confirmed_at)) return json(res,401,{error:"Sign in with a verified email to use advanced OCR."});
      const body = req.body || {};
      if (body.consent !== true || !validJpeg(body.image) || !["auto","hindi","english"].includes(body.language)) return json(res,400,{error:"One valid JPEG page, language and consent are required."});
      const headers = client ? await visionHeaders(client) : {"x-goog-api-key":key};
      // Reserve before any paid provider request. Fail closed, including on retries.
      if (await reserve(user.id) !== true) return json(res,429,{error:"Advanced OCR monthly limit reached. Use local OCR.",code:"OCR_LIMIT"});
      const visionRequest = {image:{content:body.image},features:[{type:"DOCUMENT_TEXT_DETECTION"}]};
      if(body.language !== "auto") visionRequest.imageContext={languageHints:body.language==="hindi"?["hi","en"]:["en"]};
      const response = await request("https://vision.googleapis.com/v1/images:annotate",{
        method:"POST",
        headers:{"Content-Type":"application/json",...headers},
        body:JSON.stringify({requests:[visionRequest]}),
        signal:AbortSignal.timeout(25000)
      });
      if (!response.ok) return json(res,502,{error:"Advanced OCR provider unavailable. Use local OCR.",code:"OCR_PROVIDER"});
      const data = await response.json();
      const result = data && data.responses && data.responses[0];
      if (!result || result.error) return json(res,502,{error:"Google could not read this scan.",code:"OCR_PROVIDER"});
      const annotation = result.fullTextAnnotation || {};
      const text = String(annotation.text || "").slice(0,45000);
      const scores = (Array.isArray(annotation.pages)?annotation.pages:[]).map(p=>p.confidence).filter(v=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=1);
      const confidence=scores.length?Math.round(scores.reduce((a,b)=>a+b,0)/scores.length*100):null;
      return json(res,200,{text,confidence});
    } catch (_) {
      // Never log image bytes, provider errors, credentials, or extracted text.
      return json(res,503,{error:"Advanced OCR unavailable. Please use local OCR or try again later."});
    }
  };
}
module.exports = createCloudOcrHandler();
module.exports.createCloudOcrHandler=createCloudOcrHandler;
module.exports.validJpeg=validJpeg;

