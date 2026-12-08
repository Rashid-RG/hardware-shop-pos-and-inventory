import test from 'node:test';
import assert from 'node:assert/strict';
import {createMutationAdmissionTracker,bindAdmittedDesktopResponse,isAuditedDesktopReadRequest} from '../scripts/mutation-admission-evidence.mjs';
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
 assert.match(s,/installTransactionFence\(pool, assertWriterBeforeCommit, acquireTransactionFence, verifyTransactionFenceOwnership,beginDesktopActivity,\s*async query=>desktopCommitEvidence\?\.prepare\(query\)\)/);
});


test('only exact audited read routes omit HTTP response uncertainty; mutations and unknown GETs stay protected',()=>{
 for(const p of ['/auth/setup-status','/desktop-update/status','/desktop-update/details','/invoice-draft','/db','/settings','/auth/recovery-status']){
  assert.equal(isAuditedDesktopReadRequest('GET',p),true);
  for(const method of ['POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])assert.equal(isAuditedDesktopReadRequest(method,p),false);
  for(const other of [p+'/',p+'/extra',p.toUpperCase()])assert.equal(isAuditedDesktopReadRequest('GET',other),false);
 }
 for(const p of ['/db/reset','/sales','/auth/login','/desktop-update/check','/desktop-update/download','/desktop-update/prepare','/backup/daily-local-status'])assert.equal(isAuditedDesktopReadRequest('GET',p),false);
});
test('audited response omission occurs after health admission and does not bypass the database fence',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const gate=s.indexOf('if(isAuditedDesktopReadRequest(req.method,req.path))return next();');
 assert.ok(gate>s.indexOf('if (shutdownRequested) return res.status(503).json'));
 assert.ok(gate<s.indexOf('bindAdmittedDesktopResponse(res,mutationAdmission,beginDesktopActivity)',gate));
 assert.ok(gate<s.indexOf('mutationAdmission.queued(res)',gate));
 assert.match(s,/installTransactionFence\(pool, assertWriterBeforeCommit, acquireTransactionFence, verifyTransactionFenceOwnership,beginDesktopActivity,\s*async query=>desktopCommitEvidence\?\.prepare\(query\)\)/);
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
