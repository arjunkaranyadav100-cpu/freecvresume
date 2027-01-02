const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const html=require('fs').readFileSync('study-notes.html','utf8');
const source=html.slice(html.indexOf('var googleKey ='),html.indexOf('var marketplaceAccountHistory'));
const id='custom-note-1234567890-abcd';
function page(step,search,enabled=true){
  let box={},url='',storage=step?JSON.stringify({step,time:Date.now(),note:id}):null;
  let context={URLSearchParams,URL,IS_PREVIEW_ADMIN_HOST:false,SUPABASE_URL:'https://project.supabase.co',
    SUPABASE_ANON_KEY:'test',window:{supabase:{createClient:(a,b,opt)=>{context.opt=opt;return {auth:{
      signInWithOAuth:async input=>{context.input=input;return {data:{url:a+'/auth/v1/authorize'}}},
      exchangeCodeForSession:async code=>({data:{session:code==='ok'}})
    }}}}},sessionStorage:{getItem:()=>storage,setItem:(_,s)=>storage=s,removeItem:()=>storage=null},
    location:{search,origin:'https://www.freecvresume.co.in',hash:'',replace:s=>url=s,assign:s=>url=s},
    history:{replaceState(){}},document:{getElementById:()=>box},fetch:async()=>({ok:true,json:async()=>({external:{google:enabled}})})};
  vm.runInNewContext(source,context);
  return {context,box,url:()=>url,stored:()=>JSON.parse(storage)};
}
test('provider availability controls both login and signup',async()=>{
  for(const enabled of [true,false]){
    const p=page(null,'',enabled);
    await p.context.checkGoogleLogin();
    assert.equal(p.box.hidden,!enabled);
    assert.equal(p.context.opt.auth,undefined);
  }
});
test('Google uses PKCE and a fixed site callback',async()=>{
  const p=page('start','?google_start=1');
  await p.context.handleGoogleLogin();
  assert.equal(p.context.opt.auth.flowType,'pkce');
  assert.equal(p.context.input.provider,'google');
  assert.equal(p.context.input.options.redirectTo,'https://www.freecvresume.co.in/');
  assert.equal(p.stored().step,'return');
  assert.equal(p.url(),'https://project.supabase.co/auth/v1/authorize');
});
test('successful code exchange restores shared note and rejects external targets',async()=>{
  const p=page('return','?code=ok');
  await p.context.handleGoogleLogin();
  assert.equal(p.url(),'/?tab=notes&shared_note_id='+id);
  assert.equal(p.context.googleDestination('//example.org',false),'/?tab=notes');
});
test('cancel and failed exchange recover to the local login screen',async()=>{
  for(const query of ['?error=access_denied','?code=expired']){
    const p=page('return',query);
    await p.context.handleGoogleLogin();
    assert.match(p.url(),/google_error=1$/);
  }
});
