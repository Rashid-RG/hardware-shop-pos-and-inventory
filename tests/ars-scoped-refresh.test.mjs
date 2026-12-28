import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
// Git may check out CRLF on Windows. Keep the same source assertions on both platforms.
const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const start=app.indexOf('  const handleRefreshDb = async () => {');
const end=app.indexOf('  // Product CRUD',start);
assert.ok(start>=0&&end>start);
const handler=app.slice(start,end)
  .replace('(signal?: AbortSignal)','(signal)')
  .replace('(shop: {id:string})','(shop)')
  .replace('(shop: { id: string; name: string })','(shop)');
const setterNames=['Products','Suppliers','Customers','Employees','Transactions','PurchaseOrders','StockLogs','ActivityLogs','TaxConfig','ManualExpenses','SupplierPayments','Quotations','CashShifts','CustomerCreditPayments','HydratedScope','RefreshStatus','SelectedShopId'];
function harness({selected='shop-a',allowed=['shop-a','shop-b'],fixed='',scope='scope-a'}={}){
  const liveHydration={current:{scope,sequence:0,token:'token-a'}};
  const writes=[];const requests=[];
  const env={liveHydration,hydrationScope:scope,selectedShopId:selected,authUser:{allowedShopIds:allowed,fixedShopId:fixed},apiRequest:()=>new Promise(resolve=>requests.push(resolve)),arsDisplayName:v=>v,sessionStorage:{setItem(){}},notify:{warning(){}},console:{error(){}}};
  for(const name of setterNames)env['set'+name]=value=>writes.push([name,value]);
  const refresh=new Function('env','const {'+Object.keys(env).join(',')+'}=env;\n'+handler+'\nreturn handleRefreshDb;')(env);
  return {refresh,liveHydration,writes,requests};
}
function response(shop='shop-a',product='new',status=200){
  return {ok:status===200,status,json:async()=>({settings:{storeName:'ARS',shopProfiles:[{id:'shop-a',name:'A'},{id:'shop-b',name:'B'}]},_meta:{activeShopId:shop},products:[product]})};
}
const by=(h,name)=>h.writes.filter(([key])=>key===name).map(([,v])=>v);
test('same-scope refresh retains the hydrated workspace while pending and after success',async()=>{
  const h=harness();const p=h.refresh();
  assert.deepEqual(by(h,'HydratedScope'),[]);
  assert.equal(by(h,'RefreshStatus')[0].pending,true);
  h.requests[0](response());await p;
  assert.deepEqual(by(h,'HydratedScope'),['scope-a']);
  assert.deepEqual(by(h,'Products'),[['new']]);
  assert.equal(by(h,'RefreshStatus').at(-1).pending,false);
});
test('newer refresh wins when older response arrives later',async()=>{
  const h=harness();const p=h.refresh();const q=h.refresh();
  h.requests[1](response('shop-a','newest'));await q;
  h.requests[0](response('shop-a','older'));await p;
  assert.deepEqual(by(h,'Products'),[['newest']]);
});
test('late response after a scope transition cannot hydrate or clear the new workspace',async()=>{
  const h=harness();const p=h.refresh();
  h.liveHydration.current={scope:'scope-b',sequence:2,token:'token-b'};
  h.requests[0](response());await p;
  assert.deepEqual(by(h,'Products'),[]);
  assert.deepEqual(by(h,'HydratedScope'),[]);
  await h.refresh();assert.equal(h.requests.length,1);
});
test('late JSON body is ignored even if the HTTP response was current',async()=>{
  const h=harness();let finish;const json=new Promise(r=>finish=r);const p=h.refresh();
  h.requests[0]({ok:true,status:200,json:()=>json});await Promise.resolve();
  h.liveHydration.current={scope:'scope-b',sequence:2,token:'token-b'};
  finish(await response().json());await p;
  assert.deepEqual(by(h,'Products'),[]);
});
test('transient refresh failure keeps last verified workspace; authorization failure gates it',async()=>{
  const h=harness();const p=h.refresh();h.requests[0](response('shop-a','',503));await p;
  assert.deepEqual(by(h,'HydratedScope'),[]);
  assert.ok(by(h,'RefreshStatus').at(-1).error);
  const q=h.refresh();h.requests[1](response('shop-a','',403));await q;
  assert.deepEqual(by(h,'HydratedScope'),['']);
});
test('authorized fallback shop is selected but its records are not applied under old scope',async()=>{
  const h=harness();const p=h.refresh();h.requests[0](response('shop-b'));await p;
  assert.deepEqual(by(h,'Products'),[]);
  assert.deepEqual(by(h,'HydratedScope'),['']);
  assert.deepEqual(by(h,'SelectedShopId'),['shop-b']);
});
test('unapproved or fixed-scope mismatch is gated without applying records or changing shop',async()=>{
  for(const h of [harness({allowed:['shop-a']}),harness({fixed:'shop-a'})]){
    const p=h.refresh();h.requests[0](response('shop-b'));await p;
    assert.deepEqual(by(h,'Products'),[]);
    assert.deepEqual(by(h,'SelectedShopId'),[]);
    assert.deepEqual(by(h,'HydratedScope'),['']);
  }
});
test('workspace rendering uses verified scope, not in-flight state; stale session 401 is ignored',()=>{
  assert.ok(app.includes('const workspaceReady = !!hydrationScope && hydratedScope === hydrationScope;'));
  assert.ok(app.includes('{!workspaceReady ? ('));
  assert.ok(!app.includes('setIsLoading('));
  assert.ok(app.includes('if (liveHydration.current.token === sessionToken) handleLogout();'));
  assert.ok(app.includes('setHydratedScope(\'\');\n      setSelectedShopId(shopId);'));
});

