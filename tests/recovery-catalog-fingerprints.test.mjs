import test from 'node:test';
import assert from 'node:assert/strict';
import {fingerprintRecoveryCatalog,compareRecoveryCatalog} from '../scripts/uninstall-table-fingerprints.mjs';
const mock=({value='9007199254740993',called=true,reverse=false,invalid=false}={})=>{
 const sql=[];
 return {sql,query:async q=>{
  sql.push(q);
  if(q.startsWith('SET LOCAL'))return {rows:[]};
  if(q.startsWith('SELECT last_value'))return {rows:[{value:invalid?42:value,is_called:called}]};
  if(q.includes("c.relkind='S'"))return {rows:[{name:'serial"name'}]};
  if(q.includes('FROM pg_sequence s'))return {rows:[{value:'sequence definition'}]};
  return {rows:(reverse?['b','a']:['a','b']).map(value=>({value}))};
 }};
};
test('selected catalog observations are deterministic and preserve exact bigint sequence state',async()=>{
 const c=mock(),a=await fingerprintRecoveryCatalog(c);
 assert.equal(compareRecoveryCatalog(a,await fingerprintRecoveryCatalog(mock({reverse:true}))), 'matched');
 assert.equal(compareRecoveryCatalog(a,await fingerprintRecoveryCatalog(mock({value:'9007199254740994'}))), 'different');
 assert.equal(compareRecoveryCatalog(a,await fingerprintRecoveryCatalog(mock({called:false}))), 'different');
 assert.equal(compareRecoveryCatalog(undefined,a),'baseline-unavailable');
 assert.throws(()=>compareRecoveryCatalog({},a),/Invalid retained/);
 assert.ok(c.sql.includes('SELECT last_value::text AS value,is_called FROM public."serial""name"'));
 assert.ok(c.sql.every(q=>/^(SELECT|SET LOCAL)/.test(q)));
 await assert.rejects(fingerprintRecoveryCatalog(mock({invalid:true})),/Incomplete sequence state/);
});
