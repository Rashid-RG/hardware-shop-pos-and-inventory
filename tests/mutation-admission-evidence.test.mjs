import test from 'node:test';
import assert from 'node:assert/strict';
import {createMutationAdmissionTracker} from '../scripts/mutation-admission-evidence.mjs';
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
