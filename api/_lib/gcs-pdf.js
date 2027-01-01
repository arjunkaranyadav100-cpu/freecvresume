// Private GCS XML API. Keep the OCR account and its permissions separate.
const crypto = require("node:crypto");
const {isPrivatePdfSizeAllowed,maxPrivatePdfBytes}=require("./pdf-limits");
const host="storage.googleapis.com";
const isCloud = path => typeof path==="string" && path.startsWith("gcs/");
function relative(path) { return isCloud(path) ? path.slice(4) : path; }
function signed(bucket,path,method="GET",size) {
  const name=process.env.GCS_PDF_BUCKET;
  const account=JSON.parse(process.env.GCS_PDF_SERVICE_ACCOUNT_JSON || "{}");
  const key=relative(path);
  if(!isCloud(path) || !["notes-private","paid-notes-private"].includes(bucket) ||
     !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name||"") ||
     !/^[\w-]+\/(?:[\w-]+\/)?[\w-]+\.pdf$/.test(key) ||
     !["HEAD","GET","PUT"].includes(method) ||
     account.type!=="service_account" || !account.client_email?.endsWith(".iam.gserviceaccount.com"))
    throw Error("Invalid private storage configuration");
  const headers={};
  if(method==="PUT"){
    if(!isPrivatePdfSizeAllowed(size)) throw Error("Invalid PDF size");
    headers["content-type"]="application/pdf";
    headers["x-goog-content-length-range"]=size+","+size;
    headers["x-goog-if-generation-match"]="0";
  }
  const fields={host,...headers}, names=Object.keys(fields).sort();
  const time=new Date().toISOString().replace(/[-:]|\.\d{3}/g,"");
  const scope=time.slice(0,8)+"/auto/storage/goog4_request";
  const uri="/"+name+"/"+bucket+"/"+key;
  const query="X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential="+
    encodeURIComponent(account.client_email+"/"+scope)+"&X-Goog-Date="+time+
    "&X-Goog-Expires="+(method==="PUT"?600:120)+"&X-Goog-SignedHeaders="+encodeURIComponent(names.join(";"));
  const canonical=[method,uri,query,names.map(n=>n+":"+fields[n]+"\n").join(""),names.join(";"),"UNSIGNED-PAYLOAD"].join("\n");
  const toSign=["GOOG4-RSA-SHA256",time,scope,crypto.createHash("sha256").update(canonical).digest("hex")].join("\n");
  const sig=crypto.sign("RSA-SHA256",Buffer.from(toSign),account.private_key).toString("hex");
  return {url:"https://"+host+uri+"?"+query+"&X-Goog-Signature="+sig,headers};
}
function ticket(bucket,path,size) {
  const dest="gcs/"+path;
  const {url,headers}=signed(bucket,dest,"PUT",size);
  return {bucket,path:dest,provider:"gcs",upload_url:url,headers,max_file_size_bytes:maxPrivatePdfBytes()};
}
async function info(bucket,path) {
  const r=await fetch(signed(bucket,path,"HEAD").url,{method:"HEAD",redirect:"error"});
  return {ok:r.ok,json:async()=>({mimetype:r.headers.get("content-type"),size:r.headers.get("content-length")})};
}
function read(bucket,path,headers={}) {
  return fetch(signed(bucket,path).url,{headers,redirect:"error"});
}
function download(res,bucket,path){
  res.setHeader("Cache-Control","private, no-store");
  return res.status(200).setHeader("Content-Type","application/json").send({url:signed(bucket,path).url,expires_in:120});
}
module.exports={isCloud,relative,signed,ticket,info,read,download};
