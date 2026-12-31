import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {transactionRoutes,transactionRoute} from '../scripts/desktop-transaction-routes.mjs';
import {operationProof,inspectOperation,writeReceipt} from '../scripts/desktop-transaction-receipt.mjs';
import {createReplyStore,beginDatabaseCommand} from '../scripts/desktop-transaction-recovery.mjs';
import {createDesktopSessionCheckpoint,checkpointName} from '../scripts/windows-desktop-session-checkpoint.mjs';
import {createDesktopCommitEvidence} from '../scripts/windows-desktop-commit-evidence.mjs';
import {createMutationAdmissionTracker,bindAdmittedDesktopResponse} from '../scripts/mutation-admission-evidence.mjs';
import {watchApiWrites} from '../src/utils/pendingWrites.mjs';

const input={route:'POST /manual-expenses',actor:'staff@example.invalid',shop:'main',body:{amount:42},path:'/api/manual-expenses'};
const digest='a'.repeat(64);
const proof={...operationProof(input),xid:'4294967311'};
const committed={status:'committed',request_digest:proof.fingerprint,checkpoint_digest:digest,transaction_id:proof.xid,origin:'15'};
const missing={status:'aborted',request_digest:null,checkpoint_digest:null,transaction_id:null,origin:null};
const inspect=(row,p=proof)=>inspectOperation({query:async()=>({rows:[row]})},p,digest);

test('every registered operation matches its exact route and method',()=>{
 const server=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 assert.equal(new Set(transactionRoutes).size,transactionRoutes.length);
 for(const key of transactionRoutes){
  const [method,route]=key.split(' ');
  assert.ok(server.includes("app."+method.toLowerCase()+"('/api"+route.replace('/:invoice/record','/:invoice/:action')+"'"),key);
  const actual=route.replace(/:\w+/g,'sample-1');
  assert.equal(transactionRoute(method,actual),key);
  assert.equal(transactionRoute('GET',actual),undefined);
  assert.equal(transactionRoute(method,actual+'/unknown'),undefined);
 }
 for(const route of ['/auth/login','/backup','/customers/c/email-preferences','/item-returns/x/review','/transactions/../refund','/transactions/a%2Fb/refund','/ars/payroll/proposals/x/calculate','/transactions/1/print']){
  assert.equal(transactionRoute('POST',route),undefined);
 }
});

test('transaction id, actual inserting xid, fingerprint and checkpoint must agree',async()=>{
 assert.equal((await inspect(committed)).state,'committed');
 assert.equal((await inspect(missing)).state,'aborted');
 assert.equal((await inspect({...missing,status:null},{...proof,xid:null})).state,'before-commit');
 for(const row of [{...missing,status:'committed'},{...missing,status:'in progress'},{...missing,status:null},
    ...Object.keys(committed).map(k=>({...committed,[k]:'wrong'}))]){
  await assert.rejects(inspect(row),/unresolved/);
 }
 await assert.rejects(writeReceipt(async()=>({rowCount:0}),proof,digest),/unavailable/);
 await assert.rejects(inspect(committed,{...proof,route:'POST /admin'}),/Invalid/);
});

test('reply retrieval requires the authenticated session, shop and original delivery id',()=>{
 const replies=createReplyStore(),id=randomUUID(),save=replies.reserve(id,'s','a');
 assert.throws(()=>replies.reserve(id,'s','a'));
 assert.equal(replies.get(id,'s','a'),undefined);
 save(201,Buffer.from('{}'));
 for(const args of [[id,'other','a'],[id,'s','b'],[randomUUID(),'s','a']])assert.equal(replies.get(...args),undefined);
 assert.equal(replies.get(id,'s','a').status,201);
});

