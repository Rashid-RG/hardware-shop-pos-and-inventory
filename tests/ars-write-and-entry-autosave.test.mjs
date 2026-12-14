import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {watchApiWrites} from '../src/utils/pendingWrites.mjs';
import {entryCopy} from '../src/utils/useEntryDraft.ts';
import {createMutationAdmissionTracker,isAuditedDesktopReadRequest} from '../scripts/mutation-admission-evidence.mjs';

test('overlapping account, sale and draft requests block ordinary close until all fetches settle; no replay',async()=>{
 const jobs=[];
 const target={location:{href:'http://localhost:3000/',origin:'http://localhost:3000'},fetch:(url,init)=>new Promise((resolve,reject)=>jobs.push({url,init,resolve,reject}))};
 const original=target.fetch,guard=watchApiWrites(target);
 const a=target.fetch('/api/users',{method:'POST'}),b=target.fetch('/api/transactions',{method:'POST'}),c=target.fetch('/api/invoice-draft',{method:'PUT'});
 assert.equal(guard.busy(),true);
 jobs[0].resolve({ok:true});await a;
 jobs[1].reject(Error('lost'));await assert.rejects(b);
 assert.equal(guard.busy(),true);
 jobs[2].resolve({status:409});assert.equal((await c).status,409);
 assert.equal(guard.busy(),false);assert.equal(jobs.length,3);
 const lookup=target.fetch('/api/customer-return-history');
 assert.equal(guard.busy(),false);jobs[3].resolve({status:503});await lookup;
 guard.dispose();assert.equal(target.fetch,original);
});
test('contact draft allowlists exclude credentials, account rights and financial data',()=>{
 const extra={password:'secret',otp:'123',role:'Super Admin',salary:100,openingBalance:500,token:'secret'};
 for(const [kind,data] of Object.entries({customer:{custName:'A',custPhone:'',custAddress:'',custEmail:''},staff:{empName:'B',empEmail:'',empPhone:''},supplier:{supName:'C',supCompany:'',supPhone:'',supEmail:'',supAddress:''},account:{name:'D',email:''}})){
  assert.deepEqual(entryCopy(kind,{...data,...extra}),data);
  assert.throws(()=>entryCopy(kind,extra));
 }
});
test('read-only lookup failure and settled OTP failure do not excuse uncertain sales or account writes',()=>{
 assert.equal(isAuditedDesktopReadRequest('GET','/customer-return-history'),true);
 for(const path of ['/api/transactions','/api/users','/api/customers','/api/admin/business-email/request']){
  const t=createMutationAdmissionTracker(),r={req:{method:'POST',route:{path}},statusCode:502};
  t.queued(r);t.admitted(r);
  assert.equal(t.responseSettled(r,true),false);
  const otp=path==='/api/admin/business-email/request';
  assert.equal(t.confirmOwnerOtpDeliveryFailure(r),otp);
  assert.equal(t.responseSettled(r,true),otp);
  assert.equal(t.responseSettled(r,false),false);
  t.uncertain(r);assert.equal(t.responseSettled(r,true),false);
 }
});
test('invoice autosave uses the guarded draft operation and suspends after delete, conflict or uncertain checkout',()=>{
 const s=readFileSync(new URL('../src/components/POSView.tsx',import.meta.url),'utf8');
 const section=s.slice(s.indexOf('const saveEditableDraft='),s.indexOf('// Native close checks'));
 assert.match(section,/expectedRevision:savedInvoice\?\.revision\?\?null/);
 assert.match(section,/sameEditableDraft\(verified.draft,snapshot\)/);
 assert.match(section,/savedBusy\|\|savedError\|\|savedAction.current\|\|checkoutUncertain\|\|pendingCheckoutBody/);
 assert.match(section,/pausedSnapshot.current===editableSnapshot/);
 assert.match(section,/clearTimeout\(timer\)/);
 assert.match(section,/saveEditableDraft\(true\)/);
 assert.doesNotMatch(section,/\/api\/transactions|submitCheckout/);
});

import {EventEmitter} from 'node:events';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {checkpointName,createDesktopSessionCheckpoint} from '../scripts/windows-desktop-session-checkpoint.mjs';
import {bindAdmittedDesktopResponse,desktopReadOnlyRoutes,withAuditedDesktopReadScope,desktopReadScopeActive} from '../scripts/mutation-admission-evidence.mjs';
test('disk checkpoint drains after completed cross-module work plus failed audited lookups and confirmed OTP delivery refusal; dropped writes still block',()=>{
 for(const dropped of [false,true]){
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'ars-close-scope-')));
  try{
   const pipe='ars-pos-'+'b'.repeat(32),file=join(dir,checkpointName(pipe));
   const checkpoint=createDesktopSessionCheckpoint({file,identity:{pipe,pid:process.pid},mayIdle:()=>true});
   checkpoint.startupFinished();
   const tracker=createMutationAdmissionTracker();
   for(const path of ['/api/users','/api/customers','/api/employees','/api/suppliers','/api/transactions','/api/customers/:id/credit-payment','/api/invoice-draft','/api/admin/business-email/request']){
    const r=Object.assign(new EventEmitter(),{req:{method:path.endsWith('draft')?'PUT':'POST',route:{path}},statusCode:200,writableFinished:false});
    tracker.queued(r);bindAdmittedDesktopResponse(r,tracker,k=>checkpoint.enter(k));tracker.admitted(r);
    const settle=checkpoint.enter('database');settle(true);
    if(path.endsWith('business-email/request')){r.statusCode=502;assert.equal(tracker.confirmOwnerOtpDeliveryFailure(r),true);}
    if(dropped&&path==='/api/transactions'){r.emit('close');continue;}
    r.writableFinished=true;r.emit('finish');r.emit('close');
   }
   for(const template of desktopReadOnlyRoutes){
    const route=template.replace(/:[^/]+/g,'fixture');
    assert.equal(isAuditedDesktopReadRequest('GET',route),true);
    withAuditedDesktopReadScope('GET',route,()=>{
     assert.equal(desktopReadScopeActive(),true);
     const end=checkpoint.enter('database');end(true);
    });
   }
   assert.equal(checkpoint.finishShutdown(true),!dropped);
   assert.equal(JSON.parse(readFileSync(file,'utf8')).phase,dropped?'busy':'drained');
  }finally{rmSync(dir,{recursive:true,force:true});}
 }
});
