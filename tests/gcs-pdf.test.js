const test=require("node:test"),assert=require("node:assert/strict"),crypto=require("node:crypto");
const gcs=require("../api/_lib/gcs-pdf");
const {isValidPrivateNotePath}=require("../api/_lib/marketplace");
const {privateKey}=crypto.generateKeyPairSync("rsa",{modulusLength:2048});
process.env.GCS_PDF_BUCKET="private-test-bucket";
process.env.GCS_PDF_SERVICE_ACCOUNT_JSON=JSON.stringify({type:"service_account",client_email:"pdf@example.iam.gserviceaccount.com",private_key:privateKey.export({format:"pem",type:"pkcs8"})});
const creator_id=crypto.randomUUID(),id="custom-note-12345678",path=creator_id+"/"+id+"/"+crypto.randomUUID()+".pdf";
const paid="paid-notes-private",free="notes-private";
test("private cloud tickets bind exact size, MIME and no-overwrite precondition",()=>{
  const t=gcs.ticket(free,path,1024),u=new URL(t.upload_url);
  assert.equal(u.hostname,"storage.googleapis.com");
  assert.equal(u.pathname,"/private-test-bucket/notes-private/"+path);
  assert.equal(t.headers["x-goog-content-length-range"],"1024,1024");
  assert.equal(t.headers["x-goog-if-generation-match"],"0");
  assert.equal(u.searchParams.get("X-Goog-SignedHeaders"),"content-type;host;x-goog-content-length-range;x-goog-if-generation-match");
  assert.equal(new URL(gcs.signed(paid,t.path).url).searchParams.get("X-Goog-Expires"),"120");
  assert.throws(()=>gcs.ticket(free,path,1e10));
  assert.throws(()=>gcs.ticket(free,"../secret.pdf",450));
});
test("owner validation applies to both providers",()=>{
  for(const p of [path,"gcs/"+path]){
    assert.ok(isValidPrivateNotePath(creator_id,id,p));
    assert.ok(!isValidPrivateNotePath(crypto.randomUUID(),id,p));
  }
});
test("cloud reads check PDF signature and range without sending Supabase secrets",async t=>{
  const {verifyPrivatePdfSignature}=require("../api/_lib/razorpay");
  t.mock.method(global,"fetch",async(url,opts)=>{
    assert.equal(new URL(url).pathname,"/private-test-bucket/paid-notes-private/"+path);
    assert.deepEqual(opts.headers,{Range:"bytes=0-4"});
    return new Response("%PDF-",{status:206});
  });
  assert.equal(await verifyPrivatePdfSignature("gcs/"+path),true);
});
test("cloud verification rejects non-PDF content",async t=>{
  const {hashPrivatePdf}=require("../api/_lib/marketplace");
  t.mock.method(global,"fetch",async()=>new Response("x".repeat(400)));
  await assert.rejects(hashPrivatePdf("gcs/"+path,free),/not a valid PDF/);
});
