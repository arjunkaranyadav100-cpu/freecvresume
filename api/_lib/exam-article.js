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
const labels={post:"Post",count:"Advertised vacancies",start:"Registration starts",end:"Application deadline",exam:"Exam date",education:"Education",age:"Age range",fee:"Application fee",pay:"Pay scale",selection:"Selection process"};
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
 const rows=Object.entries(labels).flatMap(([k,label])=>{
   const item=f[k];
   if(!item||(!jobs&&["age","pay","fee","count","post","education","selection"].includes(k)))return [];
   const value=dates[k]?date(item.value):String(item.value);
   const evidence=item.page?'<a href="'+esc(x.url)+'#page='+item.page+'">PDF p. '+item.page+'</a>':"Listing";
   return ['<div><dt>'+label+'</dt><dd>'+esc(value)+' <small> · '+evidence+'</small></dd></div>'];
 });
 const unknown=jobs?["count","education","age","fee","end","selection"].filter(k=>!f[k]).map(k=>labels[k].toLowerCase()):[];
 const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
 const closed=f.end&&f.end.value<today;
 return '<p>'+intro+'</p>'+(closed?'<p><strong>The listed deadline has passed. Check the official portal for any extension.</strong></p>':'')+
 (rows.length?'<h2>Key details</h2><dl>'+rows.join("")+'</dl>':'')+
 (unknown.length?'<p><strong>Confirm in the original notice</strong> · '+unknown.join(", ")+'. These details could not be established automatically.</p>':'')+
 '<h2>'+action[0]+'</h2><p>'+action[1]+'</p><small>Automatically prepared from the linked listing'+(x.article_facts?.parsed?" and readable PDF text":"")+'. Check the latest official notice and corrections before acting.</small>';
}
module.exports={facts,article,values};
