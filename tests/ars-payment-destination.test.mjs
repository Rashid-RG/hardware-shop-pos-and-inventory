import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const ui=readFileSync(new URL('../src/components/CustomerEmployeeView.tsx',import.meta.url),'utf8');
const between=(start,end)=>{const i=ui.indexOf(start);const j=ui.indexOf(end,i);assert.ok(i>=0&&j>i);return ui.slice(i,j)};
const code=between('const addDestination=async()=>','\n  };')+'\n  };return addDestination;';
const filter=between('const compatibleDestinations=', '  useEffect(');
function fixture(overrides={}){
 const calls=[],accounts=[];
 const state={
  collectionShopId:'test',paymentDraft:{shopId:'test'},collectionAuthToken:'fixture',
  missingDestination:true,newAccountName:' Main Cash ',accountNameTaken:false,destinationKind:'Office Cash',
  paymentDiscard:{},accountRequest:{current:null},addingAccount:false,paymentLock:{current:false},isPaymentSubmitting:false,pendingCollection:null,
  setAddingAccount:()=>{},setCollectionAccounts:f=>accounts.push(...f([])),setNewAccountName:()=>{},
  setCreatedAccount:id=>calls.push(['confirmed',id]),setDestinationAccountId:id=>calls.push(['selected',id]),
  setDestinationError:e=>calls.push(['error',e]),
  fetch:async(url,req)=>{calls.push([url,req.headers['X-Shop-Id'],JSON.parse(req.body)]);return {status:201,json:async()=>({...JSON.parse(req.body),id:'new',active:true,balance:0})}},
  ...overrides
 };
 return {calls,accounts,add:Function(...Object.keys(state),code)(...Object.values(state))};
}
test('account creation is separate from a payment and ignores a double click',async()=>{
 for(const kind of ['Office Cash','Bank']){
  const {calls,accounts,add}=fixture({destinationKind:kind});
  await Promise.all([add(),add()]);
  assert.deepEqual(calls,[['/api/financial-accounts','test',{name:'Main Cash',kind}],['selected','new'],['confirmed','new']]);
  assert.equal(accounts.length,1);
 }
});
test('no creation during other work, with stale shop, existing name or without manager setup',async()=>{
 for(const options of [{collectionShopId:'elsewhere'},{missingDestination:false},{accountNameTaken:true},{newAccountName:' '},{pendingCollection:{}},{paymentLock:{current:true}},{isPaymentSubmitting:true},{collectionAuthToken:''}]){
  const {calls,add}=fixture(options);await add();assert.deepEqual(calls,[]);
 }
});
test('failed or ambiguous creation requires a refresh and never selects an account',async()=>{
 for(const fetch of [async()=>{throw Error()},async()=>({status:409,json:async()=>({})}),async()=>({status:201,json:async()=>({name:'Main Cash',id:'new',kind:'Bank',active:true,balance:0})})]){
  const {calls,add,accounts}=fixture({fetch});await add();assert.equal(calls.length,1);assert.equal(calls[0][0],'error');assert.match(calls[0][1],/Refresh accounts/);assert.equal(accounts.length,0);
 }
});
test('active cash and bank destinations are separated and setup never submits the payment',()=>{
 const match=Function('collectionAccounts','paymentMethod',filter+';return compatibleDestinations.map(x=>x.kind)');
 const rows=['Office Cash','Representative Cash','Bank','Settlement'].flatMap(kind=>[true,false].map(active=>({kind,active})));
 assert.deepEqual(match(rows,'Cash'),['Office Cash','Representative Cash']);
 assert.deepEqual(match(rows,'Bank Transfer'),['Bank']);
 const form=between('id="ars-customer-payment-editor"','</EditorDialogFrame>');
 assert.match(form,/type="button"[^>]+onClick=\{\(\)=>void addDestination\(\)\}/);
 assert.match(form,/if\(e.key==='Enter'\)e.preventDefault\(\)/);
 assert.match(form,/overflow-y-auto[^>]+>\s*<fieldset/);
 assert.match(form,/<\/fieldset>\s*<\/div>\s*<footer/);
});
