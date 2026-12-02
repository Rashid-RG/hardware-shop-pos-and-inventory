import test from 'node:test';
import assert from 'node:assert/strict';
import {configurationHash,replaceManagedDriveToken} from '../scripts/drive-setup.mjs';
import {readFileSync} from 'node:fs';
test('token refresh preserves all encryption and connection settings',()=>{
 const a={'ars-drive':{scope:'drive',token:'old',type:'drive'},'ars-encrypted':{type:'crypt',password:'original',password2:'salt'}};
 assert.equal(configurationHash(a),configurationHash({...a,'ars-drive':{...a['ars-drive'],token:'new'}}));
 assert.notEqual(configurationHash(a),configurationHash({...a,'ars-encrypted':{...a['ars-encrypted'],password:'changed'}}));
 const raw='[ars-drive]\ntype = drive\ntoken = old\n\n[ars-encrypted]\ntype = crypt\npassword = original\npassword2 = salt\n';
 const token=JSON.stringify({access_token:'new',refresh_token:'refresh'});
 assert.equal(replaceManagedDriveToken(raw,token),raw.replace('token = old','token = '+token));
 assert.throws(()=>replaceManagedDriveToken(raw,'{}'),/Incomplete/);
 assert.throws(()=>replaceManagedDriveToken(raw.replace('token = old','token = old\ntoken = duplicate'),token),/review/);
});
test('managed reconnect requires identity and prior backup checks before replacement',()=>{
 const s=readFileSync(new URL('../scripts/drive-setup.mjs',import.meta.url),'utf8').split('export async function reconnectManagedDrive')[1];
 assert.ok(s.indexOf('googleAccountId(data)')<s.indexOf('await rename(candidate,ctx.config)'));
 assert.ok(s.indexOf('await verifyPriorCloudCopy')<s.indexOf('await rename(candidate,ctx.config)'));
 assert.match(s,/ctx.binding.settingsHash/);
 assert.match(s,/await readSmall\(ctx.config\)!==ctx.original/);
});
