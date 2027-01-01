const {createHmac, timingSafeEqual} = require("node:crypto");
const {isIP} = require("node:net");
const {json, supabaseUser, supabaseAdmin, getBearer} = require("./razorpay");

function network(ip) {
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6) return "";
  const canonical = new URL("http://[" + ip + "]").hostname.slice(1,-1);
  if (canonical.startsWith("::ffff:")) return canonical;
  const [a,b=""] = canonical.split("::");
  const left = a ? a.split(":") : [], right = b ? b.split(":") : [];
  return left.concat(Array(8-left.length-right.length).fill("0"),right).slice(0,4).join(":");
}

module.exports = async function view(req,res) {
  res.setHeader("Cache-Control","private, no-store");
  if (req.method !== "POST") return json(res,405,{error:"POST required"});
  const h = req.headers, body = req.body || {};
  const ip = network(String(h["x-vercel-forwarded-for"] || "").trim());
  if (!ip || !["https://www.freecvresume.co.in","https://freecvresume.co.in"].includes(h.origin)
      || (h["sec-fetch-site"] && h["sec-fetch-site"] !== "same-origin")
      || !h["user-agent"] || /bot|crawler|spider|headless|selenium|playwright|puppeteer|automation|curl|wget|python|httpclient|scrapy|lighthouse/i.test(h["user-agent"])
      || /prefetch|prerender/i.test([h.purpose,h["sec-purpose"]].join(" ")))
    return json(res,403,{error:"Ineligible"});
  const id = body.note_id, token = getBearer(req);
  if (!token) return json(res,401,{error:"Sign in"});
  if (typeof id !== "string" || !/^custom-note-[a-zA-Z0-9_-]{1,110}$/.test(id)
      || !["start","finish"].includes(body.action)) return json(res,400,{error:"Invalid request"});
  try {
    const secret = process.env.PDF_VIEW_SECRET;
    if (!secret) throw Error();
    const mac = parts => createHmac("sha256",secret).update(JSON.stringify(parts)).digest("hex");
    const hash = mac(["network",ip]);
    // Bind tickets to the same signed-in session without storing its access token.
    const sign = t => mac(["read",t,id,hash,token]);
    const now = Date.now();
    if (body.action === "start") return json(res,200,{ticket:now+"."+sign(now)});
    const match = typeof body.ticket === "string" && /^(\d{13})\.([0-9a-f]{64})$/.exec(body.ticket);
    if (!match || now-Number(match[1])<15000 || now-Number(match[1])>600000
        || !timingSafeEqual(Buffer.from(match[2]),Buffer.from(sign(Number(match[1])))))
      return json(res,403,{error:"Invalid reading session"});
    const user = await supabaseUser(token);
    if (!user || !user.id || !user.email_confirmed_at || user.is_anonymous) return json(res,403,{error:"Verified email required"});
    await supabaseAdmin("rpc/count_pdf_reader",{method:"POST",body:JSON.stringify({
      p_note:id,p_reader:user.id,p_network:hash
    })});
    return json(res,200,{ok:true});
  } catch (_) { return json(res,503,{error:"Analytics unavailable"}); }
};
