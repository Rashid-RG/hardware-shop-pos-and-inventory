// Recovery trusts the retained original release pair, never the currently
// selected pointer or an operator-supplied path. This grants no activation.
import {assertSameMigrationTransactionBinding} from './windows-coordinator-migration-transaction-binding.mjs';
const fields=['project','version','digest','serverDigest'];
const databaseFields=['database','databaseOid','systemIdentifier'];
const match=(a,b,keys)=>!!a&&!!b&&keys.every(k=>a[k]===b[k]);
const idOk=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function requireRecoverableBinding(review,id,{migrationBinding}={}){
 const b=review?.binding;
 if(!idOk(id)||review?.schema!==1||review.kind!=='installed-recovery-review'||review.id!==id||review.activationAllowed!==false||review.recoveryAuthorized!==false||!['protected-rollback-review','restart-closure-review','preparation-retry-review'].includes(review.state)||b?.id!==id||(review.state==='preparation-retry-review'?(review.phase!=='empty'||b.journalRevision!==null):!hex(b.journalRevision))||!hex(b.holdDigest)||!b.previous||!b.candidate||!b.database)throw Error('Recovery phase or binding requires authenticated manual review.');
 assertSameMigrationTransactionBinding(b.migrationBinding,migrationBinding,{platform:'win32',previous:b.previous,candidate:b.candidate});
 return b;
}
export function assertRecoveryPair(binding,pair,expected){
 if(!match(binding?.previous,pair?.previous,fields)||!match(binding?.candidate,pair?.candidate,fields)||!match(binding?.database,expected,databaseFields))throw Error('Retained recovery release or database identity changed.');
 return true;
}
export function assertSameRecoveryReview(before,after){
 if(before?.state!==after?.state||before?.id!==after?.id||before?.phase!==after?.phase||!match(before?.binding,after?.binding,['id','journalRevision','holdDigest'])||!match(before?.binding?.previous,after?.binding?.previous,fields)||!match(before?.binding?.candidate,after?.binding?.candidate,fields)||!match(before?.binding?.database,after?.binding?.database,databaseFields))throw Error('Recovery evidence changed after review.');
 assertSameMigrationTransactionBinding(before.binding.migrationBinding,after.binding.migrationBinding,{platform:'win32',previous:before.binding.previous,candidate:before.binding.candidate});
 return true;
}
