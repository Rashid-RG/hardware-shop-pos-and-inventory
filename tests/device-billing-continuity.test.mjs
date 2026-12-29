// Use the actual Express admission middleware with disposable response objects.
// No Windows installation, active business data or cloud service is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {AsyncLocalStorage} from 'node:async_hooks';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import * as admission from '../scripts/mutation-admission-evidence.mjs';
const read=n=>readFileSync(new URL('../'+n,import.meta.url),'utf8');
const source=read('server.ts');
const start=source.indexOf('let writeQueue: Promise<void>');
const end=source.indexOf('// --- API Implementation ---',start);
assert(start>0&&end>start);
const middleware=stripTypeScriptTypes(source.slice(start,end));
const maintain='/admin/cloud-account/maintain',status=maintain.slice(0,-8)+'maintenance-status';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function host(overrides={}){
 const layers=[],events=[],incidents=[];
 const ctx={...admission,app:{use(path,fn){assert.equal(path,'/api');layers.push(fn);}},
  requestScope:new AsyncLocalStorage(),process:{platform:'win32'},testServiceBuild:true,
  mutationAdmission:admission.createMutationAdmissionTracker(),desktopCheckpoint:{},
  databaseWriteHealthy:true,writerHeartbeatRetrying:false,shutdownRequested:false,
  writerActivityEpoch:0,pendingMutationRequests:0,registeredDesktopNeedsWriterCheck:()=>false,
  driveWizardRequest:()=>false,beginDesktopActivity:kind=>{events.push(kind);return ok=>events.push(ok);},
  recordWriterLoss:(_,reason)=>incidents.push(reason),runtimePaths:{root:'fixture'},console:{error(){}},...overrides};
 runInNewContext(middleware,ctx);
 assert.equal(layers.length,3);
 function request(path,method='POST',work=()=>{}){
  const req={path,method},r=Object.assign(new EventEmitter(),{req,statusCode:200,writableFinished:false,
   status(n){this.statusCode=n;return this;},set(){return this;},json(){this.finish();},
   drop(){this.destroyed=true;this.emit('close');},
   finish(){this.writableFinished=this.writableEnded=true;this.emit('finish');this.emit('close');}});
  let i=0;
  const next=error=>{
   if(error)throw error;
   if(i<layers.length)return layers[i++](req,r,next);
   r.entered=true;r.readOnly=admission.desktopReadScopeActive();
   r.writeScope=!!ctx.requestScope.getStore();
   r.work=work(r);
  };
  next();return r;
 }
 return {request,events,incidents,ctx};
}
test('maintenance delays, network disconnect and wake do not serialize a sale or latch a false hold',async()=>{
 const {request,events,incidents,ctx}=host();
 let resume;
 const broker=new Promise(resolve=>{resume=resolve;});
 const background=request(maintain,'POST',async()=>{await broker;assert(admission.desktopReadScopeActive());});
 assert(background.entered&&background.readOnly&&!background.writeScope);
 assert.equal(ctx.pendingMutationRequests,0);
 const sale=request('/transactions'),payment=request('/customers/id/credit-payment');
 await tick();
 assert(sale.entered&&sale.writeScope&&!sale.readOnly);assert(!payment.entered);
 background.drop();
 assert.equal(ctx.pendingMutationRequests,2);
 assert(!payment.entered);
 sale.finish();await tick();assert(payment.entered&&!payment.readOnly);
 payment.finish();resume();await background.work;
 assert.deepEqual(incidents,[]);assert.equal(ctx.pendingMutationRequests,0);
 assert.deepEqual(events,['request',true,'request',true]);
 assert(ctx.databaseWriteHealthy);
});
test('both phases of device polling tolerate lost responses and service errors',async()=>{
 for(const [path,method] of [[status,'GET'],[maintain,'POST']]){
  const {request,events,incidents}=host();
  const poll=request(path,method);assert(poll.readOnly);poll.drop();
  request(path,method).status(503).finish();
  const bill=request('/transactions');await tick();assert(bill.entered);bill.finish();
  assert.deepEqual(incidents,[]);assert.deepEqual(events,['request',true]);
 }
});
test('only exact Windows TEST renewal gets isolated, never setup, authorization, recovery, sales or payments',async()=>{
 for(const [path,method='POST',opts={}] of [[maintain+'/',undefined],[maintain+'-other'],[maintain,'PUT'],[maintain,'PATCH'],
  ['/admin/cloud-account/%6daintain'],['/admin/cloud-account/register-phone'],['/admin/cloud-account/setup'],
  ['/admin/cloud-account/revoke'],['/admin/cloud-account/approve'],['/admin/cloud-account/recover-registered'],
  ['/backup/cloud-run'],['/transactions'],['/customers/id/credit-payment'],['/stock/adjust'],[status],
  [maintain,'POST',{process:{platform:'linux'}}],[maintain,'POST',{testServiceBuild:false}]]){
  const {request,incidents}=host(opts),r=request(path,method);
  await tick();assert(r.entered&&!r.readOnly,path);r.drop();
  assert.deepEqual(incidents,['interrupted-write'],path);
  assert.equal(request('/transactions').statusCode,503);
 }
 assert.throws(()=>admission.withDeviceMaintenanceScope('POST','/transactions',()=>{}));
});
test('existing shutdown, connection and writer gates reject background access',()=>{
 for(const blocked of [{databaseWriteHealthy:false},{writerHeartbeatRetrying:true},{shutdownRequested:true}]){
  const r=host(blocked).request(maintain);
  assert.equal(r.statusCode,503);assert(!r.entered);
 }
 assert.match(source,/app\.post\('\/api\/admin\/cloud-account\/:action',requireRole\(\['Super Admin'\]\),requireBusinessEmailOwner,accountBrokerLimiter/);
 assert(source.indexOf("app.use('/api', requireAuth);")>end);
 assert(source.indexOf("app.use('/api', requireAuth);")<source.indexOf("app.post('/api/admin/cloud-account/:action'"));
});
test('real transaction fence forces renewal queries read-only, then releases that mode on reuse',async()=>{
 const code=stripTypeScriptTypes(read('backend/transactionFence.ts'));
 const {installTransactionFence}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 const pool=new EventEmitter(),sql=[];
 const client={async query(q){sql.push(q);return {command:q.split(' ')[0]};}};
 pool.connect=async()=>{client.release=()=>{};return client;};
 const ok=async()=>{};
 installTransactionFence(pool,ok,ok,ok,undefined,undefined,admission.desktopReadScopeActive);
 pool.emit('connect',client);
 const r=host().request(maintain,'POST',()=>pool.query('SELECT 1'));
 await r.work;await pool.query('SELECT 2');
 assert.deepEqual(sql,['BEGIN READ ONLY','SELECT 1','COMMIT','BEGIN','SELECT 2','COMMIT']);
});
