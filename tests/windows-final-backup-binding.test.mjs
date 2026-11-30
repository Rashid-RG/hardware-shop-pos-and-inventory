import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readFinalBackupBinding,verifyFinalBackupBinding} from '../scripts/windows-final-backup-binding.mjs';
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
