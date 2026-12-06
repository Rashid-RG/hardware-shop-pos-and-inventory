import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewBootstrapTransition as review} from '../scripts/recovery-bootstrap-transition.mjs';
test('interrupted replacement always preserves a verified rollback source',()=>{
 const base={journal:'switching',active:'missing',retained:'legacy',candidate:'replacement'};
 assert.equal(review(base).action,'restore-legacy');
 assert.equal(review({...base,candidate:'missing'}).action,'restore-legacy');
 assert.equal(review({...base,retained:'missing'}).action,'manual-review');
 assert.equal(review({...base,retained:'invalid'}).action,'manual-review');
 assert.equal(review({...base,active:'replacement',candidate:'missing'}).action,'verify-before-commit');
});
test('only a committed verified replacement with retained legacy is complete',()=>{
 for(const journal of ['prepared','switching','committed'])for(const active of ['legacy','replacement','missing','invalid'])for(const retained of ['legacy','missing','invalid'])for(const candidate of ['replacement','missing','invalid']){
  const result=review({journal,active,retained,candidate});
  assert.equal(result.activationAllowed,false);
  assert.equal(result.migrationComplete,journal==='committed'&&active==='replacement'&&retained==='legacy'&&candidate==='missing');
  if([active,retained,candidate].includes('invalid'))assert.equal(result.action,'manual-review');
 }
 assert.equal(review().action,'manual-review');
});
