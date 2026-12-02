import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
test('advanced recovery production entry bundles both inspectors',async()=>{
 const result=await build({entryPoints:[fileURLToPath(new URL('../backend/recoveryAdvancedControls.ts',import.meta.url))],bundle:true,platform:'node',format:'esm',write:false});
 const m=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
 for(const fn of [m.inspectRecoveryPayrollControls,m.inspectRecoveryInventory]){
  assert.equal(typeof fn,'function');
  const r=await fn({},{});
  assert.equal(r.startupAllowed,false);assert.equal(r.recoveryAllowed,false);
 }
});

test('bundled recovery reconstruction uses the shared POS mapper without retaining business records',async()=>{
 const result=await build({entryPoints:[fileURLToPath(new URL('../backend/recoveryAdvancedControls.ts',import.meta.url))],bundle:true,platform:'node',format:'esm',write:false});
 const m=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
 const make=(override={})=>{
  let i=0;
  return {async query(){
   const index=i++;
   const rows=index===0?[{id:'owner',email:'owner@example.test',name:'Owner',role:'Super Admin',password_hash:'private-password-hash',created_at:new Date('2026-01-01'),updated_at:new Date('2026-01-01')}]:override[index]??[];
   return {rows,rowCount:rows.length};
  }};
 };
 const observed=await m.rehearseReconstructedState(make(),async()=>{});
 assert.equal(observed.stateReconstructed,true);
 assert.equal(observed.observationDigest.length,64);
 assert.equal(observed.queryCount,18);
 assert.equal(observed.applicationHydrated,false);
 assert.equal(observed.startupAllowed,false);
 assert.doesNotMatch(JSON.stringify(observed),/private-password-hash|owner@example/);
 await assert.rejects(m.rehearseReconstructedState(make({6:[{id:'orphan',transaction_id:'missing'}]}),async()=>{}),/Orphaned/);
 await assert.rejects(m.rehearseReconstructedState(make({1:[{id:'product',cost_price:'invalid'}]}),async()=>{}),/Invalid numeric/);
});
