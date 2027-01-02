const test=require('node:test');
const assert=require('node:assert/strict');
const {createCloudOcrHandler,validJpeg}=require('../api/_lib/cloud-ocr');
const jpeg=Buffer.from([255,216,255,224,0,1,2,3,4,5,255,217]).toString('base64');
const page={image:jpeg,language:'hindi',consent:true,pdfHash:'a'.repeat(64),pages:12,page:2};
const usage={allowed:true,month:'2027-01-01',used:1,remaining:29,unlimited:false};
function harness(overrides={}){
 const calls={auth:0,reserve:0,request:0};
 const handler=createCloudOcrHandler({
  getKey:()=> 'fake-key-for-mock',
  authenticate:async()=>{calls.auth++;return {id:'user-1',email_confirmed_at:'2027-01-01'};},
  quota:async(id,mode,doc)=>{if(mode==='reserve')calls.reserve++;calls.doc=doc;return usage;},
  request:async(url,options)=>{calls.request++;calls.url=url;calls.options=options;
    return {ok:true,json:async()=>({responses:[{fullTextAnnotation:{text:'Sample OCR content',pages:[{confidence:.85}]}}]})};
  },...overrides
 });
 const call=async(req={})=>{
   const response={headers:{},setHeader(k,v){this.headers[k]=v;return this;},status(n){this.code=n;return this;},send(b){this.body=b;return this;}};
   await handler({method:'POST',headers:{authorization:'Bearer mock-token'},body:page,...req},response);
   return response;
 };
 return {call,calls};
}
test('advanced OCR status never exposes credentials',async()=>{
 const {call,calls}=harness();const r=await call({method:'GET'});
 assert.equal(r.code,200);assert.equal(r.body.available,true);assert.equal(calls.request,0);assert.doesNotMatch(JSON.stringify(r.body),/fake-key/);
});
test('unconfigured provider fails without auth, quota, or network calls',async()=>{
 const {call,calls}=harness({getKey:()=>''});
 assert.equal((await call({method:'GET'})).body.available,false);assert.equal((await call()).code,503);assert.equal(calls.auth+calls.reserve+calls.request,0);
});
test('rejects unauthenticated, anonymous, and unverified callers',async()=>{
 const h=harness();assert.equal((await h.call({headers:{}})).code,401);assert.equal(h.calls.reserve,0);
 for(const user of [{id:'x',is_anonymous:true,confirmed_at:'yes'},{id:'x'}]){
  const x=harness({authenticate:async()=>user});assert.equal((await x.call()).code,401);assert.equal(x.calls.reserve+x.calls.request,0);
 }
});
test('rejects missing consent, remote URLs, invalid JPEG or unsupported language',async()=>{
 const {call,calls}=harness();
 for(const body of [{image:jpeg,language:'hindi'},{image:'https://example.com/a.jpg',language:'auto',consent:true},{image:'aW52YWxpZA==',language:'auto',consent:true},{image:jpeg,language:'bad',consent:true}]){
  assert.equal((await call({body:{...page,consent:false,...body}})).code,400);
 }
 assert.equal(calls.reserve+calls.request,0);assert.equal(validJpeg(jpeg),true);
});
test('quota refusal or reservation failure prevents any Google OCR calls',async()=>{
 for(const quota of [async()=>({allowed:false,reason:'OCR_LIMIT'}),async()=>{throw Error('database down');}]){
  const h=harness({quota});const r=await h.call();assert.ok([429,503].includes(r.code));assert.equal(h.calls.request,0);
 }
});
test('single page request reserves quota and sends only image and language hint',async()=>{
 const {call,calls}=harness();const r=await call();
 assert.equal(r.code,200);assert.deepEqual(r.body,{text:'Sample OCR content',confidence:85,quota:usage});assert.equal(calls.reserve,1);assert.equal(calls.request,1);
 assert.equal(calls.url,'https://vision.googleapis.com/v1/images:annotate');
 const body=JSON.parse(calls.options.body);assert.equal(body.requests.length,1);
 assert.deepEqual(body.requests[0].features,[{type:'DOCUMENT_TEXT_DETECTION'}]);assert.deepEqual(body.requests[0].imageContext.languageHints,['hi','en']);assert.deepEqual(body.requests[0].image,{content:jpeg});assert.equal(calls.options.headers['x-goog-api-key'],'fake-key-for-mock');
});
test('provider failure does not expose error or retry billable request',async()=>{
 let requests=0;const h=harness({request:async()=>{requests++;return {ok:false}}});const r=await h.call();
 assert.equal(r.code,502);assert.equal(requests,1);assert.equal(h.calls.reserve,1);
});
test('frontend advanced OCR is consent-gated, preserves local fallback and draft',()=>{
 const html=require('fs').readFileSync(require('path').join(__dirname,'../study-notes.html'),'utf8');
 assert.match(html,/id="cloudOcrButton" disabled/);
 assert.match(html,/engine==="cloud"&&!confirm\("Send the selected PDF page images to Google Cloud Vision/);
 assert.match(html,/extractTextViaTesseractOCR\(lastLoadedPdfDoc/);
 assert.match(html,/draft.value=result.text\?/);
 assert.match(html,/id="ocrAppendDraft"/);
});
test('service account uses bearer credentials only after caller validation',async()=>{
 let issued=0;
 const h=harness({getKey:()=>'',getClient:()=>({getAccessToken:async()=>{issued++;return {token:'mock-vision-token'}}})});
 assert.equal((await h.call({method:'GET'})).body.available,true);
 assert.equal((await h.call({headers:{}})).code,401);
 assert.equal(issued,0);
 assert.equal((await h.call()).code,200);
 assert.equal(h.calls.options.headers.Authorization,'Bearer mock-vision-token');
 assert.equal(h.calls.options.headers['x-goog-api-key'],undefined);
 assert.equal(issued,1);
});
test('service account token failure stops before quota and hides internal details',async()=>{
 const h=harness({getClient:()=>({getAccessToken:async()=>{throw Error('internal details')}})});
 const response=await h.call();
 assert.equal(response.code,503);assert.equal(h.calls.reserve+h.calls.request,0);
 assert.doesNotMatch(JSON.stringify(response.body),/internal details/);
});

test('invalid PDF identity or page range never reaches Google',async()=>{
 const {call,calls}=harness();
 for(const data of [{pdfHash:''},{pdfHash:undefined},{page:13},{page:0},{pages:1.5}])
   assert.equal((await call({body:{...page,...data}})).code,400);
 assert.equal(calls.request+calls.reserve,0);
});
test('admin status comes only from server and page requests bind the same file to authenticated user',async()=>{
 const events=[];
 const {call}=harness({quota:async(id,mode,doc,month)=>{events.push({id,mode,doc,month});return usage;}});
 await call({method:'GET'});
 for(const num of [1,2])assert.equal((await call({body:{...page,page:num,role:'admin',userId:'someone'}})).code,200);
 assert.deepEqual(events.map(e=>e.mode),['status','reserve','complete','reserve','complete']);
 assert.ok(events.every(e=>e.id==='user-1'));
 assert.deepEqual(events[1].doc,{hash:page.pdfHash,pages:12});
 assert.deepEqual(events[1].doc,events[3].doc);
 assert.equal(events[2].month,usage.month);
});
test('no completion on failed Vision call and no access on malformed quota result',async()=>{
 const events=[];
 const h=harness({quota:async(id,mode)=>{events.push(mode);return usage;},request:async()=>({ok:false})});
 assert.equal((await h.call()).code,502);assert.deepEqual(events,['reserve']);
 const f=harness({quota:async()=>null});
 assert.equal((await f.call()).code,503);assert.equal(f.calls.request,0);
});
