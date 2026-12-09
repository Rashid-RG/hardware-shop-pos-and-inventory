import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {parseManagedInvitation,enrollManagedInstallation} from '../scripts/managed-mail-enrollment.mjs';
function fixture(){
 const bootstrapId=randomUUID(),owner={role:'Super Admin',userId:'usr-owner',userCreatedAt:'2026-12-01T00:00:00.000Z',email:'owner@example.com'};
 const database={database:'hardware_pos_ars',system_identifier:'12345',database_oid:'54321'};
 const packageData={invite:randomBytes(32).toString('base64url'),ownerId:'owner-1',installationId:bootstrapId,email:owner.email,expiresAt:Math.floor(Date.now()/1000)+900};
 const records=new Map(),calls=[];let current=true,held=false;
 const store={async write(name,value){if(records.has(name))assert.deepEqual(records.get(name),value);else records.set(name,structuredClone(value));},async read(name){return structuredClone(records.get(name));}};
 const client={async redeemInvitation(args){calls.push(args);assert.ok(records.has('mailstage-'+bootstrapId));return held?{state:'held-for-review'}:{state:'retained',recordId:bootstrapId};}};
 const args={origin:'https://mail.example.com',bootstrapId,owner,database,consent:true,invitation:JSON.stringify(packageData),store,client,stillCurrent:async()=>current};
 return {args,records,calls,packageData,revoke:()=>{current=false;},hold:()=>{held=true;}};
}
test('approved invitation retains only local identity and returns no bearer secret',async()=>{
 const f=fixture();assert.deepEqual(await enrollManagedInstallation(f.args),{state:'enrolled-staging'});
 const retained=f.records.values().next().value;
 assert.equal(retained.userId,f.args.owner.userId);
 assert.equal(retained.databaseOid,f.args.database.database_oid);
 assert.equal(retained.installationId,f.args.bootstrapId);
 assert.equal(Object.hasOwn(retained,'invite'),false);
 assert.equal(Object.hasOwn(retained,'token'),false);
 assert.equal(f.calls[0].expectedEmail,f.args.owner.email);
});
test('malformed, wrong-account, wrong-installation and arbitrary URL invitations cannot redeem',async()=>{
 const f=fixture();
 for(const invitation of ['not-json','x'.repeat(2049),JSON.stringify({...f.packageData,email:'other@example.com'}),JSON.stringify({...f.packageData,installationId:randomUUID()}),JSON.stringify({...f.packageData,origin:'https://other.example.com'})])await assert.rejects(enrollManagedInstallation({...f.args,invitation}));
 assert.equal(f.records.size,0);assert.equal(f.calls.length,0);
});
test('fresh consent and authorization are mandatory',async()=>{
 const f=fixture();await assert.rejects(enrollManagedInstallation({...f.args,consent:false}));
 f.revoke();await assert.rejects(enrollManagedInstallation(f.args),/authorization changed/);
 assert.equal(f.records.size,0);assert.equal(f.calls.length,0);
});
test('interrupted enrollment retains exact identity and refuses changed database or user',async()=>{
 const f=fixture();f.hold();assert.deepEqual(await enrollManagedInstallation(f.args),{state:'held-for-review'});
 const before=structuredClone(f.records.values().next().value);
 await assert.rejects(enrollManagedInstallation({...f.args,database:{...f.args.database,database_oid:'99'}}));
 await assert.rejects(enrollManagedInstallation({...f.args,owner:{...f.args.owner,userId:'other'}}));
 assert.deepEqual(await enrollManagedInstallation(f.args),{state:'held-for-review'});
 assert.deepEqual(f.records.values().next().value,before);assert.equal(f.calls.length,2);
});
test('local parser does not assume invitation is still valid or issue replacement credentials',()=>{
 const f=fixture();const value={...f.packageData,expiresAt:1};
 assert.deepEqual(parseManagedInvitation(JSON.stringify(value),{bootstrapId:f.args.bootstrapId,expectedEmail:f.args.owner.email}),value);
});
