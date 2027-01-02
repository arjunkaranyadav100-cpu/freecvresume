// Only public notice titles and validated links are returned. Never proxy HTML.
const sources = [
  ["Sarkari Result","https://www.sarkariresult.com/",["sarkariresult.com"]],
  ["NTA","https://nta.ac.in/",["nta.ac.in","nta.nic.in","cdnbbsr.s3waas.gov.in"]],
  ["UPSC","https://www.upsc.gov.in/home/",["upsc.gov.in","upsconline.nic.in","cdnbbsr.s3waas.gov.in"]],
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
    if(items.length>=(source==="Sarkari Result"?180:45))break;
  }
  return items;
}
async function load(source,request){
  let url=source[1];
  const signal=AbortSignal.timeout(6500);
  for(let i=0;i<3;i++){
    const response=await request(url,{redirect:"manual",signal,headers:{Accept:"text/html","User-Agent":"FreeCVResume notice index (+https://www.freecvresume.co.in/)"}});
    if([301,302,303,307,308].includes(response.status)){
      url=safeURL(response.headers.get("location"),url,source[2]);if(!url)break;continue;
    }
    if(!response.ok || !response.headers.get("content-type")?.includes("text/html"))break;
    const parts=[];let size=0;
    for await(const b of response.body){
      size+=b.length;if(size>3500000)throw Error("Size limit");parts.push(b);
    }
    const links=extract(Buffer.concat(parts).toString(),[source[0],url,source[2]]);
    if(source[0]==="Sarkari Result"){
      const policy=response.headers.get("content-security-policy")||"";
      links.embeddable=!response.headers.get("x-frame-options") && !/frame-ancestors/i.test(policy);
    }
    return links;
  }
  return [];
}
let cache,inFlight;
async function updates(){
  if(cache && Date.now()-cache.checked<5*60*1000)return cache;
  if(!inFlight)inFlight=Promise.all(sources.map(s=>load(s,fetch).catch(()=>[]))).then(async groups=>{
    const items=[];
    for(let i=0;i<Math.max(...groups.map(g=>g.length));i++)for(const g of groups)if(g[i])items.push(g[i]);
    return cache={checked:Date.now(),items:await require("./exam-archive").archive(items),fullView:groups[0].embeddable===true && groups[0].length>0};
  }).finally(()=>{inFlight=null;});
  return inFlight;
}
async function handler(req,res){
  res.setHeader("Cache-Control","public, max-age=30, s-maxage=300, stale-while-revalidate=60");
  res.setHeader("X-Content-Type-Options","nosniff");
  return res.status(200).json(await updates());
}
module.exports={updates,handler,extract,safeURL,sources,load};
