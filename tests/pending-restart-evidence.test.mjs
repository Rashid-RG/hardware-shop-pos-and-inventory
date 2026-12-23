import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {capturePendingWriterRestart,inspectInterruptedWriterRestart} from '../scripts/writer-loss-closure.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const encode=value=>JSON.stringify(value)+'\n';

// Synthetic inventory for the read-only pending evidence reader. No credentials,
// release activation, or signature verification are involved in these checks.
function fixture(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-pending-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const incident=encode({fixture:'incident'}),incidentDigest=digest(incident);
 const folder=path.join(root,'writer-loss-closed',incidentDigest);
 const evidence=path.join(root,'writer-loss-evidence',incidentDigest);
 fs.mkdirSync(folder,{recursive:true});
 fs.mkdirSync(evidence,{recursive:true});
 const save=(file,value)=>{
  const raw=encode(value);
  fs.writeFileSync(file,raw,{flag:'wx'});
  return digest(raw);
 };
 const files={};
 for(const name of ['writer-loss','writer-drain','writer-loss-review','recovery-request','reconciliation-evidence','support-review']){
  const key='.ars-'+name+'.json';
  files[key]=save(path.join(folder,key),{fixture:name==='writer-loss'?'incident':name});
 }
 const binding={schema:1,reviewMode:'signed-support',incidentDigest,reviewDigest:files['.ars-support-review.json'],
  reconciliationDigest:files['.ars-reconciliation-evidence.json'],finalBackupDigest:digest('inventory'),releaseDigest:digest('release'),
  database:{database:'hardware_pos_ars',systemIdentifier:'1234',databaseOid:'4321'}};
 const decisionDigest=save(path.join(folder,'closure-decision.json'),{schema:1,kind:'writer-loss-closure-decision',binding,files,operationalReady:false});
 const name='protected-review-'+randomUUID()+'.json',review=path.join(evidence,name);
 const protectedReview={name,digest:save(review,{closureBinding:binding})};
 const authorization=path.join(folder,'restart-authorization.json');
 const authorizationDigest=save(authorization,{schema:1,kind:'writer-loss-restart-authorization',binding,protectedReview,
  decisionDigest,holdDigest:digest('hold'),project:root,version:'1.0.53',serverDigest:digest('server'),previousPid:123,
  instanceDigest:null,authorizedAt:new Date().toISOString(),liveRestorePerformed:false,operationalReady:false});
 const marker=path.join(root,'.ars-writer-restart-pending.json');
 save(marker,{schema:1,kind:'writer-loss-restart-pending',incidentDigest,authorizationDigest,releaseDigest:binding.releaseDigest,
  previousPid:123,createdAt:new Date().toISOString(),startupAllowed:false,recoveryAllowed:false});
 return {root,marker,authorization,review,support:path.join(folder,'.ars-support-review.json'),
  capture:(id=authorizationDigest)=>capturePendingWriterRestart(root,incidentDigest,id)};
}

for(const key of ['review','support','authorization','marker']){
 test('pending restart detects changed '+key+' bytes after capture',t=>{
  const f=fixture(t),pending=f.capture();
  assert.equal(pending.assertCurrent(),true);
  fs.appendFileSync(f[key],' ');
  const changed=fs.readFileSync(f[key]);
  assert.throws(()=>pending.assertCurrent());
  assert.deepEqual(fs.readFileSync(f[key]),changed);
  assert.ok(fs.existsSync(f.marker));
  assert.ok(!fs.existsSync(path.join(f.root,'.ars-writer-cold-start.json')));
 });
}

test('pending restart rejects another authorization and a consumed marker',t=>{
 const f=fixture(t);
 assert.throws(()=>f.capture(digest('another authorization')),/Restart binding mismatch/);
 const pending=f.capture();
 fs.renameSync(f.marker,path.join(pending.folder,'archived-restart-pending.json'));
 assert.equal(inspectInterruptedWriterRestart(f.root).state,'no-restart-pending');
 assert.throws(()=>pending.assertCurrent(),/Unacknowledged restart required/);
 assert.throws(()=>f.capture(),/Unacknowledged restart required/);
});
