const {createHash}=require("node:crypto");
const {supabaseAdmin}=require("./razorpay");
function identify(x){
  const id=createHash("sha256").update(x.url).digest("hex").slice(0,20);
  const stem=x.title.toLowerCase().replace(/[^a-z0-9]+/g,"-").slice(0,70).replace(/^-|-$/g,"");
  return {...x,id,slug:(stem||"notice")+"-"+id};
}
const read=query=>supabaseAdmin("exam_notices?select=*&"+query,{signal:AbortSignal.timeout(3500)});
async function archive(rows){
  const items=[...new Map(rows.map(x=>[x.url,identify(x)])).values()];
  if(!items.length)return [];
  try{
    await supabaseAdmin("exam_notices?on_conflict=id",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=minimal"},
      body:JSON.stringify(items),signal:AbortSignal.timeout(3500)});
    const batches=[];
    for(let i=0;i<items.length;i+=140)batches.push(read("id=in.("+items.slice(i,i+140).map(x=>x.id).join(",")+")"));
    const saved=new Map((await Promise.all(batches)).flat().map(x=>[x.id,x]));
    return items.map(x=>saved.get(x.id)||x);
  }catch{console.warn("Exam archive temporarily unavailable");return items;}
}
module.exports={identify,archive,read};
