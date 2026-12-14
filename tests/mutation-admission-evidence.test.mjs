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
 for(const [method,route] of [['GET','/backup/drive-health'],['PUT','/invoice-draft'],['POST','/transactions'],['GET','/backup/drive-recovery-inspection']]){
  for(const finished of [false,true]){
   const response=Object.assign(new EventEmitter(),{statusCode:503,writableFinished:finished});
   if(!isAuditedDesktopReadRequest(method,route))bindAdmittedDesktopResponse(response,tracker,()=>ok=>events.push([method,route,ok]));
   response.emit(finished?'finish':'close');
  }
 }
 assert.deepEqual(events,[['PUT','/invoice-draft',false],['PUT','/invoice-draft',false],['POST','/transactions',false],['POST','/transactions',false],['GET','/backup/drive-recovery-inspection',false],['GET','/backup/drive-recovery-inspection',false]]);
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

test('all audited business lookup templates are registered routes; unknown or ambiguous requests stay protected',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 for(const template of desktopReadOnlyRoutes){
  assert.ok(s.includes("app.get('/api"+template+"'"),template);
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
