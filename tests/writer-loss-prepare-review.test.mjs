import test from 'node:test';
import assert from 'node:assert/strict';
import {validNotes,reviewObservationValid,prepareIncidentReview} from '../scripts/writer-loss-prepare-review.mjs';
const notes=Object.fromEntries(['previousSession','invoices','payments','inventory','accounting'].map(k=>[k,'Compared original record reference']));
test('review requires explicit findings in every category',()=>{
 assert.equal(validNotes(notes),true);
 assert.equal(validNotes({...notes,invoices:''}),false);
 assert.equal(validNotes({...notes,payments:'a\nb'}),false);
 assert.equal(validNotes({...notes,extra:'extra'}),false);
});
test('active old session or mismatched identity cannot prepare review',()=>{
 const report={startupAllowed:false,recoveryAllowed:false,checks:{incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true},reconciliation:{consistentAcrossSections:true}};
 assert.equal(reviewObservationValid(report),true);
 assert.equal(reviewObservationValid({...report,checks:{...report.checks,noDatabaseActivityObserved:false}}),false);
 assert.equal(reviewObservationValid({...report,recoveryAllowed:true}),false);
});
test('incorrect confirmation rejects without touching filesystem',async()=>{
 await assert.rejects(prepareIncidentReview('/missing',{},'ars-x-with-uploads.dump',notes,'START POS'));
});
