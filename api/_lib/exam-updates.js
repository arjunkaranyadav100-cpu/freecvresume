// Only public notice titles and validated links are returned. Never proxy HTML.
const robotsParser=require("robots-parser");
const sources = [
  ["SSC","https://ssc.gov.in/home/notice-board",["ssc.gov.in"]],
  ["NTA","https://nta.ac.in/",["nta.ac.in","nta.nic.in","cdnbbsr.s3waas.gov.in"]],
  ["UPSC","https://upsc.gov.in/whats-new",["upsc.gov.in","upsconline.nic.in","cdnbbsr.s3waas.gov.in"]],
  ["IBPS","https://www.ibps.in/",["ibps.in","ibpsonline.ibps.in"]],
  ["Railway","https://www.rrbcdg.gov.in/",["rrbcdg.gov.in","rrbapply.gov.in"]]
];
function safeURL(raw,base,domains) {
  try {
    const u=new URL(raw.replace(/&amp;/g,"&"),base);
    if(u.protocol!=="https:" || u.port || u.username || u.password ||
      !domains.some(d=>u.hostname===d || u.hostname.endsWith("."+d)))return null;
    u.hash="";
    return u.href;
  }catch{return null;}
}
function plain(html){
  const entities={amp:"&",quot:'"',apos:"'",nbsp:" ",lt:"<",gt:">",ndash:"–",mdash:"—"};
  return html.replace(/<[^>]*>/g," ").replace(/&(#x[\da-f]+|#\d+|\w+);/gi,(_,id)=>{
    if(id[0]!=="#")return entities[id]||" ";
    const code=id[1]==="x"?parseInt(id.slice(2),16):Number(id.slice(1));
    return code>0 && code<=1114111?String.fromCodePoint(code):" ";
  }).replace(/\s+/g," ").trim();
}
function extract(html,[source,base,domains]){
  const clean=html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi," ");
  const items=[],seen=new Set();
  const anchors=/<a\b[^>]*?\shref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi;
  let previous=0;
  for(const m of clean.matchAll(anchors)){
    const before=clean.slice(Math.max(previous,m.index-850),m.index);
    previous=m.index+m[0].length;
    const url=safeURL(m[1].trim(),base,domains);
    if(!url || url===base || seen.has(url))continue;
    let title=plain(m[2]);
    if(/^(read more|click here|view|download|pdf|view details|know more)(\s*→)?$/i.test(title)||!title)
      title=plain(before.split(/<\/(?:li|tr|article)>/i).pop());
    // Some boards put the exam title in a table cell before a PDF download.
    if(/^(?:view|download|pdf|click here|read more)\b.{0,32}$/i.test(title) && /<td\b/i.test(before)){
      const context=plain(before.split(/<tr\b[^>]*>/i).pop());
      if(context.length>=18)title=context;
    }
    title=title.replace(/^(new\s+|\W*click here (to|for)\s+)/i,"").trim();
    if(title.length<18 || title.length>360 || (!/\d/.test(title) && !/\.pdf$/i.test(url.split("?")[0])) ||
      /tender|quotation|empanelment|privacy|copyright|all rights reserved|disclaimer|annual report|screen reader/i.test(title))continue;
    const category=/result|merit list|selected candidates|score ?card|cut.off|allotment|shortlist/i.test(title)?"Results":
      /admit card|hall ticket|call letter|city intimation|e-call/i.test(title)?"Admit cards":
      /answer key|answer sheet|response sheet|objection/i.test(title)?"Answer keys":
      /recruit|vacanc|apply online|application|registration|advertisement|online form/i.test(title)?"Jobs & forms":
      /exam|test|schedule|corrigendum|notice|notification|interview|candidates|CEN\s|CRP[- ]|UGC|NEET|JEE/i.test(title)?"Notices":null;
    if(!category)continue;
    seen.add(url);items.push({title,url,category,source});
    if(items.length>=45)break;
  }
  return items;
}
function official(x){
  const source=sources.find(s=>s[0]===x.source);
  return !!source && safeURL(x.url,source[1],source[2])===x.url;
}
const actions={
  Results:"Check the result stage and roll number before relying on a selection list.",
  "Admit cards":"Confirm the reporting time, venue and accepted photo ID.",
  "Jobs & forms":"Check the post code, eligibility and application window before submitting a form.",
  "Answer keys":"Match question IDs and check the deadline for raising objections.",
  Notices:"Check the exam session and any changes to the schedule."
};
function summary(x){
  const ref=x.title.match(/\b(?:CEN|CRP|Advt\.?)(?: No\.?)?[- :]+[A-Z0-9][A-Z0-9/-]*\b/i);
  const exam=x.title.match(/\b(?:NEET|JEE|CUET|UGC[- ]NET|CSIR[- ]NET|GAT-B|SSC CGL|CHSL|NTPC|NDA|CDS|CMAT|SWAYAM|NIFT|NCHM|AISSEE|NCET)\b/i);
  const topic=ref?.[0]||exam?.[0];
  return x.source+(topic?" · "+topic:"")+" — "+actions[x.category];
}
const agent="FreeCVResume";
const headers={"User-Agent":agent+" (+https://www.freecvresume.co.in/)"};
async function permitted(url,request,signal){
  const rulesURL=new URL("/robots.txt",url).href;
  const response=await request(rulesURL,{redirect:"manual",signal,headers});
  if([404,410].includes(response.status))return true;
  if(!response.ok)return false;
  const body=await response.text();
  if(body.length>512000||/<html\b/i.test(body))return false;
  const rules=robotsParser(rulesURL,body);
  return rules.isAllowed(url,agent)===true && !(rules.getCrawlDelay(agent)>300);
}
async function load(source,request){
  let url=source[1];
  const signal=AbortSignal.timeout(9000);
  for(let i=0;i<3;i++){
    if(!await permitted(url,request,signal))break;
    const response=await request(url,{redirect:"manual",signal,headers:{...headers,Accept:"text/html"}});
    if([301,302,303,307,308].includes(response.status)){
      url=safeURL(response.headers.get("location"),url,source[2]);if(!url)break;continue;
    }
    if(!response.ok || !response.headers.get("content-type")?.includes("text/html"))break;
    const parts=[];let size=0;
    for await(const b of response.body){
      size+=b.length;if(size>3500000)throw Error("Size limit");parts.push(b);
    }
    const links=extract(Buffer.concat(parts).toString(),[source[0],url,source[2]]);
    return links;
  }
  return [];
}
let cache,inFlight;
async function updates(force=false){
  if(!force && cache && Date.now()-cache.checked<5*60*1000)return cache;
  if(!inFlight)inFlight=Promise.all(sources.map(s=>load(s,fetch).catch(()=>[]))).then(async groups=>{
    const items=[];
    for(let i=0;i<Math.max(...groups.map(g=>g.length));i++)for(const g of groups)if(g[i])items.push(g[i]);
    const {archive,read}=require("./exam-archive");
    let rows=(await archive(items)).filter(official);
    const archived=!rows.length;
    if(archived){
      const allowed=sources.map(s=>s[0]).join(",");
      rows=(await read("source=in.("+allowed+")&order=first_seen.desc,id&limit=200").catch(()=>[])).filter(official);
    }
    const extra=await read("editorial=eq.true&order=first_seen.desc&limit=100").catch(()=>[]);
    rows=[...new Map([...rows,...extra.filter(official)].map(x=>[x.id,x])).values()];
    rows.sort((a,b)=>Date.parse(b.first_seen)-Date.parse(a.first_seen));
    const unavailable=sources.filter((_,i)=>!groups[i].length).map(s=>s[0]);
    return cache={checked:Date.now(),items:rows.map(x=>({...x,summary:summary(x)})),unavailable,archived};
  }).finally(()=>{inFlight=null;});
  return inFlight;
}
async function handler(req,res){
  if(req.query?.refresh==="1"){
    res.setHeader("Cache-Control","no-store");
    try{return res.status(200).json(await require("./exam-publish").tick());}
    catch{return res.status(503).json({error:"Refresh unavailable"});}
  }
  res.setHeader("Cache-Control","public, max-age=15, s-maxage=60, stale-while-revalidate=10");
  res.setHeader("X-Content-Type-Options","nosniff");
  const feed=await updates();
  return res.status(200).json({...feed,items:feed.items.map(({article_facts,fact_check,editorial,...item})=>item)});
}
module.exports={permitted,official,summary,updates,handler,extract,safeURL,sources,load};
