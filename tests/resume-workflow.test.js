const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const read=p=>fs.readFileSync(require('node:path').join(__dirname,'..',p),'utf8');
const html=read('index.html'),js=read('assets/resume.js');
test('resume landing pages have working paths and tool links',()=>{
 const routes=JSON.parse(read('vercel.json')).rewrites.filter(r=>r.destination.endsWith('.html')&&r.source!=='/study-notes');
 const guides=routes.filter(r=>r.source.includes('resume')||r.source==='/biodata-maker');
 assert.equal(guides.length,8);
 for(const r of guides){
  const h=read(r.destination.slice(1));
  assert.ok(h.includes('rel="canonical" href="https://www.freecvresume.co.in'+r.source+'"'));
  assert.ok(h.includes('href="/?'));
  assert.ok(html.includes('href="'+r.source+'"'));
  assert.ok(read('sitemap.xml').includes(r.source+'</loc>'));
 }
});
test('resume exports retain searchable text and draft storage is tab-scoped',()=>{
 new (require('node:vm').Script)(js);
 assert.doesNotMatch(js+html,/html2pdf\(\)|html2canvas:/);
 assert.match(js,/pdf\.text\(line/);
 assert.match(js,/Packer\.toBlob/);
 assert.match(js,/sessionStorage\.removeItem/);
 assert.equal((read('resume-templates.html').match(/href="\/\?template=/g)||[]).length,12);
 assert.equal((html.match(/class="step"/g)||[]).length,4);
 for(const [,id] of js.matchAll(/\$\('([\w-]+)'\)/g))assert.ok(html.includes('id="'+id+'"')||id==='educationBlock',id);
});
