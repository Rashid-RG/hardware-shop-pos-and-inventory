import test from 'node:test';
import assert from 'node:assert/strict';
import {makeIdleIncidentBaseline,assertIdleIncidentBaselineMatch} from '../scripts/idle-incident-baseline.mjs';
const h=c=>c.repeat(64);
const fixture=()=>({incidentDigest:h('a'),evidence:{pid:123},tables:{sales:{rows:1,sha256:h('b')},stock:{rows:2,sha256:h('c')}},catalog:{schema:2,catalogDigest:h('d'),sequenceDigest:h('e'),catalogCount:5,sequenceCount:1},uploads:{schema:1,digest:h('f'),fileCount:0,directoryCount:1}});
test('baseline contains only digest/count evidence and never authorizes billing',()=>{
 const a=makeIdleIncidentBaseline(fixture());
 assert.equal(a.tableCount,2);assert.equal(a.accountingVerified,false);assert.equal(a.startupAllowed,false);assert.equal(a.recoveryAllowed,false);assert.equal(a.operationalReady,false);
 assert.equal(a.tables,undefined);assert.equal(a.evidence,undefined);
});
test('stable table ordering yields an identical baseline',()=>{
 const a=fixture(),b=fixture();b.tables={stock:b.tables.stock,sales:b.tables.sales};
 assert.equal(assertIdleIncidentBaselineMatch(makeIdleIncidentBaseline(a),makeIdleIncidentBaseline(b)),true);
});
test('changed row data, schema, sequence, upload, or incident evidence is rejected',()=>{
 const a=makeIdleIncidentBaseline(fixture());
 for(const change of [b=>b.tables.sales.sha256=h('0'),b=>b.catalog.catalogDigest=h('0'),b=>b.catalog.sequenceDigest=h('0'),b=>b.uploads.digest=h('0'),b=>b.evidence.pid=124,b=>b.incidentDigest=h('0')]){
  const b=fixture();change(b);assert.throws(()=>assertIdleIncidentBaselineMatch(a,makeIdleIncidentBaseline(b)),/changed/);
 }
});
test('empty tables and invalid or incomplete fingerprints fail closed',()=>{
 for(const change of [b=>b.tables={},b=>b.tables.sales.rows=-1,b=>b.catalog.schema=1,b=>b.catalog.profile='restore-portable-v1',b=>b.uploads.directoryCount=0,b=>b.uploads.digest='bad']){const b=fixture();change(b);assert.throws(()=>makeIdleIncidentBaseline(b));}
});
