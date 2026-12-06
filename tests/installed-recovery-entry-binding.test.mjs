import test from 'node:test';import assert from 'node:assert/strict';
import {requireRecoverableBinding,assertRecoveryPair,assertSameRecoveryReview} from '../scripts/installed-recovery-entry-binding.mjs';
import {parseActivationCommand,executeActivationCommand} from '../scripts/installed-activation-command.mjs';
const id='a'.repeat(32),binding={id,journalRevision:'b'.repeat(64),holdDigest:'c'.repeat(64),previous:{project:'/original',version:'1.0.0',digest:'d'.repeat(64),serverDigest:'e'.repeat(64)},candidate:{project:'/candidate',version:'2.0.0',digest:'f'.repeat(64),serverDigest:'1'.repeat(64)},database:{database:'hardware_pos_ars',databaseOid:'12345',systemIdentifier:'1234567890123456789'}};
const report={schema:1,kind:'installed-recovery-review',id,state:'protected-rollback-review',phase:'candidate-selected',activationAllowed:false,recoveryAuthorized:false,binding};
test('recovery uses retained original version and database instead of selected candidate',()=>{
 assert.equal(requireRecoverableBinding(report,id),binding);
 assert.equal(assertRecoveryPair(binding,{previous:binding.previous,candidate:binding.candidate},binding.database),true);
 assert.throws(()=>assertRecoveryPair(binding,{previous:binding.candidate,candidate:binding.candidate},binding.database),/identity changed/);
});
test('preparation and uncertain commit cannot be resumed through this path',()=>{
 for(const state of ['manual-review','preparation-interrupted','published-restart-review'])assert.throws(()=>requireRecoverableBinding({...report,state},id),/manual review/);
 assert.throws(()=>requireRecoverableBinding(report,'9'.repeat(32)),/manual review/);
 assert.throws(()=>assertSameRecoveryReview(report,{...report,binding:{...binding,journalRevision:'8'.repeat(64)}}),/changed after review/);
});
test('exact recovery approval and release acceptance lock are mandatory',async()=>{
 const args=['--recover',id,'--confirmation','RECOVER VERIFIED UPDATE'];
 assert.equal(parseActivationCommand(args).recoveryId,id);
 assert.throws(()=>parseActivationCommand(['--recover','../archive','--confirmation','RECOVER VERIFIED UPDATE']));
 await assert.rejects(executeActivationCommand(args,{emit:()=>{},run:async()=>assert.fail('activation lock bypassed')}),/acceptance/);
});
