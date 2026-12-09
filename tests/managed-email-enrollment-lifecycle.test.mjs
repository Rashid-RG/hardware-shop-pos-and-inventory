import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';
import {approveStagingOwner,replaceExpiredInvitation} from '../cloud/mail-relay/enrollment-lifecycle.mjs';
const email='owner@example.com',ownerId='owner-1',approval={ownerId,email,evidenceRef:'review-001',dailyLimit:10};
function fixture(){
 const sql=new DatabaseSync(':memory:');
 // Exact relevant table definitions from migrations 0001 and 0003.
 sql.exec(`CREATE TABLE mail_owners(owner_id TEXT PRIMARY KEY NOT NULL,email TEXT NOT NULL UNIQUE COLLATE NOCASE,revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)),daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 1000));
 CREATE TABLE mail_installations(installation_id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),owner_revision INTEGER NOT NULL CHECK(owner_revision>0),credential_hash TEXT NOT NULL UNIQUE CHECK(length(credential_hash)=64),scope TEXT NOT NULL CHECK(scope IN ('verification','notifications')),expires_at INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)));
 CREATE TABLE mail_enrollment_invites(owner_id TEXT PRIMARY KEY REFERENCES mail_owners(owner_id),owner_revision INTEGER NOT NULL,email TEXT NOT NULL,installation_id TEXT NOT NULL UNIQUE,invite_hash TEXT NOT NULL UNIQUE CHECK(length(invite_hash)=64),issued_at INTEGER NOT NULL,expires_at INTEGER NOT NULL CHECK(expires_at>issued_at),revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),redeemed_at INTEGER,credential_hash TEXT UNIQUE CHECK(credential_hash IS NULL OR length(credential_hash)=64),CHECK(redeemed_at IS NULL OR redeemed_at>=issued_at),CHECK((redeemed_at IS NULL AND credential_hash IS NULL) OR (redeemed_at IS NOT NULL AND credential_hash IS NOT NULL)));`);
 sql.exec(readFileSync(new URL('../cloud/mail-relay/migrations/0005_enrollment_lifecycle.sql',import.meta.url),'utf8'));
 let lose=false;
 const db={prepare(query){return {bind(...args){return {async first(){const r=sql.prepare(query).get(...args);if(lose&&/^(UPDATE mail_enrollment_invites|INSERT INTO mail_owner_approvals)/.test(query)){lose=false;throw Error('Lost response');}return r;}};}};}};
 return {sql,db,lose:()=>{lose=true;}};
}
const prepared=()=>({invite:randomBytes(32).toString('base64url'),ownerId,email,installationId:randomUUID(),expiresAt:Math.floor(Date.now()/1000)+900});
async function existing(f,expired=true){
 await approveStagingOwner(f.db,approval);
 const p=prepared(),now=Math.floor(Date.now()/1000);
 f.sql.prepare('INSERT INTO mail_enrollment_invites(owner_id,owner_revision,email,installation_id,invite_hash,issued_at,expires_at) VALUES(?,?,?,?,?,?,?)').run(ownerId,1,email,p.installationId,'a'.repeat(64),now-1000,expired?now-100:now+100);
 return {previousInstallationId:p.installationId,prepared:prepared()};
}
test('approval is atomic, exact replay only, and cannot change authority',async()=>{
 const f=fixture();try{f.lose();await assert.rejects(approveStagingOwner(f.db,approval));const result=await approveStagingOwner(f.db,approval);assert.equal(result.state,'approved');await assert.rejects(approveStagingOwner(f.db,{...approval,dailyLimit:20}));await assert.rejects(approveStagingOwner(f.db,{...approval,ownerId:'owner-2'}));assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_owners').get().n,1);assert.throws(()=>f.sql.exec('DELETE FROM mail_owner_approvals'));}finally{f.sql.close();}
});
test('expired successor is atomic, old authority retained, exact lost response reconciles',async()=>{
 const f=fixture();try{const args=await existing(f);f.lose();await assert.rejects(replaceExpiredInvitation(f.db,args));assert.deepEqual(await replaceExpiredInvitation(f.db,args),args.prepared);const retired=f.sql.prepare('SELECT * FROM mail_enrollment_retired').get();assert.equal(retired.installation_id,args.previousInstallationId);assert.equal(retired.invite_hash,'a'.repeat(64));assert.equal(retired.successor_installation_id,args.prepared.installationId);await assert.rejects(replaceExpiredInvitation(f.db,{...args,prepared:prepared()}));assert.throws(()=>f.sql.exec('DELETE FROM mail_enrollment_retired'));assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_installations').get().n,0);}finally{f.sql.close();}
});
test('active, revoked, consumed, changed owner, or registered installations cannot be replaced',async()=>{
 for(const change of ['active','UPDATE mail_enrollment_invites SET revoked=1',"UPDATE mail_enrollment_invites SET redeemed_at=issued_at,credential_hash='"+'b'.repeat(64)+"'",'UPDATE mail_owners SET revision=2','UPDATE mail_owners SET enabled=0','UPDATE mail_owners SET verified=1',"INSERT INTO mail_installations VALUES('registered','owner-1',1,'"+'c'.repeat(64)+"','verification',9999999999,0)"]){const f=fixture();try{const args=await existing(f,change!=='active');if(change!=='active')f.sql.exec(change);await assert.rejects(replaceExpiredInvitation(f.db,args));assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_enrollment_retired').get().n,0);assert.equal(f.sql.prepare('SELECT installation_id FROM mail_enrollment_invites').get().installation_id,args.previousInstallationId);}finally{f.sql.close();}}
});
