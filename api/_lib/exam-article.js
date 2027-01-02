// Only labelled, unambiguous facts are eligible for automatic publication.
// Page 0 means the authority's listing, positive values refer to PDF pages.
const datePattern="(\\d{1,2}[-./ ](?:\\d{1,2}|[A-Za-z]{3,9})[-./ ](?:20\\d{2}|\\d{2}))(?!\\d)";
const dates={
 start:"registration (?:starts? (?:on )?|from )|opening date (?:for|of) (?:online )?(?:application|registration)|online registration (?:begins|starts)",
 end:"last date (?:and time )?(?:of|for) (?:submission of |receipt of )?(?:online )?(?:applications?|registration)|closing date (?:for|of) (?:online )?(?:applications?|registration)|registration (?:ends|closes)(?: on)?|last date to apply(?: online)?",
 exam:"date of (?:the )?(?:written |online )?(?:examination|exam|test)|exam date"
};
function calendarDate(s){
 const [d,m,y]=s.toLowerCase().split(/[-./ ]/);
 const month=/^\d+$/.test(m)?Number(m):1+"jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(m.slice(0,3));
 const year=Number(y.length===2?"20"+y:y),dt=new Date(Date.UTC(year,month-1,Number(d)));
 if(dt.getUTCFullYear()!==year||dt.getUTCMonth()!==month-1||dt.getUTCDate()!==Number(d))return null;
 return dt.toISOString().slice(0,10);
}
function facts(title,pages=[]){
 const found={};
 function add(key,value,page){
  if(value==null)return;
  const options=found[key]??=new Map();
  if(!options.has(value)||page)options.set(value,{value,page});
 }
 [title,...pages].forEach((raw,page)=>{
  const text=raw.replace(/[\t ]+/g," ").slice(0,45000);
  const flat=text.replace(/\s+/g," ").replace(/on-line/gi,"online");
  const reference=flat.match(/\bAdvertisement (?:Number|No\.?)\s*:\s*([A-Z0-9./-]{4,40})\b/i);
  if(reference)add("reference",reference[1],page);
  for(const m of flat.matchAll(/\b(Opening date for online registration|Last date of online submission) of applications with fee through website www\.ibps\.in\.? (\d{2}\.\d{2}\.20\d{2})/gi))
   add(/^opening/i.test(m[1])?"start":"end",calendarDate(m[2]),page);
  const selection=flat.match(/Selection process \(([A-Za-z ,&-]{8,110})\) [A-Za-z]+(?:[ /-]+[A-Za-z]+)? 20\d\d/i);
  if(selection)add("selection",selection[1]+" (stages vary by post)",page);
  if(/there is no application fee prescribed/i.test(flat))add("fee","No application fee",page);
  for(const m of flat.matchAll(/intimation charges payable [^.]{0,10}\d{2}\.\d{2}\.\d{4}.{0,115}?Rs\.\s*([0-9,]+)\/- for each candidate/gi))add("fee","₹"+m[1]+" per candidate, excluding bank charges",page);
  // Match a role and both age bounds in the same table row. Never treat a serial number as a vacancy count.
  const table=flat.match(/Post(?: Name)? Age as on (\d{2}\.\d{2}\.20\d{2}) Educational Qualifications/i);
  if(table && calendarDate(table[1])){
   for(const m of flat.matchAll(/\b\d{2}\. ([A-Z][A-Za-z &()/-]{2,88}?) Minimum: (\d{2}) years Maximum: (\d{2}) years/gi)){
    if(+m[2]<15||+m[3]>75||+m[3]<=+m[2])continue;
    const role=m[1].replace(/--/g,"–");
    add("role"+page,role+" · "+m[2]+"–"+m[3]+" years on "+date(calendarDate(table[1])),page);
   }
  }
  if(page && /educational qualifications?|essential qualifications?/i.test(flat))add("education"+page,true,page);
  for(const [key,label] of Object.entries(dates)){
   const re=new RegExp("(?:^|[^a-z])(?:"+label+")\\s*[:–-]?\\s*"+datePattern+"(?!\\s*(?:to\\b|[-–]\\s*\\d|and\\b\\s*\\d))","gi");
   for(const m of text.matchAll(re))add(key,calendarDate(m[1]),page);
  }
  for(const m of text.matchAll(/\b(?:total (?:number of )?(?:posts|vacancies)|vacancies (?:are|is)(?: approximately)?|(?:number|no\.) of vacancies|recruitment (?:for|of)|filling up of)\s*[:–-]?\s*(\d{1,6}(?:,\d{3})?)(?![\d.,/-]\d|\d)/gi)){
   const n=Number(m[1].replace(",",""));
   const after=text.slice(m.index+m[0].length);
   if(page&&/recruitment|filling/i.test(m[0]))continue;
   if(/recruitment|filling/i.test(m[0])&&(!/^\s+[A-Za-z]/.test(after)||/^\s*(?:years?|batch|exam|cycle)\b/i.test(after)))continue;
   if(n>0&&n<500000&&(!(n>=2000&&n<=2099)||/total|vacancies/i.test(m[0]))&&!/^\s*(?:%|to\s+\d|[–-]\s*\d)/.test(after))add("count",n,page);
  }
  for(const m of text.matchAll(/\b(?:age limit|age range)\s*[:–-]?\s*(\d{2})\s*(?:years? )?(?:to|[-–])\s*(\d{2}) years?\b/gi)){
   if(+m[1]>=15 && +m[1]<+m[2] && +m[2]<=75)add("age",m[1]+"–"+m[2]+" years",page);
  }
  for(const m of text.matchAll(/(?:^|\n)\s*(name of (?:the )?post|educational qualification|minimum qualification|selection process|pay scale|application fee)\s*[:–]\s*([^\n]{3,130})(?=\n|$)/gi)){
   const key=/post/i.test(m[1])?"post":/qualification/i.test(m[1])?"education":/selection/i.test(m[1])?"selection":/fee/i.test(m[1])?"fee":"pay";
   const v=m[2].trim();
   if(!v||/@|https?:|<|>|\b(?:see|refer|below|annexure|following)\b|(?:[,;:-]|\b(?:or|and|from|with|of|for|in))$/i.test(v))continue;
   if(key==="fee"&&!/^(?:nil|free|(?:₹|rs\.?|INR)\s*[\d,]+(?:\/-)?)$/i.test(v))continue;
   add(key,v,page);
  }
 });
 const result={};
 for(const [k,v] of Object.entries(found))if(v.size===1)result[k]=v.values().next().value;
 if(result.start&&result.end&&result.start.value>result.end.value){delete result.start;delete result.end;}
 return result;
}
const labels={reference:"Advertisement number",post:"Post",count:"Advertised vacancies",start:"Registration starts",end:"Application deadline",exam:"Exam date",education:"Education",age:"Age range",fee:"Application fee",pay:"Pay scale",selection:"Selection process"};
function values(x){
 const data=x.article_facts||{};
 return data.parsed?data.fields:facts(x.title);
}
function date(v){return new Date(v+"T00:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"});}
function article(x,esc){
 const f=values(x),jobs=x.category==="Jobs & forms";
 const title=esc(x.title),source=esc(x.source);
 const action={
  Results:["Result check","Find your roll number in the list for your exam stage. Check the next step and its reporting instructions before making travel plans."],
  "Admit cards":["Before the exam","Download the correct shift’s admit card through the official portal. Compare your photograph and name with the identification you will carry."],
  "Answer keys":["Review your answers","Use the paper code and question IDs from your response sheet. If objections are accepted, keep the evidence and receipt for each challenge."],
  "Jobs & forms":["How to apply","Open the notice and match your post code with the vacancy table. Check the cut-off date for age and qualifications, including any applicable relaxations. Use only the registration link named by the authority. Save the submitted form and payment receipt."],
  Notices:["How to use this update","Match the exam name, session and notice number against your application. If this is a correction, compare it with the earlier notice and keep the revised instructions."]
 }[x.category];
 const role=jobs&&x.title.match(/^(.{2,60}?) recruitment (?:of|for) (?:the posts? of )?(?:\d[\d,]* )?(.{3,130}?)(?= registration from|$)/i);
 const subject=role?esc(role[1])+" · "+esc(role[2]):title;
 let intro=jobs?"The recruitment update listed by "+source+" covers "+subject+".":source+" lists the following update for candidates — "+title+".";
 if(jobs&&f.count)intro+=" The notice indicates "+f.count.value.toLocaleString("en-IN")+" vacancies. Check the breakdown by post and category, as totals can change.";
 if(f.start)intro+=" Registration is listed from "+date(f.start.value)+".";
 if(f.end)intro+=" The listed closing date is "+date(f.end.value)+".";
 if(f.exam)intro+=" The stated exam date is "+date(f.exam.value)+".";
 const roleFields=Object.keys(f).filter(k=>/^role\d+$/.test(k));
 const extra={};
 if(jobs){
  for(const k of roleFields)extra[k]="Post and age on the reference date";
  for(const k of Object.keys(f).filter(k=>/^education\d+$/.test(k)).slice(0,4))extra[k]="Qualifications";
 }
 const rows=Object.entries({...labels,...extra}).flatMap(([k,label])=>{
   const item=f[k];
   if(!item||(!jobs&&["age","pay","fee","count","post","education","selection"].includes(k)))return [];
   const value=k.startsWith("education")&&item.value===true?"Check degree and experience requirements":dates[k]?date(item.value):String(item.value);
   const evidence=item.page?'<a href="'+esc(x.url)+'#page='+item.page+'">PDF p. '+item.page+'</a>':"Listing";
   return ['<div><dt>'+label+'</dt><dd>'+esc(value)+' <small> · '+evidence+'</small></dd></div>'];
 });
 if(roleFields.length)intro+=" The notice gives separate age requirements by post. Use the row for the position you are applying for.";
 const unknown=jobs?["count","education","age","fee","end","selection"].filter(k=>!f[k]&&!(k==="age"&&roleFields.length)).map(k=>labels[k].toLowerCase()):[];
 const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
 const closed=f.end&&f.end.value<today;
 return '<p>'+intro+'</p>'+(closed?'<p><strong>The listed deadline has passed. Check the official portal for any extension.</strong></p>':'')+
 (rows.length?'<h2>Key details</h2><dl>'+rows.join("")+'</dl>':'')+
 (unknown.length?'<p><strong>Confirm in the original notice</strong> · '+unknown.join(", ")+'. These details could not be established automatically.</p>':'')+
 '<h2>'+action[0]+'</h2><p>'+action[1]+'</p><small>Automatically prepared from the linked listing'+(x.article_facts?.parsed?" and readable PDF text":"")+'. Check the latest official notice and corrections before acting.</small>';
}
module.exports={facts,article,values};
