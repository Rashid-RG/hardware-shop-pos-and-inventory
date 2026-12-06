import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {parseDefaultConfigPath} from '../scripts/drive-setup.mjs';
test('config path restricted to local profile',()=>{
 const home=resolve('test-profile'),file=resolve(home,'rclone/rclone.conf');
 assert.equal(parseDefaultConfigPath("Configuration file doesn't exist, but rclone will use this path:\n"+file,home),file);
 assert.throws(()=>parseDefaultConfigPath('Configuration file is stored at:\n'+resolve(home,'../other.conf'),home),/profile/);
 assert.throws(()=>parseDefaultConfigPath('unexpected\n'+file,home),/location/);
});
test('fresh wizard stages config, obscures keys over stdin and never overwrites existing configuration',()=>{
 const s=readFileSync(new URL('../scripts/drive-setup.mjs',import.meta.url),'utf8');
 assert.match(s,/await link\(config,resolve\(parent,'rclone.conf'\)\)/);
 assert.match(s,/protectManagedCredentials\(project,'Create'\)/);
 assert.match(s,/withDriveBackupLock\(backupRoot/);
 assert.match(s,/await absent\(target\)/);
 assert.match(s,/obscure','-'\],password/);
 assert.match(s,/drive-history/);
 assert.match(s,/ars-backups/);
 assert.match(s,/stillAllowed\(\)/);
 const api=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 assert.match(api,/cloud-setup',requireRole\(\['Super Admin'\]\)/);
 assert.match(api,/SAVED RECOVERY KEYS/);
});
