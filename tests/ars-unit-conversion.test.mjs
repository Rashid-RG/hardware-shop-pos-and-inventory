import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSharedStock, baseQuantity, availableSellingUnits, deductSharedStock, restoreSharedStock, planSharedUnitAddition, openingSharedQuantity, sellingTierRate, legacyTierIssues, sharedUnitSelectionLimit, initialSellingUnitQuantities } from '../src/utils/unitConversion.ts';
const config={baseUnit:'Piece',units:[{id:'piece',label:'Piece',baseUnits:1,sellingPrice:500},{id:'box',label:'Box',baseUnits:12,sellingPrice:5400}]};
test('mixed packaging uses a single stock balance',()=>{
  validateSharedStock(config);
  assert.equal(deductSharedStock(120,[{quantity:2,baseUnits:12},{quantity:4,baseUnits:1}]),92);
  assert.equal(availableSellingUnits(92,12),7);
  assert.equal(restoreSharedStock(92,2,12),116);
  assert.equal(restoreSharedStock(116,4,1),120);
});
test('mixed lines cannot oversell independently',()=>{
  assert.throws(()=>deductSharedStock(12,[{quantity:1,baseUnits:12},{quantity:1,baseUnits:1}]),/Insufficient/);
});
test('reject invalid conversions and unsafe quantities',()=>{
  for(const factor of [0,-1,1.5,Infinity]) assert.throws(()=>baseQuantity(1,factor));
  assert.throws(()=>baseQuantity(Number.MAX_SAFE_INTEGER,2));
  assert.throws(()=>validateSharedStock({...config,units:[config.units[1]]}));
  assert.throws(()=>validateSharedStock({...config,units:[config.units[0],config.units[0]]}));
});

test('one atomic selection plans box and pieces with individual prices and existing draft demand',()=>{
 const result=planSharedUnitAddition(config,106,[],[{unitId:'box',quantity:'1',rate:'2800'},{unitId:'piece',quantity:'2',rate:'250'}],true);
 assert.equal(result.required,14);assert.equal(result.remaining,92);assert.equal(result.total,3300);assert.equal(result.lines.length,2);
 assert.throws(()=>planSharedUnitAddition(config,106,[{unitId:'box',quantity:8}],[{unitId:'piece',quantity:'11',rate:''}],false),/Insufficient/);
 assert.equal(planSharedUnitAddition(config,106,[{unitId:'box',quantity:8}],[{unitId:'piece',quantity:'10',rate:''}],false).remaining,0);
});
test('multi-unit selection rejects invalid quantities, duplicate units and unauthorized custom prices',()=>{
 const plan=(selected,allowed=false)=>planSharedUnitAddition(config,106,[],selected,allowed);
 assert.throws(()=>plan([{unitId:'piece',quantity:'1.5',rate:''}]),/whole/);
 assert.throws(()=>plan([{unitId:'piece',quantity:'1',rate:'300'}]),/authorized/);
 assert.throws(()=>plan([{unitId:'piece',quantity:'1',rate:''},{unitId:'piece',quantity:'1',rate:''}]),/Duplicate/);
 assert.equal(plan([{unitId:'piece',quantity:'2',rate:'300'}],true).total,600);
});

test('opening box and piece quantities use one bounded base-unit balance',()=>{
 assert.equal(openingSharedQuantity(40,20,100),4020);
 assert.equal(openingSharedQuantity(0,0,12),0);
 for(const args of [[-1,0,12],[0,1.5,12],[1,0,1],[2147483647,0,2]])assert.throws(()=>openingSharedQuantity(...args));
});

test('configured tiers are explicit, validated and preserve legacy unit prices',()=>{
 const priced={...config,units:config.units.map(u=>u.id==='box'?{...u,wholesalePrice:5000,dealerPrice:4800}:u)};
 assert.equal(sellingTierRate(priced.units[1],'wholesale'),5000);
 assert.throws(()=>sellingTierRate(priced.units[0],'dealer'),/not configured/);
 assert.deepEqual(legacyTierIssues(priced,'box',5000,4800),[]);
 assert.equal(legacyTierIssues(priced,'piece',5000,4800).length,2);
 assert.throws(()=>planSharedUnitAddition(priced,120,[],[{unitId:'box',quantity:'1',rate:'',tier:'wholesale'}],false),/authorized/);
 const plan=planSharedUnitAddition(priced,120,[],[{unitId:'box',quantity:'1',rate:'',tier:'wholesale'}],true);
 assert.equal(plan.total,5000);assert.equal(plan.remaining,108);
 assert.throws(()=>planSharedUnitAddition(priced,120,[],[{unitId:'box',quantity:'1',rate:'4900',tier:'dealer'}],true),/not both/);
});

test('combined picker starts without an accidental default piece and computes cross-unit limits',()=>{
 assert.deepEqual(initialSellingUnitQuantities(config,'piece'),{});
 assert.deepEqual(initialSellingUnitQuantities({...config,units:[config.units[0]]},'piece'),{piece:'1'});
 const existing=[{unitId:'box',quantity:1},{unitId:'piece',quantity:2}];
 const max=(selected,unitId)=>sharedUnitSelectionLimit(config,40,existing,selected,unitId);
 assert.equal(max({box:'2'},'piece'),2);
 assert.equal(max({piece:'3'},'box'),1);
 assert.equal(max({piece:'26'},'box'),0);
 assert.equal(max({piece:'-1'},'box'),0);
 assert.equal(max({piece:'1.5'},'box'),0);
 assert.equal(max({piece:'2',box:'99'},'box'),2);
 const boxOnly=planSharedUnitAddition(config,40,existing,[{unitId:'box',quantity:'1',rate:''},{unitId:'piece',quantity:'',rate:''}],false);
 assert.deepEqual(boxOnly.lines.map(x=>[x.unit.id,x.quantity]),[['box',1]]);
 assert.equal(boxOnly.remaining,14);
});
