const test=require("node:test"),assert=require("node:assert/strict");
const {extract,safeURL,sources,load}=require("../api/_lib/exam-updates");
test("accepts official notices, decodes entities and collapses duplicates",()=>{
 const rows=extract('<li>Release of Admit Cards for Test 2026 &amp; 2027 <a href="/file.pdf">Read More</a></li><a href="/file.pdf">Duplicate Test Result 2026</a><a href="https://example.org/">Result for Exam 2026</a>',sources[1]);
 assert.deepEqual(rows,[{title:"Release of Admit Cards for Test 2026 & 2027",category:"Admit cards",source:"NTA",url:"https://nta.ac.in/file.pdf"}]);
});
test("no arbitrary destinations or off-domain redirects",async()=>{
 for(const dest of ["javascript:alert(1)","http://nta.ac.in","https://nta.ac.in.bad.test","https://bad@nta.ac.in","//other.example/x"])
 assert.equal(safeURL(dest,sources[1][1],sources[1][2]),null);
 let calls=0;
 assert.deepEqual(await load(sources[0],async()=>{calls++;return new Response(null,{status:302,headers:{Location:"https://other.example"}})}),[]);
 assert.equal(calls,1);
});
test("original portal titles have category links without third party scripts",()=>{
 const rows=extract('<script><a href="/test/">Test Recruitment 2026</a></script><a href="/abc/">Bank Clerk Online Form 2026</a><a href="/res/">UPSC Final Result 2026</a>',sources[0]);
 assert.deepEqual(rows.map(x=>x.category),["Jobs & forms","Results"]);
});
test("offer embedded source only when frame restrictions are absent",async()=>{
 for(const headers of [{},{"x-frame-options":"SAMEORIGIN"},{"content-security-policy":"frame-ancestors 'none'"}]){
  const rows=await load(sources[0],async()=>new Response('<a href="/res/">UPSC Final Result 2026</a>',{headers:{"content-type":"text/html",...headers}}));
  assert.equal(rows.embeddable,!Object.keys(headers).length);
 }
});
