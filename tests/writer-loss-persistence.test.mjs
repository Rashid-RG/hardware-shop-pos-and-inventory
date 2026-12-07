import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {tsImport} from 'tsx/esm/api';
const {assertNoWriterLoss,recordWriterLoss}=await tsImport('../backend/maintenanceStartupGuard.ts',import.meta.url);
test('writer incident evidence persists and is never overwritten',()=>{
 const dir=mkdtempSync(join(tmpdir(),'ars-writer-loss-'));
 try{
  assert.doesNotThrow(()=>assertNoWriterLoss(dir));
  recordWriterLoss(dir);
  const file=join(dir,'.ars-writer-loss.json');
  const original=readFileSync(file,'utf8');
  assert.equal(JSON.parse(original).reconciliationRequired,true);
  recordWriterLoss(dir);
  assert.equal(readFileSync(file,'utf8'),original);
  assert.throws(()=>assertNoWriterLoss(dir),/Startup blocked/);
  writeFileSync(file,'{');
  assert.throws(()=>assertNoWriterLoss(dir),/Startup blocked/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
