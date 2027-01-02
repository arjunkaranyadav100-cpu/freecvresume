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
 assert.deepEqual(await load(sources[0],async url=>{if(url.endsWith("robots.txt"))return new Response("",{status:404});calls++;return new Response(null,{status:302,headers:{Location:"https://other.example"}})}),[]);
 assert.equal(calls,1);
});
test("original portal titles have category links without third party scripts",()=>{
 const rows=extract('<script><a href="/test/">Test Recruitment 2026</a></script><a href="/abc/">Bank Clerk Online Form 2026</a><a href="/res/">UPSC Final Result 2026</a>',sources[0]);
 assert.deepEqual(rows.map(x=>x.category),["Jobs & forms","Results"]);
});
test("only authority sites can supply links, including archived notices",()=>{
 const {official}=require("../api/_lib/exam-updates");
 assert.deepEqual(sources.map(x=>x[0]).sort(),["IBPS","NTA","Railway","SSC","UPSC"]);
 assert.equal(official({source:"Sarkari Result",url:"https://www.sarkariresult.com/"}),false);
 assert.equal(official({source:"NTA",url:"https://www.sarkariresult.com/"}),false);
 assert.equal(official({source:"NTA",url:"https://nta.ac.in/post.pdf"}),true);
 assert.doesNotMatch(require("fs").readFileSync("sarkari-result.html","utf8"),/iframe|sarkariresult\.com|examFullView/i);
});
test("skip boards with denied or unavailable crawl rules",async()=>{
 for(const rules of [new Response("User-agent: *\nDisallow: /"),new Response("",{status:503})]){
  const seen=[];
  assert.deepEqual(await load(sources[0],async url=>{seen.push(url);return rules}),[]);
  assert.deepEqual(seen,["https://ssc.gov.in/robots.txt"]);
 }
});
test("allowed notice with context from the same table row",async()=>{
 const rows=await load(sources[0],async url=>url.endsWith("robots.txt")?new Response("User-agent: *\nAllow: /"):new Response('<tr><td>SSC CGL 2026 Answer Key</td><td><a href="/answer.pdf">Download</a></td></tr>',{headers:{"content-type":"text/html"}}));
 assert.equal(rows[0].category,"Answer keys");
 assert.match(require("../api/_lib/exam-updates").summary(rows[0]),/SSC CGL/);
});
