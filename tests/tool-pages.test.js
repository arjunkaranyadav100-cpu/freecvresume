const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const read=file=>fs.readFileSync(require("node:path").join(__dirname,"..",file),"utf8");
const pages=["index","study-notes","photo-resizer","typing-test","sarkari-result"];
const tools=["resume","notes","resizer","typing","results"];
const urls=pages.map(p=>p==="index"?"/":"/"+p+".html");
test("each tool has a unique landing page, canonical, navigation and footer",()=>{
 const titles=new Set(),descriptions=new Set();
 pages.forEach((p,i)=>{
  const h=read(p+".html"),canonical="https://www.freecvresume.co.in"+urls[i];
  const title=h.match(/<title>(.*?)<\/title>/)[1],desc=h.match(/name="description" content="([^"]+)"/)[1];
  titles.add(title);descriptions.add(desc);
  assert.ok(h.includes('rel="canonical" href="'+canonical+'"'));
  assert.ok(read("sitemap.xml").includes("<loc>"+canonical+"</loc>"));
  for(const [key,value] of Object.entries({title,description:desc,url:canonical}))assert.ok(h.includes('property="og:'+key+'" content="'+value+'"'));
  const nav=h.match(/<nav[^>]*>([\s\S]*?)<\/nav>/)[1];
  for(const u of urls)assert.ok(nav.includes('href="'+u+'"'));
  assert.equal((nav.match(/aria-current="page"/g)||[]).length,1);
  assert.deepEqual([...h.matchAll(/<section id="tab-([a-z]+)"/g)].map(m=>m[1]),[tools[i]]);
  assert.equal((h.match(/<h1\b/g)||[]).length,1);
  assert.doesNotMatch(h,/switchTab\(|cdn\.tailwindcss\.com|Google Search Indexable PDF Word Directory|Sanitizing Coaching|data-keywords="|© 2026|Karein/i);
  assert.ok(h.includes("© 2027 FreeCVResume.co.in • All Rights Reserved."));
  for(const file of ["about","terms","privacy-policy","contact"])assert.ok(h.includes('href="/'+file+'.html"')&&read(file+'.html').includes("<h1"));
  if(i!==1)assert.doesNotMatch(h,/supabase-js|syncNotesFromSupabase/);
  if(i>1)assert.doesNotMatch(h,/documents\.js|pdf\.min\.js|tesseract\.js/i);
  for(const m of h.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)){
    if(m[1].includes("ld+json"))JSON.parse(m[2]);else new vm.Script(m[2]);
  }
 });
 assert.equal(titles.size,5);assert.equal(descriptions.size,5);
});
test("old URLs preserve query strings, authentication and payment state on the correct page",()=>{
 const js=read("index.html").match(/<script>([\s\S]*?)<\/script>/)[1];
 for(const [search,hash,expected] of [
  ["?tab=notes&access=free","#noteDiscovery",1],["?tab=typing","",3],["?tab=resizer","",2],["?tab=results","",4],
  ["?shared_note_id=custom-note-123&purchase_return=1","",1],["?code=abc","",1],["?google_start=1","",1],["","#access_token=x",1],
  ["?tab=__proto__","",0],["?tab=resume","",0],["?tab=https://example.org","",0]
 ]){
  let dest=null;
  vm.runInNewContext(js,{URLSearchParams,location:{search,hash,replace:x=>dest=x}});
  assert.equal(dest,expected?urls[expected]+search+hash:null);
 }
});
