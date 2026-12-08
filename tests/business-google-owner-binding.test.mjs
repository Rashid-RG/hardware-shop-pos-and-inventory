import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyGoogleDriveOwner} from '../scripts/drive-setup.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('new connection checks the Google account email and stable Drive identity',()=>{
 const account={user:{me:true,permissionId:'stable-google-id',emailAddress:'Owner@example.com'}};
 assert.equal(verifyGoogleDriveOwner(account,'owner@example.com'),'stable-google-id');
 assert.throws(()=>verifyGoogleDriveOwner(account,'other@example.com'),/differs/);
 assert.throws(()=>verifyGoogleDriveOwner({user:{me:true,permissionId:'stable-google-id'}},'owner@example.com'),/differs/);
 assert.throws(()=>verifyGoogleDriveOwner({user:{...account.user,me:false}},'owner@example.com'),/identity/);
 // Old recovery configurations are still readable by stable account ID.
 assert.equal(verifyGoogleDriveOwner({user:{me:true,permissionId:'stable-google-id'}}),'stable-google-id');
});
test('new cloud connection requires current verified owner and rechecks before publication',()=>{
 const src=read('scripts/drive-setup.mjs');
 assert.match(src,/googleAccountId\(settings,recoveryOnly\?undefined:expectedOwnerEmail\)/);
 assert.ok(src.lastIndexOf('await verifyOwnerStillCurrent()')<src.indexOf("await link(config,resolve(parent,'rclone.conf'))"));
 assert.match(src,/googleAccountId\(data,ctx.binding.verifiedOwnerEmail\)/);
 const server=read('server.ts');
 assert.match(server,/const owner=recoveryOnly\?null:await verifiedCloudOwner\(req\)/);
 assert.match(server,/current\?\.revision===owner.revision/);
 assert.match(server,/!auth.scopedShopId&&!auth.fixedShopId/);
});

test('account recovery pins the original stable Drive identity before publishing recovery configuration',async()=>{
 const {assertRecoveredDriveAccount}=await import('../scripts/drive-setup.mjs');
 assert.equal(assertRecoveredDriveAccount('original-drive-id','original-drive-id'),true);
 assert.throws(()=>assertRecoveredDriveAccount('different-drive-id','original-drive-id'),/Original Google Drive account differs/);
 assert.throws(()=>assertRecoveredDriveAccount('original-drive-id','x'),/Original Google Drive account differs/);
 const src=read('scripts/drive-setup.mjs');
 assert.ok(src.indexOf('assertRecoveredDriveAccount(accountId,expectedRecoveryAccountId)')<src.indexOf("await writeFile(resolve(parent,'recovery-only.json')"));
 assert.ok(src.indexOf('assertRecoveredDriveAccount(accountId,expectedRecoveryAccountId)')<src.indexOf("await link(config,resolve(parent,'rclone.conf'))"));
});
