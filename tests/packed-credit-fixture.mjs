import {mkdtemp,realpath,writeFile,mkdir,rm} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectWriterLoss} from '../scripts/writer-loss-inspection.mjs';

export const hash=x=>createHash('sha256').update(x).digest('hex');
export async function fixture(t,tables){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-packed-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const recordedAt='2025-07-13T02:01:00.000Z';
 const file=(name,obj)=>writeFile(join(root,name),JSON.stringify(obj));
 await file('.ars-writer-loss.json',{schema:1,reason:'writer-lease-lost',reconciliationRequired:true,recordedAt,pid:234});
 const incident=await inspectWriterLoss(root);
 const blocked={startupAllowed:false,recoveryAllowed:false,incidentDigest:incident.incidentDigest,schema:1};
 await file('.ars-writer-drain.json',{...blocked,kind:'incident-session-drained',pid:234,poolDrained:true,
    writerSessionClosed:true,ordinaryShutdownVerified:false});
 await mkdir(join(root,'backups'));
 const archive='ars-synthetic-with-uploads.dump';
 for(const name of [archive,'ars-synthetic-with-uploads-uploads.zip']){
  await writeFile(join(root,'backups',name),'fixture');
  await writeFile(join(root,'backups',name+'.sha256'),hash('fixture')+'  '+name+'\n');
 }
 await mkdir(join(root,'recovery-backup-tests'));
 const name=join('recovery-backup-tests',randomUUID()+'.json');
 const report={...blocked,state:'fresh-incident-backup-verified',observationOnly:true,liveRestorePerformed:false,
  recordedAt,accountingVerified:false,archive,archiveSha256:hash('fixture'),tableCount:Object.keys(tables).length,
  tableSetDigest:hash(JSON.stringify(Object.entries(tables).sort(([a],[b])=>a<b?-1:a>b?1:0)))};
 await file(name,report);
 return {incident,root,report,file,name};
}
