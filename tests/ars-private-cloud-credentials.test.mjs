import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {managedCredentialDirectory} from '../scripts/backup-rclone.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('managed credentials have a stable per-user path independent of release',()=>{
 const profile=resolve('test-profile');
 assert.equal(managedCredentialDirectory(profile),join(profile,'RS Nextward','ARS Distributor','cloud-credentials'));
 assert.throws(()=>managedCredentialDirectory('relative'),/unavailable/);
});
test('backup and recovery commands select protected config rather than leaking secrets in argv',()=>{
 for(const p of ['server.ts','scripts/drive-backup.mjs','scripts/cloud-recovery-download.mjs'])assert.match(read(p),/resolveBackupRcloneArgs/);
 const acl=read('scripts/windows-cloud-credential-acl.ps1');
 assert.match(acl,/SetAccessRuleProtection\(\$true,\$false\)/);
 assert.match(acl,/S-1-5-18/);
 assert.match(acl,/ReparsePoint/);
 const setup=read('scripts/drive-setup.mjs');
 const stage=setup.indexOf('await checkClient(run,project,stage,signal)');
 const authorize=setup.indexOf('await authorizeClient(run,ctx.exe,config,scope,signal)');
 for(const mode of ['Create','Verify']){
  const protect=setup.indexOf("await protectManagedCredentials(project,'"+mode+"')");
  assert.ok(protect>=0&&protect<stage&&stage<authorize);
 }
 const oauth=read('scripts/drive-oauth.mjs');
 assert.ok(oauth.includes("'config','update','ars-drive','scope',scope"));
 assert.match(setup,/await link\(config,resolve\(parent,'rclone.conf'\)\)/);
});
