import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readFinalBackupBinding,verifyFinalBackupBinding,readRegisteredFinalBackupBinding} from '../scripts/windows-final-backup-binding.mjs';
const hash=raw=>createHash('sha256').update(raw).digest('hex').toUpperCase();
test('protected ordinary backup rejects altered hold, proof and config independently',()=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'ars-final-binding-')));
 try{
  const control=join(root,'control');mkdirSync(control);
  const hold={schema:1,project:root,pid:123,startedUtc:'12345',requestedAt:'2026-01-01T00:00:00.0000000Z',shutdownVerified:false,activationApproved:false};
  const proof={...hold,shutdownVerified:true,completedAt:'2026-01-01T00:01:00.0000000Z'};
  const files=[[join(control,'maintenance.json'),JSON.stringify(hold)],[join(control,'maintenance-shutdown.json'),JSON.stringify(proof)],[join(root,'.env.local'),'DATABASE_URL=fixture\n']];
  for(const [path,raw] of files)writeFileSync(path,raw);
  const maintenance=hash(files[0][1])+':'+hash(files[1][1]),config=hash(files[2][1]);
  assert.equal(readFinalBackupBinding(root,control,maintenance,config).configRaw.toString(),files[2][1]);
  for(const [path,raw] of files){
   writeFileSync(path,raw+' ');
   assert.throws(()=>readFinalBackupBinding(root,control,maintenance,config),/binding changed/);
   writeFileSync(path,raw);
  }
  for(const invalid of [{...proof,pid:124},{...proof,purpose:'pre-uninstall backup'},{...proof,activationApproved:0},{...proof,completedAt:'2025-01-01T00:00:00Z'},{...proof,project:join(root,'other')}])assert.throws(()=>verifyFinalBackupBinding(root,hold,invalid),/ordinary shutdown/);
  rmSync(files[1][0]);assert.throws(()=>readFinalBackupBinding(root,control,maintenance,config));
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('registered final backup binds permanent configuration and rejects stale installer credentials',()=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'ars-registered-final-')));
 try{
  const project=join(root,'project'),state=join(root,'state'),control=join(state,'desktop-control'),runtime=join(state,'runtime');
  for(const dir of [project,state,control,runtime,join(runtime,'uploads'),join(runtime,'backups')])mkdirSync(dir);
  const loc={platform:'win32',state,control};
  const hold={schema:1,project,pid:123,startedUtc:'12345',requestedAt:'2026-01-01T00:00:00Z',shutdownVerified:false,activationApproved:false};
  const proof={...hold,shutdownVerified:true,completedAt:'2026-01-01T00:01:00Z'};
  const save=(p,r)=>{const raw=JSON.stringify(r);writeFileSync(p,raw);return hash(raw).toLowerCase();};
  const maintenance=save(join(control,'maintenance.json'),hold).toUpperCase()+':'+save(join(control,'maintenance-shutdown.json'),proof).toUpperCase();
  const legacy='DATABASE_URL=stale\n',current='DATABASE_URL=permanent\n';
  writeFileSync(join(project,'.env.local'),legacy);
  writeFileSync(join(runtime,'.env.local'),current);
  assert.throws(()=>readRegisteredFinalBackupBinding(project,loc,maintenance,hash(legacy)),/Incomplete runtime registration/);
  const sid='S-1-5-21-100-200-300-1001';
  const bindingDigest=save(join(control,'database-binding.json'),{schema:1,activationAllowed:false});
  const identityDigest=save(join(state,'installation-identity.json'),{schema:1,kind:'windows-installation-identity-observation',installation:project,desktopSid:sid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false});
  const registration={schema:1,kind:'windows-fresh-runtime-registration',project,runtime,desktopSid:sid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest:bindingDigest,installationIdentityDigest:identityDigest};
  const registrationPath=join(state,'runtime-registration.json');
  save(registrationPath,registration);
  const check=()=>readRegisteredFinalBackupBinding(project,loc,maintenance,hash(current));
  assert.equal(check().configRaw.toString(),current);
  assert.equal(check().runtimeBinding.mode,'permanent');
  assert.throws(()=>readRegisteredFinalBackupBinding(project,loc,maintenance,hash(legacy)),/binding changed/);
  writeFileSync(join(project,'.env.local'),'DATABASE_URL=changed-legacy\n');
  assert.equal(check().configRaw.toString(),current);
  writeFileSync(join(runtime,'.env.local'),'DATABASE_URL=changed-permanent\n');
  assert.throws(check,/binding changed/);
  writeFileSync(join(runtime,'.env.local'),current);
  save(registrationPath,{...registration,databaseBindingDigest:'a'.repeat(64)});
  assert.throws(check,/registration mismatch/);
 }finally{rmSync(root,{recursive:true,force:true});}
});
