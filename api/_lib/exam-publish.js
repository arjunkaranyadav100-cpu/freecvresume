const {supabaseAdmin,supabaseUser,getBearer}=require("./razorpay");
const {archive}=require("./exam-archive");
const {official,sources,permitted,updates}=require("./exam-updates");
const {facts}=require("./exam-article");
const isPdf=x=>official(x)&&/\.pdf$/i.test(new URL(x.url).pathname);
const patch=(x,body)=>supabaseAdmin("exam_notices?id=eq."+x.id+"&updated_at=eq."+encodeURIComponent(x.updated_at)+"&select=id",{
 method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify(body),signal:AbortSignal.timeout(3500)
});
async function readPDF(bytes){
 const {getDocumentProxy}=await import("unpdf");
 const doc=await getDocumentProxy(new Uint8Array(bytes),{isEvalSupported:false,useSystemFonts:false,disableFontFace:true});
 const pages=[];
 try{
  for(let i=1;i<=Math.min(doc.numPages,12);i++){
   const page=await doc.getPage(i);
   const {items}=await page.getTextContent();
   pages.push(items.map(it=>(it.str||"")+(it.hasEOL?"\n":" ")).join("").slice(0,45000));
   page.cleanup();
  }
  return pages;
 }finally{await doc.loadingTask.destroy();}
}
async function download(x){
 if(!isPdf(x))throw Error("Invalid URL");
 const signal=AbortSignal.timeout(10000);
 if(!await permitted(x.url,fetch,signal))throw Error("Unavailable");
 const r=await fetch(x.url,{signal,redirect:"error",headers:{Accept:"application/pdf","User-Agent":"FreeCVResume (+https://www.freecvresume.co.in/)"}});
 if(!r.ok||Number(r.headers.get("content-length"))>8000000)throw Error("Unavailable");
 let len=0;const chunks=[];
 for await(const b of r.body){
  len+=b.length;
  if(len>8000000)throw Error("Oversize");
  chunks.push(b);
 }
 const data=Buffer.concat(chunks);
 if(data.subarray(0,5).toString()!=="%PDF-")throw Error("Unrecognised document");
 return readPDF(data);
}
async function enrich(x){
 const fact_check=new Date().toISOString();
 try{
  const pages=await download(x);
  if(!pages.some(p=>p.trim().length>60))throw Error("Image only");
  const article_facts={version:2,parsed:true,fields:facts(x.title,pages)};
  const changed=await patch(x,{article_facts,fact_check});
  return !!changed.length && Object.keys(article_facts.fields).length>0;
 }catch{
  await patch(x,{fact_check}).catch(()=>{});
  return false;
 }
}
async function tick(){
 // Shared lease across serverless instances. The public trigger accepts no URLs or credentials.
 const granted=await supabaseAdmin("rpc/claim_exam_refresh",{method:"POST",body:"{}"});
 if(granted!==true)return {started:false};
 const feed=await updates(true);
 const priority=x=>!x.fact_check?(x.category==="Jobs & forms"?0:2):x.article_facts?.parsed&&x.article_facts.version!==2?1:3;
 const candidates=feed.items.filter(x=>x.updated_at&&isPdf(x)&&(!x.fact_check||x.article_facts?.parsed&&x.article_facts.version!==2||Date.now()-Date.parse(x.fact_check)>86400000))
  .sort((a,b)=>priority(a)-priority(b)||(priority(a)===3?Date.parse(a.fact_check)-Date.parse(b.fact_check):Date.parse(b.first_seen)-Date.parse(a.first_seen)));
 const batch=candidates.slice(0,3);
 const processed=await Promise.all(batch.map(enrich));
 return {started:true,listings:feed.items.length,checked:batch.length,enriched:processed.filter(Boolean).length,unavailable:feed.unavailable};
}
async function manual(req,res){
 res.setHeader("Cache-Control","no-store");
 const error=(code,message)=>res.status(code).json({error:message});
 try{
  const token=getBearer(req),user=token&&await supabaseUser(token);
  if(!user?.id)return error(401,"Sign in again.");
  const [profile]=await supabaseAdmin("profiles?select=role&id=eq."+encodeURIComponent(user.id));
  if(profile?.role!=="admin")return error(403,"Admin access required.");
  const {title,url,category}=req.body||{};
  if(typeof title!=="string"||!title.trim()||title.length>300||typeof url!=="string"||url.length>1500||!/^https:\/\//.test(url)||!["Results","Admit cards","Answer keys","Jobs & forms","Notices"].includes(category))return error(400,"Check the title, category and HTTPS PDF URL.");
  const source=sources.find(([name])=>isPdf({url,source:name}))?.[0];
  if(!source)return error(400,"Use the direct PDF URL from a supported official site.");
  const row={source,url,title:title.trim(),category};
  const pages=await download(row).catch(()=>null);
  if(!pages)return error(422,"Cannot retrieve this official PDF. Check the link, permissions and 8 MB limit.");
  const [x]=await archive([row]);
  if(!x?.updated_at)return error(503,"Could not save the listing.");
  const parsed=pages.some(p=>p.trim().length>60);
  const changed=await patch(x,{editorial:true,fact_check:new Date().toISOString(),article_facts:{version:2,parsed,fields:facts(x.title,pages)}});
  if(!changed.length)return error(409,"Notice changed. Please refresh.");
  return res.status(200).json({path:"/exam-updates/"+x.slug});
 }catch{return error(503,"Unable to publish the article. Please retry.");}
}
module.exports={readPDF,tick,manual};
