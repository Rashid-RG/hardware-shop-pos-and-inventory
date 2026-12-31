import test from 'node:test';
import assert from 'node:assert/strict';
import {createMutationAdmissionTracker,bindAdmittedDesktopResponse,isAuditedDesktopReadRequest,desktopReadOnlyRoutes,withAuditedDesktopReadScope,desktopReadScopeActive} from '../scripts/mutation-admission-evidence.mjs';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
test('explicit pre-admission refusal does not fault the checkpoint',()=>{
 const t=createMutationAdmissionTracker(),r={statusCode:503};
 t.queued(r);t.refused(r);
 assert.equal(t.neverAdmitted(r),true);
 assert.equal(t.responseSettled(r,true),true);
 assert.equal(t.responseSettled(r,false),true);
});
test('cancelled queued request cannot be an interrupted executed mutation',()=>{
 const t=createMutationAdmissionTracker(),r={statusCode:200};
 t.queued(r);assert.equal(t.neverAdmitted(r),true);assert.equal(t.responseSettled(r,false),true);
});
test('admitted request with dropped response or server error remains uncertain',()=>{
 const t=createMutationAdmissionTracker(),r={statusCode:503};
 t.queued(r);t.admitted(r);
 assert.equal(t.neverAdmitted(r),false);
 assert.equal(t.responseSettled(r,false),false);
 assert.equal(t.responseSettled(r,true),false);
 assert.throws(()=>t.refused(r));
});
test('unknown requests are not presumed safe from a closed connection',()=>{
 const t=createMutationAdmissionTracker(),r={statusCode:503};
 assert.equal(t.neverAdmitted(r),false);
 assert.equal(t.responseSettled(r,false),false);
 assert.equal(t.responseSettled(r,true),false);
});
test('queue exceptions remain uncertain even when response finishes',()=>{
 const t=createMutationAdmissionTracker(),r={statusCode:200};
 t.queued(r);t.uncertain(r);
 assert.equal(t.neverAdmitted(r),false);
 assert.equal(t.responseSettled(r,true),false);
 assert.equal(t.responseSettled(r,false),false);
});
test('ordinary completed operations retain original success criteria',()=>{
 const t=createMutationAdmissionTracker(),r={statusCode:200};
 t.queued(r);t.admitted(r);assert.equal(t.responseSettled(r,true),true);
 assert.throws(()=>t.queued(r));
 r.statusCode=500;assert.equal(t.responseSettled(r,true),false);
});

test('queued or rejected requests do not start durable activity; admitted responses do',()=>{
 const tracker=createMutationAdmissionTracker();
 const calls=[];
 const begin=()=>{calls.push('busy');return ok=>calls.push(ok?'settled':'uncertain');};
 const abandoned=Object.assign(new EventEmitter(),{destroyed:true,statusCode:200});
 tracker.queued(abandoned);
 assert.throws(()=>bindAdmittedDesktopResponse(abandoned,tracker,begin),/unavailable/);
 assert.deepEqual(calls,[]);
 const r=Object.assign(new EventEmitter(),{statusCode:200,writableFinished:false});
 tracker.queued(r);
 assert.deepEqual(calls,[]);
 bindAdmittedDesktopResponse(r,tracker,begin);
 tracker.admitted(r);
 assert.deepEqual(calls,['busy']);
 r.emit('close');
 assert.deepEqual(calls,['busy','uncertain']);
});
test('non-queued routes remain conservatively tracked and completed routes settle',()=>{
 const tracker=createMutationAdmissionTracker(),calls=[];
 const begin=()=>{calls.push('busy');return ok=>calls.push(ok);};
 const r=Object.assign(new EventEmitter(),{statusCode:503,writableFinished:true});
 bindAdmittedDesktopResponse(r,tracker,begin);r.emit('finish');r.emit('close');
 assert.deepEqual(calls,['busy',false]);
 const q=Object.assign(new EventEmitter(),{statusCode:200,writableFinished:true});
 tracker.queued(q);bindAdmittedDesktopResponse(q,tracker,begin);tracker.admitted(q);
 q.emit('finish');q.emit('close');
 assert.deepEqual(calls,['busy',false,'busy',true]);
});
test('durable request admission occurs after body parsing and the write queue checks',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const parser=s.indexOf('app.use(express.json(');
 const queue=s.indexOf('mutationAdmission.queued(res)');
 const gate=s.indexOf('bindAdmittedDesktopResponse(res,mutationAdmission,beginDesktopActivity)',queue);
 assert.ok(parser>0&&queue>parser&&gate>queue);
 assert.ok(s.indexOf('mutationAdmission.admitted(res)',gate)>gate);
 assert.ok(!s.slice(s.indexOf('const mutationAdmission='),parser).includes('beginDesktopActivity()'));
 assert.match(s,/installTransactionFence\(pool, assertWriterBeforeCommit, acquireTransactionFence, verifyTransactionFenceOwnership,beginDesktopActivity,\s*async query=>desktopCommitEvidence\?\.prepare\(query\),desktopReadScopeActive\)/);
});


