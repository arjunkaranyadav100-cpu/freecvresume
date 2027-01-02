const {article}=require("./exam-article");
const {updates,official,summary,sources}=require("./exam-updates");
const {read}=require("./exam-archive");
const host="https://www.freecvresume.co.in",hub="/sarkari-result";
const guide={
 "Results":["परिणाम","Search the roll number in the correct stage and category. Check whether the list is provisional before planning document verification.","रोल नंबर और परीक्षा का चरण मिलाएँ। अस्थायी सूची में नाम होने पर दस्तावेज़ सत्यापन की तारीख भी देखें।"],
 "Admit cards":["प्रवेश पत्र","Check the shift, gate closing time and permitted ID. A city slip alone does not replace the admit card.","शहर की पर्ची और प्रवेश पत्र अलग होते हैं। केंद्र का पता, गेट बंद होने का समय और पहचान पत्र के नियम जाँचें।"],
 "Answer keys":["उत्तर कुंजी","Match question IDs with your response sheet. Check the objection window and evidence requirements for provisional keys.","प्रश्न आईडी को अपनी उत्तर शीट से मिलाएँ। प्रारंभिक कुंजी पर आपत्ति की समय सीमा और प्रमाण की शर्तें देखें।"],
 "Jobs & forms":["भर्ती और आवेदन","Match the post code, age cut-off date and qualifications. Save the submitted form and fee receipt.","पद का कोड, आयु गणना की तारीख और योग्यता जाँचें। आवेदन जमा करने के बाद रसीद और फॉर्म सुरक्षित रखें।"],
 "Notices":["परीक्षा सूचना","Match the notice number and exam cycle. Check for a revised schedule or correction before arranging travel.","सूचना संख्या और परीक्षा सत्र मिलाएँ। यात्रा से पहले संशोधित कार्यक्रम या शुद्धिपत्र जाँचें।"]
};
const esc=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const path=x=>"/exam-updates/"+x.slug;
function valid(x){

 return official(x) && Object.hasOwn(guide,x.category) && /^[a-z0-9-]{20,96}$/.test(x.slug);
}
function page(route,title,desc,body,notice){
 const trail=[["FreeCVResume","/"],["Government Jobs & Exam Updates",hub]];
 if(route!==hub)trail.push([title,route]);
 let schema={"@context":"https://schema.org","@type":"BreadcrumbList",itemListElement:trail.map(([name,p],i)=>({"@type":"ListItem",position:i+1,name,item:host+p}))};
 if(notice?.first_seen){
   const breadcrumb=schema;
   schema={"@context":"https://schema.org"};
   schema["@graph"]=[breadcrumb,{"@type":"Article",headline:notice.title,datePublished:notice.first_seen,dateModified:notice.updated_at||notice.first_seen,mainEntityOfPage:host+route,citation:notice.url,author:{"@type":"Organization",name:"FreeCVResume",url:host+"/about.html"}}];
 }
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${esc(title)} | FreeCVResume</title><meta name="description" content="${esc(desc)}">
 <link rel="canonical" href="${host+route}"><meta property="og:url" content="${host+route}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="website">
 <script type="application/ld+json">${JSON.stringify(schema).replaceAll("<","\\u003c")}</script>
 <style>dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:10px}dl div{background:#f3f5ff;padding:14px;border-radius:12px}dt{font-size:13px;color:#534aaa;font-weight:650}dd{margin:4px 0;font-weight:600}dd small{font-weight:400}*{box-sizing:border-box}body{background:#f5f7fd;color:#152444;font:16px/1.6 system-ui;margin:auto;max-width:920px;padding:20px;overflow-wrap:anywhere}a{color:#4136bd;text-underline-offset:3px}header,nav{display:flex;gap:12px;align-items:center;flex-wrap:wrap}header{justify-content:space-between;padding:8px 0 24px}header a:first-child{font-size:21px;font-weight:850;text-decoration:none}article,section{background:white;border:1px solid #dee4ef;border-radius:18px;padding:clamp(16px,4vw,34px);margin:18px 0}h1,h2{line-height:1.32;margin:10px 0}h1{font-size:clamp(24px,4vw,35px)}nav a,.btn,button{font:600 14px system-ui;cursor:pointer;display:inline-block;padding:12px 14px;background:#e9eaff;border:0;border-radius:10px;text-decoration:none;color:#383199}.btn{background:#453aca;color:white}small,footer{color:#526280}ul{list-style:none;padding:0;margin:0}li{padding:14px 0;border-bottom:1px solid #e3e8f0}li a{display:block;font-weight:600}li:last-child{border:0}footer{font-size:14px}</style></head>
 <body><header><a href="/">FreeCVResume</a><a href="/sarkari-result.html">Search & filter · खोजें</a></header><main>${body}</main>
 <footer>Independent directory · सरकारी वेबसाइट नहीं है। आवेदन, फीस और तारीख की पुष्टि संबंधित विभाग की वेबसाइट पर करें।</footer></body></html>`;
}
function list(rows){
 return '<ul>'+rows.map(x=>`<li><small>${esc(x.source)}</small><a href="${path(x)}">${esc(x.title)}</a></li>`).join("")+'</ul>';
}
function directory(rows){
 const groups=Object.entries(guide).map(([key,[hi]],i)=>({key,hi,i,items:rows.filter(x=>x.category===key)})).filter(g=>g.items.length);
 return page(hub,"Government Jobs & Exam Updates · Jobs, Admit Cards, Answer Keys & Exam Results","सरकारी भर्ती, प्रवेश पत्र, उत्तर कुंजी और परीक्षा परिणाम देखें। Browse exam updates by category with links to source notices.",
 `<h1>Government Jobs & Exam Updates · परीक्षा अपडेट</h1><p>Choose a category to find the source notice and a checklist in Hindi and English. सूचनाएँ स्रोत के अनुसार बदलती हैं।</p>
 <nav>${groups.map(g=>`<a href="#group${g.i}">${g.hi} (${g.items.length})</a>`).join("")}</nav>
 ${groups.map(g=>`<section id="group${g.i}"><h2>${esc(g.key)} · ${g.hi}</h2>${list(g.items)}</section>`).join("")}`);
}
function detail(x,related){
 const [hi,en,hindi]=guide[x.category],link=host+path(x);
 const authority=sources.find(([name])=>name===x.source);
 const date=x.first_seen?new Date(x.first_seen).toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata",dateStyle:"medium"}):"";
 return page(path(x),x.title,x.title.slice(0,105)+" · "+hi+" · "+x.source+" — Source link and verification checklist.",
 `<a href="${hub}">← All exam updates</a><article><small>${esc(x.category)} · ${hi}</small><h1>${esc(x.title)}</h1>
 ${article(x,esc)}
 <p>Source · ${esc(x.source)} ${date?" · First listed here "+date:""}</p>
 <nav><a class="btn" href="${esc(x.url)}" rel="noreferrer">Open source · सूचना देखें ↗</a>
 ${authority?`<a href="${authority[1]}">${authority[0]} website ↗</a>`:""}</nav>
 <p>Listings may expire. Check the latest notice before acting.</p><h2>What to check · क्या जाँचें</h2><p lang="hi">${hindi}</p><p>${en}</p>
 <nav><button onclick="navigator.clipboard.writeText(location.origin+location.pathname).then(()=>this.textContent='Copied ✓').catch(()=>prompt('Copy link',location.href))">Copy link</button><a rel="noreferrer" href="https://wa.me/?text=${encodeURIComponent(x.title+" "+link)}">Share on WhatsApp</a></nav></article>
 ${related.length?"<section><h2>Related updates · अन्य सूचनाएँ</h2>"+list(related)+"</section>":""}`,x);
}
function xml(rows){
 return '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+rows.map(x=>'<url><loc>'+host+path(x)+'</loc>'+(x.updated_at?'<lastmod>'+new Date(x.updated_at).toISOString()+'</lastmod>':'')+'</url>').join("")+'</urlset>';
}
async function handler(req,res){
 const {examPage,slug}=req.query;
 res.setHeader("X-Content-Type-Options","nosniff");
 function send(code,body,type="text/html"){
  res.setHeader("Content-Type",type+"; charset=utf-8");
  res.setHeader("Cache-Control",code===200?"public, max-age=30, s-maxage=60, stale-while-revalidate=10":"no-store");
  if(code!==200)res.setHeader("X-Robots-Tag","noindex");
  res.status(code);return res.end(req.method==="HEAD"?"":body);
 }
 const missing=()=>send(404,'<a href="/sarkari-result">Notice not found · Browse exam updates</a>');
 try{
  if(examPage==="detail"){
   if(typeof slug!=="string"||!/^([a-z0-9-]{1,70})-[a-f0-9]{20}$/.test(slug))return missing();
   const [x]=await read("id=eq."+slug.slice(-20));
   if(x&&!official(x))return send(410,'<a href="/sarkari-result.html">Listing retired · Find official updates</a>');
   if(!x||!valid(x))return missing();
   if(x.slug!==slug){res.setHeader("Location",path(x));return send(301,"");}
   const more=await read("source=eq."+encodeURIComponent(x.source)+"&id=neq."+x.id+"&order=first_seen.desc,id&limit=60").catch(()=>[]);
   const tokens=x.title.toLowerCase().match(/[a-z]{3,}/g)||[];
   const score=y=>tokens.filter(t=>y.title.toLowerCase().includes(t)).length+Number(y.category===x.category);
   return send(200,detail(x,more.filter(valid).filter(y=>score(y)>0).sort((a,b)=>score(b)-score(a)).slice(0,5)));
  }
  if(!["hub","xml"].includes(examPage))return missing();
  let rows=(await updates()).items.filter(x=>x.first_seen&&valid(x));
  if(!rows.length)rows=(await read("source=in.("+sources.map(s=>s[0]).join(",")+")&order=first_seen.desc,id&limit=250")).filter(valid);
  if(examPage==="xml"){
   const saved=await read("source=in.("+sources.map(s=>s[0]).join(",")+")&order=updated_at.desc,id&limit=1000").catch(()=>[]);
   rows=[...new Map([...rows,...saved.filter(valid)].map(x=>[x.id,x])).values()];
  }
  if(rows.length)return examPage==="xml"?send(200,xml(rows),"application/xml"):send(200,directory(rows));
 }catch{console.warn("Exam page unavailable");}
 return send(503,"Exam updates temporarily unavailable. Please retry shortly.");
}
module.exports={handler,directory,detail,xml,valid};
