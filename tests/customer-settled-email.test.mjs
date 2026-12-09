import test from 'node:test';
import assert from 'node:assert/strict';
import {settledTransition,cleanSettledAging,holdSettledCollection} from '../backend/services/customerSettledEmail.mjs';
import {customerSettledAccountEmail} from '../backend/services/businessEmail.mjs';
const args={shopId:'s',customerId:'c',collectionId:'pay-1',sourceKind:'payment',previousBalance:100,collectedAmount:100,afterBalance:0};
const aging={asOf:'2026-12-10',customers:[],invoices:[]};
test('only positive balance fully cleared by a collection qualifies',()=>{
 assert.equal(settledTransition(args),true);
 for(const patch of [{previousBalance:0,collectedAmount:0},{collectedAmount:99},{afterBalance:1},{previousBalance:100.001},{collectedAmount:-100}])assert.equal(settledTransition({...args,...patch}),false);
});
test('any remaining or disputed aging record suppresses settlement',()=>{
 assert.equal(cleanSettledAging(aging,'c'),true);
 assert.equal(cleanSettledAging({...aging,customers:[{id:'c',requires_review:true}]},'c'),false);
 assert.equal(cleanSettledAging({...aging,invoices:[{customer_id:'c',bucket:'Review'}]},'c'),false);
 assert.equal(cleanSettledAging({...aging,customers:[{id:'other'}]},'c'),true);
});
test('collection evidence and current zero balance required before recording a settlement',async()=>{
 for(const mode of ['nonzero','missing','review','old']){
  const calls=[];
  const c={async query(sql,args){calls.push(sql);return {rows:sql.startsWith('SELECT credit_balance')?[{credit_balance:mode==='nonzero'?1:0}]:mode==='missing'?[]:[{day:mode==='old'?'2026-12-09':aging.asOf}]};}};
  const result=await holdSettledCollection(c,args,async()=>mode==='review'?{...aging,customers:[{id:'c'}]}:aging);
  assert.equal(result,false);assert.equal(calls.some(sql=>sql.startsWith('INSERT')),false);
 }
});
test('email states historical settlement not an ongoing promise of zero balance',()=>{
 const m=customerSettledAccountEmail({customerName:'A & B',day:aging.asOf,collectedAmount:100});
 assert.match(m.text,/Outstanding at settlement: LKR 0\.00/);assert.match(m.text,/Subsequent purchases/);assert.match(m.html,/A &amp; B/);
 assert.throws(()=>customerSettledAccountEmail({customerName:'C',day:aging.asOf,collectedAmount:0}));
});
