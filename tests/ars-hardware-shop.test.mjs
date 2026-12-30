import test from 'node:test';
import assert from 'node:assert/strict';
import {measuredLabel,measuredUnits,parseRules,lineDiscount,underMinimum,paperEntry} from '../src/utils/hardwareSales.ts';
import {countedBalance,nextStates} from '../src/utils/shopRegister.ts';
import {invoiceLinePricing} from '../src/utils/invoiceTotals.ts';

test('hardware measures preserve exact inventory on cuts, weights and liquids',()=>{
 for(const [measure,quantity,stock] of [['kg','1.025',1025],['m','2.55',255],['ft','0.29',29],['L','0.001',1]]){
  assert.equal(measuredUnits(quantity,measure),stock);
  assert.equal(measuredLabel(measure,stock),quantity+' '+measure);
 }
 for(const invalid of ['','-1','1.015','Infinity','1e3','0','21474836.48','5.2.2'])assert.throws(()=>measuredUnits(invalid,'m'));
 assert.equal(invoiceLinePricing(2.35,measuredUnits('1.25','m')).lineTotal,293.75);
});
test('discount thresholds apply once and use the greater configured or manually granted rate',()=>{
 const rule=parseRules({bulkFrom:10,bulkPercent:12.5,minimum:5.25});
 assert.equal(lineDiscount(rule,9,0),0);
 assert.equal(lineDiscount(rule,10,5),12.5);
 assert.equal(lineDiscount(rule,11,20),20);
 assert.equal(invoiceLinePricing(100,10,lineDiscount(rule,10,5),5).lineTotal,870);
 for(const invalid of [{bulkFrom:1},{measure:'unknown'},{minimum:-1},{minimum:1.005},{bulkFrom:1.5,bulkPercent:3},{bulkFrom:2,bulkPercent:100},{extra:true}])assert.throws(()=>parseRules(invalid));
});
test('minimum is checked after line discounts and proportional pre-tax invoice discount down to one cent',()=>{
 const rules={minimum:4.50};
 assert.equal(underMinimum(rules,2,10,30,3),false);
 assert.equal(underMinimum(rules,2,10,30,3.01),true);
 assert.equal(underMinimum(rules,2,8.99,30,0),true);
 assert.equal(underMinimum(rules,1,0,0,0),true);
 assert.equal(underMinimum(undefined,2,0,0,0),false);
});
test('paper bill requires both a reference and a valid date through today',()=>{
 assert.equal(paperEntry('','','2026-12-30'),undefined);
 for(const day of ['','2026-02-29','2027-01-01','1/2/2025'])assert.throws(()=>paperEntry('original',day,'2026-12-30'));
 assert.throws(()=>paperEntry(' ','2026-12-01','2026-12-30'));
 assert.deepEqual(paperEntry(' A 01 ','2024-02-29','2026-12-30'),{paperReference:'A 01',paperDate:'2024-02-29'});
});
test('physical counts handle zero and excess, reject outdated or negative damage transactions',()=>{
 assert.equal(countedBalance(4,4,0,'Stock count'),0);
 assert.equal(countedBalance(4,4,8,'Stock count'),8);
 assert.equal(countedBalance(5,5,1,'Damage'),4);
 for(const args of [[3,4,4,'Stock count'],[4,4,5,'Damage'],[4,4,0,'Damage'],[4,4,-1,'Damage'],[4,4,1.5,'Stock count'],[4,4,1,'Warranty']])assert.throws(()=>countedBalance(...args));
});
test('delivery and warranty progress must follow a valid sequence',()=>{
 assert.deepEqual(nextStates('Delivery','Scheduled'),['Dispatched','Cancelled']);
 assert.ok(nextStates('Delivery','Partial').includes('Delivered'));
 assert.deepEqual(nextStates('Delivery','Delivered'),[]);
 assert.deepEqual(nextStates('Warranty','Registered'),['Claim open']);
 assert.ok(nextStates('Warranty','Claim open').includes('Repair'));
 assert.deepEqual(nextStates('Warranty','Replaced'),[]);
 assert.deepEqual(nextStates('Stock count','Recorded'),[]);
});
