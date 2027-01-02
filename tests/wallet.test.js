const assert=require('node:assert/strict');
const test=require('node:test');
const vm=require('node:vm');
const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../study-notes.html'),'utf8');
function setup(){
 const elements={}, calls=[], account={id:'seller'};
 const c=vm.createContext({
   document:{getElementById:id=>elements[id]??={}},
   getActiveCreatorAccount:()=>account,saveActiveCreatorAccount(){},updateCreatorAuthUI(){},
   confirm:()=>true,
   sbClient:{rpc:async(name,args)=>{
     calls.push(args);
     assert.equal(name,'fcv_payout');
     const open=args.p_action==='request';
     return {data:{upi:args.p_upi||null,reviewable_paise:open?0:1420,open,
       latest_id:open?3:null,latest_status:'pending',latest_amount:14.2}};
   }}
 });
 vm.runInContext(html.slice(html.indexOf('var withdrawalState='),html.indexOf('// SEARCH, CATEGORY',html.indexOf('var withdrawalState='))),c);
 return {c,e:elements,calls,account};
}
test('Only saved UPI and server amount are submitted once',async()=>{
 const {c,e,calls}=setup();
 await c.walletAction('status');
 assert.equal(e.walletRequest.disabled,true);
 e.withdrawUpiInput.value='Test@bank';
 await c.saveCreatorPayoutUpi();
 assert.equal(e.walletRequest.disabled,false);
 e.withdrawUpiInput.value='changed@bank';
 c.syncWithdrawalButton();
 assert.equal(e.walletRequest.disabled,true);
 await c.requestWalletWithdrawal();
 assert.equal(calls.length,2);
 e.withdrawUpiInput.value='test@bank';
 await Promise.all([c.requestWalletWithdrawal(),c.requestWalletWithdrawal()]);
 assert.equal(calls.length,3);
 assert.equal(calls[2].p_expected,1420);
 assert.equal(e.walletRequest.disabled,true);
 assert.equal(e.saveUpiButton.disabled,true);
 assert.match(e.walletLatest.textContent,/Pending/);
});
test('Cancellation and account change prevent submission',async()=>{
 const {c,e,calls,account}=setup();
 await c.walletAction('status');
 e.withdrawUpiInput.value='test@bank';
 await c.saveCreatorPayoutUpi();
 c.confirm=()=>false;
 await c.requestWalletWithdrawal();
 c.confirm=()=>true;
 account.id='other';
 await c.requestWalletWithdrawal();
 assert.equal(calls.length,2);
 assert.doesNotMatch(html,/from\("creator_wallets"\)|from\("payout_requests"\)\.update/);
});
