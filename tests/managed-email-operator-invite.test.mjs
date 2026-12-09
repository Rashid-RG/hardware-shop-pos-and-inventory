import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {mkdtemp,readFile,stat,rm,chmod,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {createStagingOperatorDatabase,runTrustedInvitation} from '../cloud/mail-relay/operator-invite.mjs';
import {prepareMailEnrollmentInvite,publishPreparedMailEnrollmentInvite,redeemMailEnrollmentInvite} from '../cloud/mail-relay/enrollment.mjs';
const ownerId='owner-1',email='owner@example.com';
function fixture(){
 const sql=new DatabaseSync(':memory:');
 for(const name of ['0001_delivery.sql','0002_verification.sql','0003_enrollment.sql'])sql.exec(readFileSync(new URL('../cloud/mail-relay/migrations/'+name,import.meta.url),'utf8'));
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run(ownerId,email,1,1,0,10);
 let lost=false;
 const db={prepare(query){return {bind(...args){return {async first(){const result=sql.prepare(query).get(...args);if(lost&&query.startsWith('INSERT INTO mail_enrollment_invites')){lost=false;throw Error('lost response');}return result;}};}};}};
 return {sql,db,lose:()=>{lost=true;}};
}
test('prepared invitation reconciles exact unconsumed publication, never replaces a different one',async()=>{
 const f=fixture();try{
  const prepared=prepareMailEnrollmentInvite({ownerId,expectedEmail:email});
  f.lose();
  await assert.rejects(publishPreparedMailEnrollmentInvite(f.db,prepared));
  assert.deepEqual(await publishPreparedMailEnrollmentInvite(f.db,prepared),prepared);
  await assert.rejects(publishPreparedMailEnrollmentInvite(f.db,prepareMailEnrollmentInvite({ownerId,expectedEmail:email})));
  assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_enrollment_invites').get().n,1);
  assert.equal((await redeemMailEnrollmentInvite(f.db,{invite:prepared.invite,bootstrapToken:randomBytes(32).toString('base64url')})).state,'enrolled');
  await assert.rejects(publishPreparedMailEnrollmentInvite(f.db,prepared));
 }finally{f.sql.close();}
});
test('expired, revoked, or changed owner invitations cannot be recovered as ready',async()=>{
 for(const update of ["UPDATE mail_enrollment_invites SET revoked=1","UPDATE mail_owners SET revision=2","UPDATE mail_owners SET enabled=0","UPDATE mail_owners SET email='changed@example.com'","UPDATE mail_owners SET verified=1"]){
  const f=fixture();try{
   const p=prepareMailEnrollmentInvite({ownerId,expectedEmail:email});
   await publishPreparedMailEnrollmentInvite(f.db,p);
   f.sql.exec(update);
   await assert.rejects(publishPreparedMailEnrollmentInvite(f.db,p));
  }finally{f.sql.close();}
 }
 const f=fixture();try{
  const p=prepareMailEnrollmentInvite({ownerId,expectedEmail:email});
  await assert.rejects(publishPreparedMailEnrollmentInvite(f.db,{...p,expiresAt:1}));
  assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_enrollment_invites').get().n,0);
 }finally{f.sql.close();}
});
test('operator adapter is staging-gated, uses fixed endpoint, and does not retry or leak errors',async()=>{
 const args={mode:'staging',accountId:'a'.repeat(32),databaseId:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',apiToken:'fixture-secret'};
 let calls=0;
 const db=createStagingOperatorDatabase({...args,fetchImpl:async(url,options)=>{
  calls++;
  assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+args.accountId+'/d1/database/'+args.databaseId+'/query');
  assert.equal(options.redirect,'error');
  assert.deepEqual(JSON.parse(options.body),{sql:'SELECT ?',params:['123']});
  if(calls===1)return {ok:true,json:async()=>({success:true,result:[{success:true,results:[{value:123}]}]})};
  throw Error(args.apiToken);
 }});
 assert.throws(()=>createStagingOperatorDatabase({...args,mode:'production'}));
 assert.throws(()=>createStagingOperatorDatabase({...args,databaseId:'https://untrusted.example'}));
 assert.deepEqual(await db.prepare('SELECT ?').bind(123).first(),{value:123});
 await assert.rejects(db.prepare('SELECT ?').bind(123).first(),error=>!error.message.includes(args.apiToken));
 assert.equal(calls,2);
});
test('private pending file survives lost response, only exact resume publishes ready file', {skip:process.platform==='win32'},async()=>{
 const f=fixture(),dir=await realpath(await mkdtemp(path.join(tmpdir(),'ars-invite-')));
 try{
  const args={db:f.db,ownerId,email,directory:dir};
  const pending=path.join(dir,ownerId+'.pending.json'),ready=path.join(dir,ownerId+'.ready.json');
  f.lose();
  await assert.rejects(runTrustedInvitation({...args,action:'issue'}));
  const saved=await readFile(pending,'utf8');
  assert.equal((await stat(pending)).mode&0o777,0o600);
  await assert.rejects(stat(ready));
  await assert.rejects(runTrustedInvitation({...args,action:'issue'}));
  await assert.rejects(runTrustedInvitation({...args,email:'other@example.com',action:'resume'}));
  const result=await runTrustedInvitation({...args,action:'resume'});
  assert.equal(result.state,'ready');
  assert.equal(Object.hasOwn(result,'invite'),false);
  assert.equal(await readFile(ready,'utf8'),saved);
  assert.equal((await stat(ready)).mode&0o777,0o600);
  await assert.rejects(stat(pending));
  await assert.rejects(runTrustedInvitation({...args,action:'resume'}));
  assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_enrollment_invites').get().n,1);
 }finally{f.sql.close();await rm(dir,{recursive:true,force:true});}
});
test('nonprivate operator directory rejects issuance before any database write',{skip:process.platform==='win32'},async()=>{
 const f=fixture(),dir=await realpath(await mkdtemp(path.join(tmpdir(),'ars-invite-')));
 try{
  await chmod(dir,0o755);
  await assert.rejects(runTrustedInvitation({db:f.db,action:'issue',ownerId,email,directory:dir}));
  assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_enrollment_invites').get().n,0);
 }finally{f.sql.close();await rm(dir,{recursive:true,force:true});}
});
