import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {encryptedConfigHeader,managedPasswordCommand} from '../scripts/backup-rclone.mjs';
import {serializeManagedSettings} from '../scripts/drive-setup.mjs';
test('recognize only supported encrypted rclone config header',()=>{
 assert.equal(encryptedConfigHeader('# comment\nRCLONE_ENCRYPT_V0:\nabc'),true);
 assert.equal(encryptedConfigHeader('[ars-drive]\nRCLONE_ENCRYPT_V0:'),false);
 assert.equal(encryptedConfigHeader('RCLONE_ENCRYPT_V1:'),false);
 assert.match(managedPasswordCommand('project with spaces'),/-File ".*project with spaces.*windows-cloud-config-password.ps1" -Mode Read$/);
});
test('serialize exact managed settings without injecting new sections',()=>{
 assert.equal(serializeManagedSettings({'ars-drive':{type:'drive'},'ars-encrypted':{password:'original'}}),'[ars-drive]\ntype = drive\n\n[ars-encrypted]\npassword = original\n');
 assert.throws(()=>serializeManagedSettings({'ars-drive':{type:'drive\n[bad]'},'ars-encrypted':{}}),/Invalid/);
});
test('DPAPI secret is current-user bound and created without overwriting',()=>{
 const ps=readFileSync(new URL('../scripts/windows-cloud-config-password.ps1',import.meta.url),'utf8');
 assert.match(ps,/DataProtectionScope\]::CurrentUser/);
 assert.match(ps,/FileMode\]::CreateNew/);
 const setup=readFileSync(new URL('../scripts/drive-setup.mjs',import.meta.url),'utf8');
 assert.ok(setup.indexOf('await encryptStagedConfig(project,ctx.exe,config,settings)')<setup.indexOf('await link(config,resolve(parent'));
 assert.match(setup,/config','encryption','check/);
 assert.match(setup,/if\(ctx.passwordArgs.length\)await encryptStagedConfig/);
});