test('only exact audited read routes omit HTTP response uncertainty; mutations and unknown GETs stay protected',()=>{
 for(const p of ['/auth/setup-status','/desktop-update/status','/desktop-update/details','/invoice-draft','/db','/settings','/auth/recovery-status','/financial-accounts','/admin/email-recovery','/admin/offline-recovery','/backup/daily-local-status','/backup/drive-health']){
  assert.equal(isAuditedDesktopReadRequest('GET',p),true);
  for(const method of ['POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])assert.equal(isAuditedDesktopReadRequest(method,p),false);
  for(const other of [p+'/',p+'/extra',p.toUpperCase()])assert.equal(isAuditedDesktopReadRequest('GET',other),false);
 }
 for(const p of ['/db/reset','/sales','/auth/login','/desktop-update/check','/desktop-update/download','/desktop-update/prepare','/backup/cloud-quota','/backup/cloud-setup'])assert.equal(isAuditedDesktopReadRequest('GET',p),false);
});
test('audited response omission occurs after health admission and does not bypass the database fence',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const gate=s.indexOf('if(isAuditedDesktopReadRequest(req.method,req.path)){');
 assert.ok(gate>s.indexOf('if (shutdownRequested) return res.status(503).json'));
 assert.ok(gate<s.indexOf('bindAdmittedDesktopResponse(res,mutationAdmission,beginDesktopActivity)',gate));
 assert.ok(gate<s.indexOf('mutationAdmission.queued(res)',gate));
 assert.match(s,/installTransactionFence\(pool, assertWriterBeforeCommit, acquireTransactionFence, verifyTransactionFenceOwnership,beginDesktopActivity,\s*async query=>desktopCommitEvidence\?\.prepare\(query\),desktopReadScopeActive\)/);
});

test('audited POS hydration and recovery status are read-only while business mutations remain tracked',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 for(const route of ['/db','/settings','/auth/recovery-status']){
  const start=s.indexOf("app.get('/api"+route+"',");
  const end=s.indexOf('\n});',start);
  assert.ok(start>0&&end>start);
  const handler=s.slice(start,end);
  assert.match(handler,/res\.json\(/);
  assert.doesNotMatch(handler,/saveDb\(|pool\.query\(|pool\.connect\(|\.push\(|\.splice\(|writeFile|unlink|sendMail|db\s*=/);
  assert.equal(isAuditedDesktopReadRequest('GET',route),true);
  assert.equal(isAuditedDesktopReadRequest('PUT',route),false);
  assert.equal(isAuditedDesktopReadRequest('POST',route),false);
 }
 const tracker=createMutationAdmissionTracker(),events=[];
 for(const route of ['/db','/settings','/auth/recovery-status','/db/reset']){
  const response=Object.assign(new EventEmitter(),{statusCode:503,writableFinished:false});
  if(!isAuditedDesktopReadRequest('GET',route))bindAdmittedDesktopResponse(response,tracker,()=>{events.push(route);return ok=>events.push(ok);});
  response.emit('close');
 }
 assert.deepEqual(events,['/db/reset',false]);
});

test('audited financial lookup and status reads have no business mutation; neighboring writes remain tracked',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 for(const route of ['/financial-accounts','/admin/email-recovery','/admin/offline-recovery','/backup/daily-local-status']){
  const start=s.indexOf("app.get('/api"+route+"',");
  const end=s.indexOf('\n});',start);
  assert.ok(start>0&&end>start,route);
  const handler=s.slice(start,end);
  assert.match(handler,/res\.json\(/);
  assert.doesNotMatch(handler,/INSERT INTO|UPDATE\s+\w+\s+SET|DELETE FROM|saveDb\(|writeFile|unlink|sendMail/);
  assert.equal(isAuditedDesktopReadRequest('GET',route),true);
  assert.equal(isAuditedDesktopReadRequest('POST',route),false);
 }
 const f=readFileSync(new URL('../backend/financialAccounts.ts',import.meta.url),'utf8');
 const read=f.slice(f.indexOf('export async function listFinancialAccounts'),f.indexOf('export async function createFinancialAccount'));
 assert.match(read,/SELECT a\.id,a\.name/);
 assert.doesNotMatch(read,/INSERT INTO|UPDATE\s+\w+\s+SET|DELETE FROM/);
 const tracker=createMutationAdmissionTracker(),events=[];
 for(const [method,route] of [['GET','/financial-accounts'],['GET','/admin/offline-recovery'],['POST','/financial-accounts'],['GET','/unknown']]){
  const response=Object.assign(new EventEmitter(),{statusCode:503,writableFinished:false});
  if(!isAuditedDesktopReadRequest(method,route))bindAdmittedDesktopResponse(response,tracker,()=>{events.push(method+' '+route);return ok=>events.push(ok);});
  response.emit('close');
 }
 assert.deepEqual(events,['POST /financial-accounts',false,'GET /unknown',false]);
});
test('uncertain request diagnostic includes only method, registered template and response outcome',()=>{
 const tracker=createMutationAdmissionTracker(),events=[];
 const response=Object.assign(new EventEmitter(),{statusCode:503,writableFinished:false,req:{method:'PUT',route:{path:'/api/transactions/:id'},originalUrl:'/api/transactions/private-id?secret=secret',body:{password:'private'},headers:{authorization:'private'}}});
 tracker.queued(response);bindAdmittedDesktopResponse(response,tracker,()=> (ok,evidence)=>events.push({ok,evidence}));tracker.admitted(response);
 response.emit('close');
 assert.deepEqual(events,[{ok:false,evidence:{method:'PUT',route:'/api/transactions/:id',finished:false,statusCode:503}}]);
 const unknown=Object.assign(new EventEmitter(),{statusCode:500,writableFinished:true,req:{method:'GET',originalUrl:'/api/private-secret?token=private'}});
 bindAdmittedDesktopResponse(unknown,tracker,()=> (ok,evidence)=>events.push({ok,evidence}));
 unknown.emit('finish');
 assert.deepEqual(events[1],{ok:false,evidence:{method:'GET',route:'unresolved-route',finished:true,statusCode:500}});
});

 test('backup health response cancellation or failure does not fault business settlement',()=>{
 const tracker=createMutationAdmissionTracker(),events=[];
 for(const [method,route] of [['GET','/backup/drive-health'],['PUT','/invoice-draft'],['POST','/transactions'],['GET','/backup/drive-recovery-inspection'],['GET','/backup/cloud-quota']]){
  for(const finished of [false,true]){
   const response=Object.assign(new EventEmitter(),{statusCode:503,writableFinished:finished});
   if(!isAuditedDesktopReadRequest(method,route))bindAdmittedDesktopResponse(response,tracker,()=>ok=>events.push([method,route,ok]));
   response.emit(finished?'finish':'close');
  }
 }
 assert.deepEqual(events,[['PUT','/invoice-draft',false],['PUT','/invoice-draft',false],['POST','/transactions',false],['POST','/transactions',false],['GET','/backup/cloud-quota',false],['GET','/backup/cloud-quota',false]]);
});

test('acknowledged owner OTP transaction with failed mail delivery settles only its completed 502 response',()=>{
 const t=createMutationAdmissionTracker(),events=[];
 const r=Object.assign(new EventEmitter(),{statusCode:502,writableFinished:true,req:{method:'POST',route:{path:'/api/admin/business-email/request'}}});
 t.queued(r);bindAdmittedDesktopResponse(r,t,()=>ok=>events.push(ok));t.admitted(r);
 assert.equal(t.responseSettled(r,true),false);
 assert.equal(t.confirmOwnerOtpDeliveryFailure(r),true);
 assert.equal(t.neverAdmitted(r),false);
 assert.equal(t.responseSettled(r,false),false);
 r.emit('finish');r.emit('close');
 assert.deepEqual(events,[true]);
 r.statusCode=503;assert.equal(t.responseSettled(r,true),false);
 t.uncertain(r);r.statusCode=502;assert.equal(t.responseSettled(r,true),false);
});
test('owner OTP exception cannot settle other routes, pre-admission, unknown or uncertain operations',()=>{
 for(const [method,route,status,state,destroyed] of [
  ['POST','/api/transactions',502,'admitted',false],
  ['POST','/api/admin/business-email/verify',502,'admitted',false],
  ['POST','/api/admin/business-email/request',503,'admitted',false],
  ['POST','/api/admin/business-email/request',502,'queued',false],
  ['POST','/api/admin/business-email/request',502,'uncertain',false],
  ['POST','/api/admin/business-email/request',502,'unknown',false],
  ['POST','/api/admin/business-email/request',502,'admitted',true]
 ]){
  const t=createMutationAdmissionTracker(),r={statusCode:status,destroyed,req:{method,route:{path:route}}};
  if(state!=='unknown')t.queued(r);
  if(state==='admitted')t.admitted(r);
  if(state==='uncertain')t.uncertain(r);
  assert.equal(t.confirmOwnerOtpDeliveryFailure(r),false);
  assert.equal(t.responseSettled(r,true),false);
 }
});
test('only the post-commit owner OTP SMTP failure marks the response; commit errors remain protected',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const route=s.slice(s.indexOf("app.post('/api/admin/business-email/request'"),s.indexOf("app.post('/api/admin/business-email/verify'"));
 const commit=route.indexOf("await client.query('COMMIT')");
 const release=route.indexOf('finally{client?.release();}');
 const send=route.indexOf('await transport.sendMail(');
 const handled=route.indexOf('mutationAdmission.confirmOwnerOtpDeliveryFailure(res)');
 assert.ok(commit>0&&release>commit&&send>release&&handled>send);
 assert.match(route,/return res.status\(503\).json\(\{error:'Verification could not be prepared.'/);
 assert.match(route,/res.status\(502\);\s*mutationAdmission.confirmOwnerOtpDeliveryFailure\(res\);\s*return res.json/);
 assert.equal(s.split('mutationAdmission.confirmOwnerOtpDeliveryFailure(res)').length-1,1);
});

test('failed Brevo setup test settles only the completed explicit pre-persistence 502',()=>{
 for(const route of ['/api/admin/email-recovery','/api/admin/business-email/request','/api/transactions']){
  const t=createMutationAdmissionTracker(),r={statusCode:502,req:{method:'POST',route:{path:route}}};
  t.queued(r);t.admitted(r);
  assert.equal(t.confirmEmailSetupTestFailure(r),route==='/api/admin/email-recovery');
  assert.equal(t.responseSettled(r,true),route==='/api/admin/email-recovery');
  assert.equal(t.responseSettled(r,false),false);
  t.uncertain(r);assert.equal(t.responseSettled(r,true),false);
 }
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const route=s.slice(s.indexOf("app.post('/api/admin/email-recovery'"),s.indexOf("app.get('/api/admin/business-email'"));
 const verified=route.indexOf('await transport.verify()');
 const mark=route.indexOf('mutationAdmission.confirmEmailSetupTestFailure(res)');
 const persist=route.indexOf('fs.writeFileSync(localRecoveryFile');
 assert.ok(verified>0&&mark>verified&&persist>mark);
 assert.equal(s.split('mutationAdmission.confirmEmailSetupTestFailure(res)').length-1,1);
});

function registeredGets(){
 const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const routes=[];
 for(const match of source.matchAll(/\bapp\.get\s*\(\s*/g)){
   const args=source.slice(match.index+match[0].length);
   if(args.startsWith("'*',"))continue;
   const paths=args.match(/^(?:\[[^\]]+\]|['"`][^'"`]+['"`])(?=\s*,)/)?.[0];
   assert.ok(paths,'Review dynamic GET registration: '+args.slice(0,80));
   const list=paths.startsWith('[')?paths.slice(1,-1).split(','):[paths];
   for(const literal of list){
     const path=literal.trim().match(/^['"`]\/api(\/[a-zA-Z0-9_.:/-]+)['"`]$/)?.[1];
     assert.ok(path,literal);
     routes.push(path);
   }
 }
 return routes;
}

test('all audited business lookup templates are registered routes; unknown or ambiguous requests stay protected',()=>{
 const registered=new Set(registeredGets());
 for(const template of desktopReadOnlyRoutes){
  assert.ok(registered.has(template),template);
  const path=template.replace(/:[A-Za-z0-9_]+/g,'fixture-id');
  assert.equal(isAuditedDesktopReadRequest('GET',path),true,path);
  for(const method of ['POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])assert.equal(isAuditedDesktopReadRequest(method,path),false,path);
 }
 for(const path of ['/customer-return-history/','/customer-return-history/extra','/customers/abc%2Fdef/email-preferences','/customers/../email-preferences','/customers//email-preferences','/unknown','/transactions/x/mixed-refund-preview','/backup/local-package','/backup/cloud-quota'])assert.equal(isAuditedDesktopReadRequest('GET',path),false,path);
});
test('completed 503 and cancelled responses from business lookups never latch a request fault; all mutations still do',()=>{
 const calls=[];
 const t=createMutationAdmissionTracker();
 const routes=['/customer-return-history','/customers/cust-fixture/email-preferences','/receivable-aging','/inventory-valuation','/supplier-payable-aging','/ars/payroll/policies','/ledger/accounts','/admin/business-email','/backup/storage-health'];
 for(const route of routes)for(const finished of [true,false]){
  const r=Object.assign(new EventEmitter(),{statusCode:503,writableFinished:finished});
  for(const method of ['GET','POST','PUT','PATCH','DELETE']){
   if(!isAuditedDesktopReadRequest(method,route)){
    const m=Object.assign(new EventEmitter(),{statusCode:503,writableFinished:finished});
    t.queued(m);bindAdmittedDesktopResponse(m,t,()=>ok=>calls.push([method,route,ok]));t.admitted(m);
    m.emit(finished?'finish':'close');
   }else r.emit(finished?'finish':'close');
  }
 }
 assert.equal(calls.length,routes.length*2*4);
 assert.ok(calls.every(([method,,ok])=>method!=='GET'&&ok===false));
});
test('database read scope is server-owned and does not leak to concurrent mutations',async()=>{
 assert.equal(desktopReadScopeActive(),false);
 let release;const wait=new Promise(resolve=>{release=resolve;});
 const inside=withAuditedDesktopReadScope('GET','/customer-return-history',async()=>{
  assert.equal(desktopReadScopeActive(),true);
  await wait;
  assert.equal(desktopReadScopeActive(),true);
 });
 assert.equal(desktopReadScopeActive(),false);
 assert.throws(()=>withAuditedDesktopReadScope('POST','/customer-return-history',()=>{}),/Unaudited/);
 assert.throws(()=>withAuditedDesktopReadScope('GET','/unknown',()=>{}),/Unaudited/);
 release();await inside;
 assert.equal(desktopReadScopeActive(),false);
});

test('completed authentication lookup refusal settles an otherwise unexecuted mutation, but not a dropped or uncertain operation',()=>{
 const t=createMutationAdmissionTracker(),r={statusCode:503};
 t.queued(r);t.admitted(r);
 assert.equal(t.responseSettled(r,true),false);
 assert.equal(t.confirmAuthenticationLookupRefusal(r),true);
 assert.equal(t.responseSettled(r,true),true);
 assert.equal(t.responseSettled(r,false),false);
 t.uncertain(r);
 assert.equal(t.confirmAuthenticationLookupRefusal(r),false);
 assert.equal(t.responseSettled(r,true),false);
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const auth=s.slice(s.indexOf('const requireAuth:'),s.indexOf('const requireRole'));
 assert.match(auth,/res.status\(503\);\s*mutationAdmission.confirmAuthenticationLookupRefusal\(res\);\s*return res.json/);
 assert.equal(s.split('mutationAdmission.confirmAuthenticationLookupRefusal(res)').length-1,1);
});

test('only an explicit early service refusal with a complete response settles a 503',()=>{
 const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const routes=['desktop-update/check','desktop-update/download','desktop-update/prepare-one-click','desktop-update/prepare','desktop-update/prepare-build','desktop-update/preflight-backup','auth/recovery/request','auth/recovery/complete','admin/business-email/request'];
 assert.equal(source.split('return serviceUnavailableBeforeWork(res,').length-1,routes.length);
 for(const path of routes){
  const handler=source.split("app.post('/api/"+path+"'")[1].split('\napp.')[0];
  const pre=handler.split('return serviceUnavailableBeforeWork(res,');
  assert.equal(pre.length,2,path);
  assert.doesNotMatch(pre[0],/pool\.|desktopUpdateDownload\.|\.query\(|sendMail\(|requestManagedRecovery\(/);
  const tracker=createMutationAdmissionTracker(),r={req:{method:'POST',route:{path:'/api/'+path}},statusCode:503};
  assert.equal(tracker.confirmUnavailableBeforeWork(r),false);
  tracker.queued(r);tracker.admitted(r);
  assert.equal(tracker.responseSettled(r,true),false);
  assert.equal(tracker.confirmUnavailableBeforeWork(r),true);
  assert.equal(tracker.responseSettled(r,false),false);
  assert.equal(tracker.responseSettled(r,true),true);
  r.statusCode=500;assert.equal(tracker.responseSettled(r,true),false);
  r.statusCode=503;tracker.uncertain(r);assert.equal(tracker.responseSettled(r,true),false);
 }
 for(const path of ['/api/transactions','/api/payments','/api/customers/:id/credit-payment','/api/backup/cloud-run','/api/desktop-update/other']){
  const tracker=createMutationAdmissionTracker(),r={req:{method:'POST',route:{path}},statusCode:503};
  tracker.queued(r);tracker.admitted(r);
  assert.equal(tracker.confirmUnavailableBeforeWork(r),false);
  assert.equal(tracker.responseSettled(r,true),false);
 }
});

test('additional lookups are GET-only and lock-owning or mutating variants stay tracked',()=>{
 for(const path of ['/backup/drive-recovery-inspection','/backup/business-changes','/backup/downloaded-recovery-copies','/backup/local-download','/admin/test-subscription','/admin/cloud-account','/db-admin/tables','/db-admin/table/example','/ledger/opening-proposals/id/readiness','/ledger/opening-proposals/id/reconciliation','/ars/import-shipments/id/landed-cost']){
  assert.equal(isAuditedDesktopReadRequest('GET',path),true,path);
  for(const method of ['POST','PUT','DELETE','PATCH'])assert.equal(isAuditedDesktopReadRequest(method,path),false);
  for(const suffix of ['/','/more'])assert.equal(isAuditedDesktopReadRequest('GET',path+suffix),false);
 }
 for(const path of ['/backup/cloud-quota','/backup/cloud-retention-review','/backup/cloud-recovery-sets','/backup/local-package','/backup/cloud-recovery-download','/backup/local-run','/backup/recovery-test','/admin/cloud-account/approve'])
  assert.equal(isAuditedDesktopReadRequest('GET',path),false,path);
});

import {watchApiWrites} from '../src/utils/pendingWrites.mjs';
test('close guard covers lock-owning requests without erasing drafts, polling interference or replay',async()=>{
 const jobs=[];let retired=0;
 const target={location:{href:'http://localhost:3000/',origin:'http://localhost:3000'},dispatchEvent:()=>retired++,
  fetch:()=>new Promise((resolve,reject)=>jobs.push({resolve,reject}))};
 const guard=watchApiWrites(target);
 for(const route of ['backup/cloud-quota','backup/local-package?archive=test','backup/cloud-recovery-sets','backup/cloud-retention-review','transactions/123/mixed-refund-preview','ledger/import-charge-recoveries/id/availability','ledger/supplier-refunds/id/availability']){
  const p=target.fetch('/api/'+route);
  assert.equal(guard.busy(),true,route);
  jobs.shift().resolve({status:409});await p;
  assert.equal(guard.busy(),false);
 }
 const a=target.fetch('/api/backup/cloud-quota'),b=target.fetch('/api/backup/cloud-recovery-sets');
 jobs.shift().reject(Error('offline'));await assert.rejects(a);
 assert.equal(guard.busy(),true);jobs.shift().resolve({});await b;
 for(const route of ['/api/backup/drive-status','/api/backup/cloud-readiness','https://example.invalid/api/backup/cloud-quota']){
  const p=target.fetch(route);assert.equal(guard.busy(),false);jobs.shift().resolve({});await p;
 }
 assert.equal(retired,0);assert.equal(jobs.length,0);guard.dispose();
});

import {isLockingPreview,isCalculationRequest} from '../scripts/preview-requests.mjs';
import {setDesktopWritesPaused} from '../src/utils/pendingWrites.mjs';
test('every API GET has an explicit desktop decision, including grouped export routes',()=>{
 const exceptions=[
  '/health','/ready','/invoice-draft',
  '/backup/cloud-reconnect','/backup/cloud-setup','/backup/cloud-recovery-sets',
  '/backup/cloud-retention-review','/backup/cloud-quota','/backup/local-package',
  '/transactions/:id/mixed-refund-preview',
  '/ledger/import-charge-recoveries/:returnId/availability','/ledger/supplier-refunds/:returnId/availability'
 ];
 assert.deepEqual(registeredGets().sort(),[...desktopReadOnlyRoutes,...exceptions].sort());
});

test('only the exact calculation and rollback paths skip mutation admission',()=>{
 const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const gate=source.indexOf('if(isLockingPreview(req.method,req.path)||isCalculationRequest(req.method,req.path)){');
 assert.ok(gate>source.indexOf('if (shutdownRequested) return res.status(503).json')&&gate<source.indexOf('mutationAdmission.queued(res)'));
 assert.equal(isLockingPreview('POST','/item-returns/tx-1/review'),true);
 for(const invalid of ['tx-1/record','tx-1/review/','tx-1/review/record','../review','%2F/review','/review','tx-1/REVIEW']){
  assert.equal(isLockingPreview('POST','/item-returns/'+invalid),false,invalid);
 }
 for(const path of ['/ars/payroll/calculate','/ars/payroll/calculate-statutory','/reports/render-pdf']){
  assert.equal(withAuditedDesktopReadScope('POST',path,desktopReadScopeActive),true);
  assert.equal(isCalculationRequest('PUT',path),false);
 }
 for(const path of ['/transactions/tx-1/mixed-refund-preview','/ledger/import-charge-recoveries/id/availability','/ledger/supplier-refunds/id/availability']){
  assert.equal(isLockingPreview('GET',path),true);
  assert.equal(isLockingPreview('POST',path),false);
 }
 for(const path of ['/item-returns/tx-1/record','/transactions/tx-1/refund','/ars/payroll/proposals/1/review','/shop-register','/ars/payroll/salary-payments']){
  assert.equal(isLockingPreview('POST',path),false);
  assert.throws(()=>withAuditedDesktopReadScope('POST',path,()=>{}),/Unaudited/);
 }
});

test('a lost preview preserves the draft and real submissions retain the close and recovery guards',async()=>{
 const pending=[],events=[];
 const target={location:{href:'http://localhost:3000/',origin:'http://localhost:3000'},
  dispatchEvent:e=>events.push(e.type),fetch:()=>new Promise((resolve,reject)=>pending.push({resolve,reject}))};
 const guard=watchApiWrites(target);
 const post=route=>target.fetch('/api/'+route,{method:'POST'});
 for(const path of ['item-returns/tx-1/review?shopId=shop-main','ars/payroll/calculate','ars/payroll/calculate-statutory','reports/render-pdf']){
  const request=post(path);
  assert.equal(guard.busy(),true);
  pending.shift().reject(Error('cancelled'));
  await assert.rejects(request,/cancelled/);
  assert.equal(guard.busy(),false);
  assert.deepEqual(events,[]);
 }
 for(const path of ['item-returns/tx-1/record','transactions/tx-1/refund','shop-register','ars/payroll/salary-payments','ars/payroll/proposals/id/review']){
  const request=post(path);
  assert.equal(guard.busy(),true);
  assert.deepEqual(events.splice(0),['ars:before-write']);
  pending.shift().reject(Error('disconnected'));
  await assert.rejects(request);
  assert.deepEqual(events.splice(0),['ars-write-interrupted']);
  assert.equal(guard.busy(),false);
 }
 setDesktopWritesPaused(target,true);
 for(const path of ['item-returns/tx-1/review','item-returns/tx-1/record'])
  assert.equal((await post(path)).status,503);
 assert.equal(pending.length,0);
 guard.dispose();
});