for(const mode of ['verified','aborted','wrong receipt','wrong writer','unbalanced','overlap','retained intent','rejection']){
 test('dropped response with '+mode,async t=>{
  const control=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'ars-command-')));
  t.after(()=>fs.rmSync(control,{recursive:true,force:true}));
  const identity={pid:process.pid,pipe:'ars-pos-'+randomUUID().replaceAll('-',''),databaseBindingDigest:digest,
   database:{database:'hardware_pos_ars',databaseOid:'123',systemIdentifier:'54321'}};
  const file=path.join(control,checkpointName(identity.pipe));
  const checkpoint=createDesktopSessionCheckpoint({file,identity,mayIdle:()=>true});
  checkpoint.startupFinished();
  const owner={open:true},response=Object.assign(new EventEmitter(),{end(){},json(body){this.end(JSON.stringify(body));},statusCode:201,getHeader:()=> 'application/json'});
  const admission=createMutationAdmissionTracker();
  admission.queued(response);
  bindAdmittedDesktopResponse(response,admission,category=>checkpoint.enter(category));
  admission.admitted(response);
  let payload,row,checks=0;
  const client={query:async sql=>({rows:[sql.includes('pg_xact_status')?row:{n:mode==='unbalanced'?'1':'0'}]})};
  const verify=async work=>{checks++;return work(client);};
  const command=beginDatabaseCommand({input,checkpoint,owner,response,admission,verify,
   healthy:()=>mode!=='wrong writer',checking:()=>{},remember:(_code,bytes)=>{payload=bytes;}});
  const evidence=createDesktopCommitEvidence({control,identity,currentCommand:()=>command});
  const release=checkpoint.enter('database',owner);
  const finishRead=checkpoint.enter('database',undefined,mode!=='overlap');
  const result=new Promise(resolve=>admission.onInterruptedResponse(response,resolve));
  response.emit('close');
  if(mode!=='rejection'){
   const ack=await evidence.prepare(async(sql,args)=>{
    if(!args)return {rows:[{xid:proof.xid}]};
    const [id,request_digest,checkpoint_digest,transaction_id]=args;
    row={...committed,request_digest,checkpoint_digest,transaction_id};
    if(mode==='wrong receipt')row.origin='16';
    return {rowCount:1,rows:[{operation_id:id}]};
   });
   if(mode==='verified'){
    assert.equal(await ack.verifyLostCommit(),true);
    assert.equal(JSON.parse(fs.readFileSync(file)).operation.xid,proof.xid);
   }
   if(mode==='aborted'){
    row=missing;
    assert.equal(await ack.verifyLostCommit(),'aborted');
    assert.throws(ack);
   }else if(mode!=='retained intent')ack();
  }else response.statusCode=409;
  finishRead();release();response.json({});
  const ok=await result;
  assert.equal(ok,['verified','aborted','rejection'].includes(mode));
  assert.equal(!!checkpoint.peekSettledCheckpoint(),ok);
  assert.equal(!!payload,['verified','aborted'].includes(mode));
  if(mode==='aborted'){
   assert.equal(response.statusCode,409);
   assert.equal(JSON.parse(payload).code,'TRANSACTION_ROLLED_BACK');
  }
  if(mode==='verified')assert.equal(checks,2);
 });
}

test('desktop uses a scoped GET after a lost payment reply and keeps the submission busy',async()=>{
 const calls=[];
 const target={location:new URL('http://127.0.0.1:3000/'),crypto:{randomUUID},fetch:async(url,init)=>{
  calls.push([url,init]);
  if(calls.length===1)throw Error('Connection closed');
  return Response.json({id:'saved'},{status:201,headers:{'X-ARS-Delivery':calls[0][1].headers.get('X-ARS-Delivery')}});
 }};
 const guard=watchApiWrites(target);
 const pending=target.fetch('/api/customers/1/credit-payment',{method:'POST',headers:{Authorization:'Bearer session','X-Shop-Id':'one'},body:'{}'});
 assert.equal(guard.busy(),true);
 assert.deepEqual(await (await pending).json(),{id:'saved'});
 assert.equal(guard.busy(),false);
 assert.deepEqual(calls.map(([url,o])=>[url,o.method]),[['/api/customers/1/credit-payment','POST'],['/api/desktop-operation-result','GET']]);
 assert.equal(calls[1][1].headers.get('X-Shop-Id'),'one');
 assert.equal(calls[1][1].body,undefined);
 guard.dispose();
});
