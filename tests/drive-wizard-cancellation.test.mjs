import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {mkdtemp,rm,readFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {driveWizardRequest,runDriveAuthorization,runDriveCommand} from '../scripts/drive-setup.mjs';
import {withDriveBackupLock} from '../scripts/drive-backup-lock.mjs';
import {bindAdmittedDesktopResponse,createMutationAdmissionTracker} from '../scripts/mutation-admission-evidence.mjs';

test('only Drive setup and reconnect have a separate activity lifetime',()=>{
 for(const path of ['/backup/cloud-setup','/backup/cloud-reconnect']){
  for(const method of ['POST','GET'])assert.equal(driveWizardRequest(method,path),true);
  for(const method of ['DELETE','PUT','PATCH'])assert.equal(driveWizardRequest(method,path),false);
 }
 for(const path of ['/backup/cloud-run','/backup/cloud-setup/other','/backup/cloud-schedule','/transactions','/payments','/backup/cloud-recovery-sets'])
  assert.equal(driveWizardRequest('POST',path),false);
 const sale=new EventEmitter(),tracker=createMutationAdmissionTracker();
 tracker.queued(sale);tracker.admitted(sale);
 let settled;
 bindAdmittedDesktopResponse(sale,tracker,()=>ok=>{settled=ok;});
 sale.emit('close');
 assert.equal(settled,false);
});

test('close cancels a waiting child, drains work and releases only the owned lock',async()=>{
 const root=await mkdtemp(join(tmpdir(),'ars-wizard-'));
 const res=new EventEmitter(),events=[];
 const started=once(res,'started');
 try{
  const pending=runDriveAuthorization(res,category=>{
   events.push(category);return ok=>events.push(ok);
  },signal=>withDriveBackupLock(root,async()=>{
   const command=runDriveCommand(process.execPath,['-e','setInterval(()=>{},5000)'],undefined,30000,signal);
   res.emit('started');
   try{await command;}finally{events.push('drained');}
  }));
  const result=assert.rejects(pending,/Backup configuration command failed/);
  await Promise.race([started,result]);
  await stat(join(root,'.ars-drive-backup.lock'));
  res.emit('close');
  assert.deepEqual(events,['background']);
  await result;
  assert.deepEqual(events,['background','drained',true]);
  assert.equal(res.listenerCount('close'),0);
  await assert.rejects(stat(join(root,'.ars-drive-backup.lock')),{code:'ENOENT'});
  await withDriveBackupLock(root,async()=>{});
 }finally{await rm(root,{recursive:true,force:true});}
});

test('a disconnected wizard cannot start a new authorization and late close cannot cancel completed work',async()=>{
 const response=new EventEmitter();
 response.destroyed=true;
 let entered=false,signal;
 await assert.rejects(runDriveAuthorization(response,()=>undefined,()=>{entered=true;}),/closed/);
 assert.equal(entered,false);
 response.destroyed=false;
 await runDriveAuthorization(response,()=>undefined,s=>{signal=s;});
 response.emit('close');assert.equal(signal.aborted,false);
});

test('wizard can close while pending and hides fresh recovery keys by default',async()=>{
 const ui=await readFile(new URL('../src/components/GoogleDriveSetupWizard.tsx',import.meta.url),'utf8');
 assert.match(ui,/Cancel and close/);
 assert.match(ui,/event.key==='Escape'/);
 assert.match(ui,/pending.current\?\.abort\(\)/);
 assert.match(ui,/signal:request.signal/);
 assert.equal(ui.split("type={showKeys?'text':'password'}").length,3);
 assert.doesNotMatch(ui,/disabled=\{busy\} onClick=\{close\}/);
});
