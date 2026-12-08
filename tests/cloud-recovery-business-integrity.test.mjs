import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectCloudRecoveryBusinessIntegrity,validRecoveryIntegrity} from '../scripts/cloud-recovery-business-integrity.mjs';
const schema={drafts:true,products:true,sales:true,purchases:true,ledger:true};
const stock={negativeStock:'0',invalidSaleSnapshots:'0',invalidPurchaseSnapshots:'0',mixedStockModes:'0'};
const ledger={journals:'10',unbalancedJournals:'0',orphanLines:'0'};
test('restored stock and ledger checks use fixed SELECTs and real validator',async()=>{
 const calls=[];const result=await inspectCloudRecoveryBusinessIntegrity(async sql=>{
  calls.push(sql);return calls.length===1?[schema]:calls.length===2?[stock]:calls.length===3?[{configuration:{baseUnit:'Piece'}}]:[ledger];
 },c=>assert.equal(c.baseUnit,'Piece'));
 assert.equal(result.packaging.status,'structural-check-passed');
 assert.equal(result.accounting.status,'structural-check-passed');
 assert.equal(result.packaging.checkedConfigurations,1);
 assert.equal(validRecoveryIntegrity(result),true);
 assert.ok(calls.every(x=>x.startsWith('SELECT ')));
});
test('invalid configuration, negative stock and unbalanced journals remain visible',async()=>{
 const rows=[[schema],[{...stock,negativeStock:'1'}],[{configuration:null}],[{...ledger,unbalancedJournals:'2'}]];
 const r=await inspectCloudRecoveryBusinessIntegrity(async()=>rows.shift(),()=>{throw Error('invalid');});
 assert.equal(r.packaging.status,'invalid');assert.equal(r.packaging.invalidConfigurations,1);
 assert.equal(r.accounting.status,'invalid');assert.equal(validRecoveryIntegrity(r),true);
 assert.equal(validRecoveryIntegrity({...r,accounting:{...r.accounting,status:'structural-check-passed'}}),false);
});
test('older schemas are not represented as verified',async()=>{
 const r=await inspectCloudRecoveryBusinessIntegrity(async()=>[{drafts:false,products:false,sales:false,purchases:false,ledger:false}],()=>{throw Error('unexpected');});
 assert.deepEqual(r,{packaging:{status:'schema-incomplete'},accounting:{status:'schema-incomplete'}});
 assert.equal(validRecoveryIntegrity(r),true);
});
