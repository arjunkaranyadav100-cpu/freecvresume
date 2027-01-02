const test=require("node:test"), assert=require("node:assert/strict");
const api=require("../api/_lib/razorpay");
let calls=[], user;
api.supabaseUser=async()=>user;
api.supabaseAdmin=async(path,options)=>calls.push([path,JSON.parse(options.body)]);
const handler=require("../api/payments/download");
const note_id="custom-note-123456-test";
process.env.PDF_VIEW_SECRET="test".repeat(16);
async function send(body={},headers={}) {
  const res={status(n){this.code=n;return this},setHeader(){return this},send(b){this.body=b}};
  await handler({method:"POST",query:{kind:"view"},headers:{
    origin:"https://www.freecvresume.co.in","x-vercel-forwarded-for":"192.0.2.1",
    "user-agent":"Mozilla/5.0",authorization:"Bearer session",...headers
  },body:{action:"start",note_id,...body}},res);
  return res;
}
test("rejects automated, anonymous, speculative and cross-site starts", async()=>{
  for(const h of [{"user-agent":"Googlebot"},{"user-agent":"HeadlessChrome"}, {purpose:"prefetch"},
    {authorization:""},{origin:"https://example.org"},{"x-vercel-forwarded-for":""}])
    assert.ok((await send({},h)).code>=400);
});
test("only a mature, bound ticket and confirmed user reach the counting RPC",async t=>{
  let now=1700000000000;
  t.mock.method(Date,"now",()=>now);
  user={id:"actual",email_confirmed_at:"confirmed"};
  const ticket=(await send()).body.ticket;
  const finish={action:"finish",ticket,reader_id:"fake",views:999};
  assert.equal((await send(finish)).code,403);
  now+=15001;
  assert.equal((await send({...finish,note_id:note_id+"x"})).code,403);
  assert.equal((await send(finish,{authorization:"Bearer other"})).code,403);
  assert.equal((await send(finish,{"x-vercel-forwarded-for":"192.0.2.2"})).code,403);
  user.email_confirmed_at=null;
  assert.equal((await send(finish)).code,403);
  user.email_confirmed_at="confirmed";
  assert.equal((await send(finish)).code,200);
  now+=600000;
  assert.equal((await send(finish)).code,403);
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],"rpc/count_pdf_reader");
  assert.equal(calls[0][1].p_reader,"actual");
  assert.match(calls[0][1].p_network,/^[0-9a-f]{64}$/);
});
test("reader waits for interaction and excludes hidden time",async()=>{
  const html=require("node:fs").readFileSync("study-notes.html","utf8");
  const source=html.slice(html.indexOf("var stopPdfView"),html.indexOf("async function renderVisualCropped"));
  const note={id:note_id}, actions=[],events={};
  let now=100, tick;
  const rect=()=>({top:0,bottom:200,width:300});
  const body={getBoundingClientRect:rect,addEventListener:(type,fn)=>events[type]=fn};
  const c={AbortController,activeReaderNote:note,activeReaderRequestId:1,navigator:{},innerHeight:500,
    document:{getElementById:()=>body,addEventListener:body.addEventListener},performance:{now:()=>now},
    sbClient:{auth:{getSession:async()=>({data:{session:{access_token:"session"}}})}},
    fetch:async(_,o)=>{actions.push(JSON.parse(o.body).action);return {ok:true,json:async()=>({ticket:"ticket"})}},
    setInterval:fn=>{tick=fn},clearInterval:()=>{}};
  require("node:vm").runInNewContext(source,c);
  c.watchPdfView(note,{querySelectorAll:()=>[{naturalWidth:200,getBoundingClientRect:rect}]},1);
  await events.wheel({isTrusted:false});
  assert.equal(actions.length,0);
  await events.wheel({isTrusted:true});
  for(let i=0;i<25;i++){c.document.hidden=i<11;now+=1000;tick()}
  assert.deepEqual(actions,["start"]);
  now+=1000;tick();
  assert.deepEqual(actions,["start","finish"]);
});
