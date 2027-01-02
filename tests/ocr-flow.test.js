const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const html=fs.readFileSync(require('node:path').join(__dirname,'../study-notes.html'),'utf8');
function harness(){
 const elements={};
 const el=id=>elements[id]||(elements[id]={value:'',checked:false,classList:{add(){},remove(){}}});
 const ctx={document:{getElementById:el},window:{},confirm:()=>true,alert(){},setTimeout,clearTimeout,console,rawUploadedNoteText:'',fullSanitizedNoteContent:''};
 vm.createContext(ctx);
 vm.runInContext(html.slice(html.indexOf('function isGarbledLegacyFontText('),html.indexOf('function sanitizeNoteText(')),ctx);
 vm.runInContext(html.slice(html.indexOf('function hasHindiTitle('),html.indexOf('async function processUploadedNoteFile(')),ctx);
 return {ctx,el};
}
test('OCR defaults to both languages, independent of note metadata',()=>{
 const {ctx}=harness();
 assert.deepEqual(Array.from(ctx.chooseOcrLanguage('auto')),['hin','eng']);
 assert.equal(ctx.chooseOcrLanguage('english'),'eng');
 assert.equal(ctx.hasHindiTitle('Sample Hindi Medium Essay'),true);
 assert.equal(ctx.hasHindiTitle('हिन्दी निबंध'),true);
 assert.equal(ctx.hasHindiTitle('Physics'),false);
});
test('OCR quality gate requires meaningful characters and Hindi when expected',()=>{
 const {ctx}=harness();
 assert.equal(ctx.ocrTextLooksUsable('%%%%&&  ====## $$',false),false);
 assert.equal(ctx.ocrTextLooksUsable('English title and sample sentence',true),false);
 assert.equal(ctx.ocrTextLooksUsable('यह एक अभ्यास का नमूना है और यह हिंदी में है।',true),true);
});
test('render scale improves ordinary scans but bounds large mobile images',()=>{
 const {ctx}=harness();
 assert.ok(ctx.ocrRenderScale(595,842)>2);
 const scale=ctx.ocrRenderScale(2000,2000);
 assert.ok(2000*2000*scale*scale<=4500001);
});
test('OCR draft does not overwrite descriptions without explicit approval',()=>{
 const {ctx,el}=harness();
 el('upNoteDesc').value='Original description';
 el('ocrDraft').value='Corrected text';
 ctx.confirm=()=>false;
 ctx.applyReviewedOcrText();
 assert.equal(el('upNoteDesc').value,'Original description');
 ctx.confirm=()=>true;
 ctx.applyReviewedOcrText();
 assert.equal(el('upNoteDesc').value,'Corrected text');
 assert.equal(ctx.rawUploadedNoteText,'Corrected text');
});
test('OCR page scan keeps uncertain lines in draft, rejects symbol noise and terminates worker',async()=>{
 const {ctx}=harness();let reads=[],terminated=false,called=0;
 ctx.window.Tesseract=true;
 ctx.Tesseract={createWorker:async()=>({setParameters:async()=>{},recognize:async()=>({data:called++===0?{text:'यह एक अभ्यास का नमूना है और यह हिंदी में है।',confidence:42}:{text:'&&%%%===',confidence:99}}),terminate:async()=>{terminated=true;}})};
 ctx.document.createElement=()=>({getContext:()=>({fillRect(){}})});
 const pdf={numPages:4,getPage:async n=>{reads.push(n);return {getViewport:({scale})=>({width:595*scale,height:842*scale}),render:()=>({promise:Promise.resolve()}),cleanup(){}}}};
 const result=await ctx.extractTextViaTesseractOCR(pdf,3,null,3,['hin','eng'],false,true);
 assert.deepEqual(reads,[3,4]);assert.equal(result.lowConfidence,1);assert.equal(result.pages.length,1);assert.equal(result.failed[0],4);assert.equal(terminated,true);
});
test('scan flow never appends OCR output to the public description',()=>{
 const scan=html.slice(html.indexOf('async function runDeepOcrOnUploadedPdf('),html.indexOf('async function processUploadedNoteFile('));
 assert.match(scan,/draft.value=result.text/);
 assert.doesNotMatch(scan,/upNoteDesc|rawUploadedNoteText|reRunSanitizerPreview/);
 assert.match(html,/id="ocrDraft"/);
});
