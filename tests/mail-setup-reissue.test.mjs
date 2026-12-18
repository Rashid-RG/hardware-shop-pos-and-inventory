import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readFileSync,realpathSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {prepareMailEnrollmentInvite,redeemMailEnrollmentInvite} from '../cloud/mail-relay/enrollment.mjs';
import {reissueExpiredSetup} from '../cloud/mail-relay/enrollment-lifecycle.mjs';
import {runTrustedOperatorCommand} from '../cloud/mail-relay/operator-invite.mjs';
import {parseManagedInvitation} from '../scripts/managed-mail-enrollment.mjs';

const migration=name=>readFileSync(new URL('../cloud/mail-relay/migrations/'+name+'.sql',import.meta.url),'utf8');
const patch=migration('20261218_same_setup_reissue');
const ownerId='fixture',email='owner@example.com';
const token=()=>randomBytes(32).toString('base64url');
function fixture(t,upgrade=true){
 const sql=new DatabaseSync(':memory:');
 t.after(()=>sql.close());
 for(const n of ['0001_delivery','0002_verification','0003_enrollment','0005_enrollment_lifecycle'])sql.exec(migration(n));
 const setupId=randomUUID(),prior=randomUUID();
 sql.exec("INSERT INTO mail_owner_approvals VALUES('fixture','owner@example.com','reviewed',10,unixepoch()-6000)");
 sql.prepare("INSERT INTO mail_enrollment_invites VALUES('fixture',1,?,?,lower(hex(randomblob(32))),unixepoch()-5000,unixepoch()-4100,0,NULL,NULL)").run(email,prior);
 const replace="UPDATE mail_enrollment_invites SET installation_id=?,invite_hash=lower(hex(randomblob(32))),issued_at=unixepoch(),expires_at=unixepoch()+900";
 sql.prepare(replace).run(setupId);
 const age=()=>sql.exec("UPDATE mail_enrollment_invites SET issued_at=unixepoch()-1800,expires_at=unixepoch()-900");
 age();
 if(upgrade)sql.exec(patch);
 const get=()=>sql.prepare('SELECT * FROM mail_enrollment_invites').get();
 const history=()=>sql.prepare('SELECT * FROM mail_invite_reissues ORDER BY rowid').all();
 const db={prepare:q=>({bind:(...params)=>({first:async()=>sql.prepare(q).get(...params.map(String))})})};
 const spec=()=>({setupId,previousIssuedAt:get().issued_at,prepared:{...prepareMailEnrollmentInvite({ownerId,expectedEmail:email}),installationId:setupId}});
 return {sql,db,get,history,spec,age,setupId,prior,replace};
}
test('0005 rejects the installed ID, upgrade keeps original retirement and records repeated expiries',async t=>{
 const {sql,db,get,history,spec,setupId,prior,replace}=fixture(t,false);
 const original=get();
 assert.throws(()=>sql.prepare(replace).run(setupId),/replacement unavailable/);
 sql.exec(patch);
 assert.deepEqual(get(),original);
 const a=spec(),first=await reissueExpiredSetup(db,a);
 assert.deepEqual(await reissueExpiredSetup(db,a),first);
 assert.equal(history().length,1);
 assert.equal(history()[0].invite_hash,original.invite_hash);
 assert.equal(history()[0].successor_hash,get().invite_hash);
 assert.throws(()=>sql.exec('DELETE FROM mail_invite_reissues'));
 assert.throws(()=>sql.exec('UPDATE mail_invite_reissues SET retired_at=0'));
 sql.exec("UPDATE mail_enrollment_invites SET issued_at=unixepoch()-1200,expires_at=unixepoch()-300");
 await assert.rejects(reissueExpiredSetup(db,a));
 assert.throws(()=>sql.prepare('UPDATE mail_enrollment_invites SET invite_hash=?,issued_at=unixepoch(),expires_at=unixepoch()+900').run(original.invite_hash));
 assert.throws(()=>sql.prepare(replace).run(prior));
 const second=await reissueExpiredSetup(db,spec());
 assert.equal(history().length,2);
 assert.equal(history()[0].successor_hash,history()[1].invite_hash);
 assert.equal(sql.prepare('SELECT installation_id FROM mail_enrollment_retired').get().installation_id,prior);
 assert.equal(parseManagedInvitation(JSON.stringify(second),{bootstrapId:setupId,expectedEmail:email}).installationId,setupId);
 const use=invite=>redeemMailEnrollmentInvite(db,{invite,bootstrapToken:token()});
 assert.equal((await use(first.invite)).state,'not-confirmed');
 assert.equal((await use(second.invite)).state,'enrolled');
 assert.equal((await use(second.invite)).state,'not-confirmed');
 assert.equal(sql.prepare('SELECT scope FROM mail_installations').get().scope,'verification');
});
for(const [reason,change] of Object.entries({
 active:"UPDATE mail_enrollment_invites SET issued_at=unixepoch(),expires_at=unixepoch()+900",
 revoked:"UPDATE mail_enrollment_invites SET revoked=1",
 redeemed:"UPDATE mail_enrollment_invites SET redeemed_at=unixepoch()-1200,credential_hash=hex(randomblob(32))",
 disabled:"UPDATE mail_owners SET enabled=0",verified:"UPDATE mail_owners SET verified=1",
 revision:"UPDATE mail_owners SET revision=2",approval:"UPDATE mail_owners SET daily_limit=11",
 email:"UPDATE mail_owners SET email='changed@example.com'",
 installed:"INSERT INTO mail_installations VALUES('other','fixture',1,hex(randomblob(32)),'verification',unixepoch()+900,0)"
})){
 test('reject '+reason+' at the operator and database',async t=>{
  const {db,sql,spec,history,get,setupId,replace}=fixture(t);
  const request=spec();
  sql.exec(change);
  const before=get();
  await assert.rejects(reissueExpiredSetup(db,request));
  assert.throws(()=>sql.prepare(replace).run(setupId));
  assert.deepEqual(get(),before);
  assert.equal(history().length,0);
 });
}
test('fresh setup replacement remains possible after reissue',async t=>{
 const {sql,db,spec,age,setupId,replace,history}=fixture(t);
 await reissueExpiredSetup(db,spec());
 age();
 sql.prepare(replace).run(randomUUID());
 assert.equal(history().length,1);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM mail_enrollment_retired WHERE installation_id=?').get(setupId).n,1);
});
test('lost response resumes only the exact protected package', {skip:process.platform==='win32'},async t=>{
 const {sql,db,get,history,setupId}=fixture(t);
 const dir=mkdtempSync(join(realpathSync(tmpdir()),'ars-reissue-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const args=[ownerId,email,setupId,dir,String(get().issued_at)];
 const run=(action,adapter=db)=>runTrustedOperatorCommand({db:adapter,args:[action,...args,'--reviewed']});
 await assert.rejects(runTrustedOperatorCommand({db,args:['reissue-for-setup',...args]}));
 const lost={prepare:q=>({bind:(...p)=>({first:async()=>{sql.prepare(q).get(...p.map(String));throw Error('lost response')}})})};
 await assert.rejects(run('reissue-for-setup',lost));
 const pending=readFileSync(join(dir,readdirSync(dir)[0]),'utf8');
 await assert.rejects(run('reissue-for-setup'));
 assert.equal((await run('resume-reissue')).state,'ready');
 const [name]=readdirSync(dir);
 assert.match(name,/\.ready\.json$/);
 assert.equal(readFileSync(join(dir,name),'utf8'),pending);
 assert.equal(history().length,1);
});
