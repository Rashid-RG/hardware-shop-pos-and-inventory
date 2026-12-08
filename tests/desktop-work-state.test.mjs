import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectInvoiceDrafts,decideDesktopClose} from '../src/utils/desktopWorkState.mjs';
const key=(owner,shop)=>'ars:invoice-draft:v1:'+encodeURIComponent(owner)+':'+encodeURIComponent(shop);
const storage=(records)=>({getItem:k=>records.has(k)?records.get(k):null});
const draft=(cart,pending=false,requestBody=null)=>JSON.stringify({cart,pending,requestBody});
test('only explicitly authorized user and shops are inspected, without draft contents in result',()=>{
 const owner='admin@example.invalid';
 const rows=new Map([[key(owner,'a'),draft([{customer:'private',quantity:2}])],[key(owner,'b'),draft([],true,'private request')],[key('other','a'),draft([],true,'other request')]]);
 const reads=[];
 const scoped={getItem:k=>{reads.push(k);return storage(rows).getItem(k);}};
 assert.deepEqual(inspectInvoiceDrafts(scoped,owner,['a','a']),{state:'dirty',drafts:1,unconfirmed:0});
 assert.deepEqual(reads,[key(owner,'a')]);
 assert.deepEqual(inspectInvoiceDrafts(scoped,owner,['a','b']),{state:'unconfirmed',drafts:1,unconfirmed:1});
 assert.deepEqual(inspectInvoiceDrafts(scoped,owner,['c']),{state:'clean',drafts:0,unconfirmed:0});
});
test('malformed or inaccessible data never certifies a clean workspace',()=>{
 const rows=new Map([[key('u','a'),'{'],[key('u','b'),draft([],true)]]);
 assert.equal(inspectInvoiceDrafts(storage(rows),'u',['a']).state,'unavailable');
 assert.equal(inspectInvoiceDrafts(storage(rows),'u',['a','b']).state,'unconfirmed');
 assert.equal(inspectInvoiceDrafts({getItem(){throw Error('denied');}},'u',['a']).state,'unavailable');
 assert.equal(inspectInvoiceDrafts(storage(rows),'',['a']).state,'unavailable');
});
test('pending checkout request is not disposable, even without a cart',()=>{
 const rows=new Map([[key('u','a'),draft([],false,'exact replay body')]]);
 const work=inspectInvoiceDrafts(storage(rows),'u',['a']);
 assert.equal(work.state,'unconfirmed');
 for(const choice of ['save','discard','cancel',undefined])assert.equal(decideDesktopClose(work,choice),'reconcile');
});
test('save and discard request verification, not immediate shutdown',()=>{
 const dirty={state:'dirty'};
 assert.equal(decideDesktopClose(dirty),'ask');
 assert.equal(decideDesktopClose(dirty,'save'),'persist-and-verify');
 assert.equal(decideDesktopClose(dirty,'discard'),'confirm-discard-and-verify');
 assert.equal(decideDesktopClose(dirty,'cancel'),'keep-open');
 assert.equal(decideDesktopClose({state:'clean'}),'request-verified-shutdown');
 assert.equal(decideDesktopClose({state:'saving'},'discard'),'wait');
 assert.equal(decideDesktopClose({state:'unavailable'},'discard'),'keep-open');
});
test('a retained empty-cart workspace cannot be mistaken for no unfinished work',()=>{
 const rows=new Map([[key('u','a'),JSON.stringify({cart:[],pending:false,customer:{id:'customer-1'},repId:'rep-1'})]]);
 const work=inspectInvoiceDrafts(storage(rows),'u',['a']);
 assert.deepEqual(work,{state:'dirty',drafts:1,unconfirmed:0});
 assert.equal(decideDesktopClose(work),'ask');
});

import {createDesktopCloseBridge,sameEditableDraft} from '../src/utils/desktopCloseBridge.mjs';
const indexedStorage=keys=>({length:keys.length,key:i=>keys[i]});
test('native close bridge refuses offscreen work, unavailable storage and pending checkout',()=>{
 const k=key('u','a');
 const bridge=createDesktopCloseBridge(indexedStorage([k]));
 assert.equal(bridge.inspect(),'offscreen');
 assert.equal(bridge.begin('discard','1'),'rejected');
 const unregister=bridge.register({key:k,inspect:()=> 'unconfirmed',resolve:()=>{throw Error('never');}});
 assert.equal(bridge.inspect(),'unconfirmed');assert.equal(bridge.begin('save','2'),'rejected');
 unregister();assert.equal(bridge.inspect(),'offscreen');
 assert.equal(createDesktopCloseBridge({get length(){throw Error('denied');}}).inspect(),'unavailable');
});
test('native close accepts only an explicit successful editor operation for its request ID',async()=>{
 const bridge=createDesktopCloseBridge(indexedStorage([]));let release;
 bridge.register({key:key('u','a'),inspect:()=> 'dirty',resolve:()=>new Promise(r=>{release=r;})});
 assert.equal(bridge.begin('cancel','a'),'rejected');
 assert.equal(bridge.begin('save','a'),'accepted');
 assert.equal(bridge.begin('discard','b'),'rejected');
 assert.equal(bridge.poll('b'),'failed');assert.equal(bridge.poll('a'),'busy');
 await Promise.resolve();release(true);await new Promise(r=>setImmediate(r));
 assert.equal(bridge.poll('a'),'verified');
 bridge.register({key:key('u','a'),inspect:()=> 'dirty',resolve:()=>false});
 assert.equal(bridge.begin('discard','b'),'accepted');await new Promise(r=>setImmediate(r));assert.equal(bridge.poll('b'),'failed');
});

test('saved workspace equality tolerates JSONB key reordering but not edits',()=>{
 assert.equal(sameEditableDraft({lines:[{quantity:1,id:'p'}],method:'Cash',optional:undefined},{method:'Cash',lines:[{id:'p',quantity:1}]}),true);
 assert.equal(sameEditableDraft({lines:[{quantity:2,id:'p'}]},{lines:[{id:'p',quantity:1}]}),false);
});
