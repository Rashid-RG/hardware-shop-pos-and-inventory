import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import bcrypt from 'bcryptjs';
import {dellOwnerLogin} from '../scripts/dell-owner-login.mjs';
import {verifyDellOperator,verifyOfflineRecoveryOperator} from '../scripts/writer-loss-offline-auth.mjs';

const account={email:'owner@example.invalid',password:' test-ä#1 '};
const expected={database:'hardware_pos_ars',databaseOid:'21',systemIdentifier:'12'};
const hash=s=>createHash('sha256').update(s).digest('hex');
async function fixture(){
 const row={id:'test',email:account.email,role:'Super Admin',password_hash:await bcrypt.hash(account.password,4),revision:'r'};
 const calls=[];
 const db={rows:[row],query:async(sql,args)=>{
  calls.push(sql);
  if(sql.includes('pg_control_system'))return {rows:[{database:expected.database,database_oid:'21',system_identifier:'12',read_only:true,snapshot:true}]};
  if(sql.includes('FROM users')){
   assert.deepEqual(args,[account.email]);
   if(db.error)throw Error(account.email);
   return {rows:db.rows};
  }
  if(sql==='ROLLBACK'&&db.rollbackError)throw Error(account.password);
  return {rows:[]};
 }};
 const auth=await verifyOfflineRecoveryOperator(db,expected,{},account);
 const request={operatorIdDigest:hash(auth.operator.id),operatorRevisionDigest:hash(auth.operator.revisionDigest)};
 calls.length=0;
 return {row,db,auth,calls,request,check:credential=>verifyDellOperator(db,expected,{},credential,request)};
}
test('R4 uses the device email, closes first transaction before manual correction and keeps the original operator',async()=>{
 const {auth,check,calls}=await fixture();
 const entries=[];
 const result=await dellOwnerLogin(account.email,{password:async correction=>{
  entries.push(correction);
  if(correction)assert.equal(calls.at(-1),'ROLLBACK');
  return correction?account.password:account.password.trim();
 }},check);
 assert.deepEqual(entries,[false,true]);
 assert.deepEqual(result.auth,auth);
 assert.deepEqual(result.credential,account);
 assert.equal(result.auth.recoveryAllowed,false);
 assert.equal(calls.filter(sql=>sql==='ROLLBACK').length,2);
 assert.equal(calls[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
});
test('R4 gives one generic login failure, never accepts a missing, duplicate or restricted account',async()=>{
 const {check,db,row}=await fixture();
 for(const rows of [[],[row,row],[{...row,role:'Cashier'}],[{...row,password_hash:'invalid'}],[row]]){
  db.rows=rows;
  let n=0;
  await assert.rejects(dellOwnerLogin(account.email,{password:async()=>{n++;return rows[0]===row&&rows.length===1?'incorrect':account.password;}},check),{reviewCode:'ADMIN-LOGIN'});
  assert.equal(n,2);
 }
});
test('R4 denies database, query, policy, input or request problems without re-prompt or sensitive output',async()=>{
 const {db,row,request,check}=await fixture();
 for(const [code,verify] of [
  ['ADMIN-SCOPE',c=>verifyDellOperator(db,expected,{SUPER_ADMIN_ALLOWED_SHOPS:'a'},c,request)],
  ['ADMIN-DATABASE',c=>verifyDellOperator(db,{...expected,databaseOid:'9'},{},c,request)],
  ['ADMIN-INPUT',c=>check({...c,password:'ä'.repeat(37)})],
  ['ADMIN-QUERY',async c=>{db.error=true;try{return await check(c);}finally{db.error=false;}}],
  ['ADMIN-QUERY',async c=>{db.rollbackError=true;try{return await check({...c,password:'wrong'});}finally{db.rollbackError=false;}}],
  ['ADMIN-REQUEST',c=>verifyDellOperator(db,expected,{},c,{...request,operatorIdDigest:hash('different')})],
  ['ADMIN-REQUEST',c=>{row.revision='changed';return check(c);}]
 ]){
  let n=0;
  await assert.rejects(dellOwnerLogin(account.email,{password:async()=>{n++;return account.password;}},verify),{reviewCode:code,message:'Local check stopped.'});
  assert.equal(n,1);
 }
});
test('R4 stops on cancellation before opening a SQL client or on missing device email',async()=>{
 const ui={password:async()=>{throw Object.assign(Error(),{reviewCode:'CANCELLED'});}};
 await assert.rejects(dellOwnerLogin('',ui,assert.fail),{reviewCode:'DEVICE'});
 await assert.rejects(dellOwnerLogin(account.email,ui,assert.fail),{reviewCode:'CANCELLED'});
});
