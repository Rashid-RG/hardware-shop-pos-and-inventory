// Read-only binding for the installed Windows switch review.
// This evidence is NOT a live activation grant or a continuous exclusion certificate.
import {createHash} from 'node:crypto';
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {readBoundFile,readFinalBackupBinding} from './windows-final-backup-binding.mjs';
import {normalizeMaintenanceClusterIdentity} from './maintenance-cluster-identity.mjs';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex').toUpperCase();
const digest=x=>typeof x==='string'&&/^[A-F0-9]{64}$/.test(x);
const flagsFalse=(r,keys)=>keys.every(k=>r?.[k]===false);
const parse=raw=>JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
export function readProtectedSwitchBinding(root,state,recoveryId,expectedIntent){
 if(typeof recoveryId!=='string'||!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$/.test(recoveryId)||!digest(expectedIntent))throw Error('Verified switch intent required.');
 const control=join(state,'desktop-control'),folder=join(state,'update-recovery',recoveryId),runtime=join(state,'runtime-prepared');
 const blocked=/^(?:instance\.json|activation\.json|handoff-pending\.json|runtime-active\.json|runtime-previous\.json|runtime-failed-candidate\.json|release-selection\.json|runtime-switch-journal\.json|switch-journal\.json|runtime-activation-interrupted\.json|runtime-migration-interrupted\.json|repair-interrupted\.json|runtime-switch-pending-.*|journal-history-.*|handoff-stage-.*|handoff-closure.*)$/i;
 if(readdirSync(control).some(name=>blocked.test(name)))throw Error('Unresolved switching evidence.');
 const raw=readBoundFile(join(control,'runtime-switch-intent.json'),16384),intent=parse(raw),b=intent.binding;
 if(hash(raw)!==expectedIntent||intent.schema!==1||intent.kind!=='runtime-switch-intent'||intent.observationOnly!==true||!flagsFalse(intent,['activationAllowed','startupAllowed','rollbackAllowed'])||!/^[a-f0-9]{32}$/.test(intent.switchId)||b?.recoveryId!==recoveryId||!digest(b.proposalDigest))throw Error('Switch intent changed.');
 const proposalRaw=readBoundFile(join(control,'runtime-activation-proposal.json'),16384),proposal=parse(proposalRaw),snapshot=proposal.snapshot;
 if(hash(proposalRaw)!==b.proposalDigest||proposal.schema!==1||proposal.kind!=='runtime-activation-proposal'||proposal.observationOnly!==true||snapshot?.recoveryId!==recoveryId||snapshot.userSid!==b.userSid||!flagsFalse(snapshot,['runtimeActivated','activationAllowed','startupAllowed','rollbackAllowed']))throw Error('Activation proposal changed.');
 const files={
  maintenance:join(control,'maintenance.json'),shutdown:join(control,'maintenance-shutdown.json'),
  binding:join(control,'database-binding.json'),runtimePreparation:join(runtime,'runtime-preparation.json'),
  runtimeConfiguration:join(runtime,'.env.local'),recovery:join(folder,'recovery.json'),
  rollback:join(folder,'rollback-compatibility-rehearsal.json')
 };
 const evidence={};
 for(const [key,path] of Object.entries(files)){
  const raw=readBoundFile(path,key==='runtimePreparation'?1048576:65536);
  if(!digest(snapshot.evidence?.[key])||hash(raw)!==snapshot.evidence[key])throw Error('Activation proposal evidence changed.');
  evidence[key]=raw;
 }
 const meta=parse(evidence.recovery),registered=parse(evidence.binding),rollback=parse(evidence.rollback);
 if(meta.schema!==1||meta.previousProject?.toLowerCase()!==root.toLowerCase()||meta.version!==snapshot.candidateVersion||!recoveryId.startsWith(meta.version+'-')||meta.preparedDigest!==b.candidateDigest||meta.maintenanceDigest!==snapshot.evidence.maintenance+':'+snapshot.evidence.shutdown||b.maintenanceDigest!==snapshot.evidence.maintenance||meta.activationApproved!==false||!digest(meta.protectedReceiptSha256)||!digest(meta.archiveSha256))throw Error('Final recovery evidence changed.');
 if(typeof b.previousBuildDigest!=='string'||!/^[a-f0-9]{64}$/.test(b.previousBuildDigest)||rollback.previousBuildDigest!==b.previousBuildDigest||typeof b.candidateDigest!=='string'||!/^[a-f0-9]{64}$/.test(b.candidateDigest))throw Error('Release selection digest mismatch.');
 const receiptRaw=readBoundFile(join(folder,'protected-final-backup.json'),8192),receipt=parse(receiptRaw);
 if(hash(receiptRaw)!==meta.protectedReceiptSha256||receipt.schema!==1||receipt.kind!=='windows-protected-final-backup'||receipt.backupSetVerified!==true||receipt.locksObserved!==true||!flagsFalse(receipt,['activationAllowed','continuousExclusionVerified'])||receipt.maintenanceDigest!==meta.maintenanceDigest||receipt.archive!==meta.archive||receipt.archiveSha256?.toUpperCase()!==meta.archiveSha256||!digest(receipt.configDigest))throw Error('Protected backup receipt changed.');
 const expected=normalizeMaintenanceClusterIdentity({database:meta.database,system_identifier:meta.systemIdentifier,database_oid:meta.databaseOid},meta.database);
 for(const record of [receipt,registered]){
  if(record.database!==expected.database||record.systemIdentifier!==expected.systemIdentifier||record.databaseOid!==expected.databaseOid)throw Error('Database identity binding mismatch.');
 }
 if(registered.schema!==1||registered.activationAllowed!==false)throw Error('Invalid registered database binding.');
 const binding=readFinalBackupBinding(root,control,meta.maintenanceDigest,receipt.configDigest);
 return Object.freeze({switchId:intent.switchId,candidateVersion:meta.version,candidateDigest:b.candidateDigest,previousBuildDigest:b.previousBuildDigest,intentDigest:expectedIntent,proposalDigest:b.proposalDigest,receiptDigest:meta.protectedReceiptSha256,maintenanceDigest:binding.maintenanceDigest,configDigest:binding.configDigest,configRaw:binding.configRaw,expected});
}