test('shop switch invalidates previous verified scope and sequence before selecting the next shop',()=>{
  const start=app.indexOf('  const handleShopSwitch = (shopId: string) => {');
  const end=app.indexOf('  const openLoginResetModal',start);
  assert.ok(start>=0&&end>start);
  const source=app.slice(start,end).replace('(shopId: string)','(shopId)');
  const run=(shopId,authUser,allowNavigation)=>{
    const liveHydration={current:{scope:'scope-a',sequence:3,token:'token-a'}};
    const writes=[];
    const env={liveHydration,authUser,selectedShopId:'shop-a',
      requestNavigation:fn=>{writes.push('navigation');if(allowNavigation)fn();},
      setHydratedScope:v=>writes.push(['scope',v,{...liveHydration.current}]),
      setSelectedShopId:v=>writes.push(['shop',v,{...liveHydration.current}]),
      sessionStorage:{setItem:(k,v)=>writes.push(['preference',k,v])},
      SHOP_SESSION_KEY:'shop'};
    const switchShop=new Function('env','const {'+Object.keys(env).join(',')+'}=env;\n'+source+'\nreturn handleShopSwitch;')(env);
    switchShop(shopId);
    return {writes,live:liveHydration.current};
  };
  const original={scope:'scope-a',sequence:3,token:'token-a'};
  const invalidated={scope:'',sequence:4,token:'token-a'};
  assert.deepEqual(run('shop-b',{allowedShopIds:['shop-a','shop-b']},true),{
    writes:['navigation',['scope','',invalidated],['shop','shop-b',invalidated],['preference','shop','shop-b']],
    live:invalidated});
  assert.deepEqual(run('shop-b',{allowedShopIds:['shop-a','shop-b']},false),{writes:['navigation'],live:original});
  for(const [shop,auth] of [['shop-a',{}],['shop-b',{allowedShopIds:['shop-a']}],['shop-b',{scopedShopId:'shop-a'}]]){
    assert.deepEqual(run(shop,auth,true),{writes:[],live:original});
  }
});
