const test=require("node:test"),assert=require("node:assert/strict");
const {identify}=require("../api/_lib/exam-archive");
const {detail,directory,xml,valid,handler}=require("../api/_lib/exam-pages");
const x=identify({title:'NTA 2027 Result </script><img src=x>',source:'NTA',category:'Results',url:'https://nta.ac.in/example.pdf'});
test("source URL determines the notice identity",()=>{
 assert.equal(x.id,identify({...x,title:"new"}).id);
 assert.ok(valid(x));assert.ok(!valid({...x,url:"https://example.org/"}));
});
test("directory sitemap and canonical match, and source titles are inert",()=>{
 for(const s of [directory([x]),xml([x]),detail(x,[])]){
  assert.ok(s.includes('/exam-updates/'+x.slug));assert.ok(!s.includes('<img'));
 }
 assert.match(detail(x,[]),/परिणाम/);
});
test("bad notice identifiers are rejected",async()=>{
 let code;
 await handler({query:{examPage:"detail",slug:"../"}},{status(n){code=n},setHeader(){},end(){}});
 assert.equal(code,404);
});
