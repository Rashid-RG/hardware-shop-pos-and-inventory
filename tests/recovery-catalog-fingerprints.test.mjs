import test from 'node:test';
import assert from 'node:assert/strict';
import {fingerprintRecoveryCatalog,compareRecoveryCatalog,fingerprintIsolatedPortableCatalog} from '../scripts/uninstall-table-fingerprints.mjs';
const mock=({value='9007199254740993',called=true,reverse=false,invalid=false}={})=>{
 const sql=[];
 return {sql,query:async (q,args)=>{
  sql.push(q);
  if(q.includes('current_setting'))return {rows:[{value:'"$user", public'}]};
  if(q.includes('set_config')){assert.deepEqual(args,['"$user", public']);return {rows:[{value:args[0]}]};}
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
 assert.match(c.sql[0],/current_setting/);
 assert.match(c.sql.at(-1),/set_config/);
 await assert.rejects(fingerprintRecoveryCatalog(mock({invalid:true})),/Incomplete sequence state/);
});

test('expanded catalog coverage detects changed security, routine and policy definitions',async()=>{
 const baseline=await fingerprintRecoveryCatalog(mock(),{schema:2});
 assert.equal(baseline.schema,2);
 assert.equal(compareRecoveryCatalog(baseline,await fingerprintRecoveryCatalog(mock({reverse:true}),{schema:2})),'matched');
 assert.equal(compareRecoveryCatalog(await fingerprintRecoveryCatalog(mock()),baseline),'different');
 for(const fragment of ['FROM pg_proc p','FROM pg_policy p','FROM pg_auth_members','FROM pg_default_acl','FROM pg_inherits','FROM pg_event_trigger','FROM pg_depend d','FROM pg_enum e','FROM pg_extension e']){
  const c=mock(),query=c.query;
  c.query=async(q,args)=>q.includes(fragment)?{rows:[{value:'changed'}]}:query(q,args);
  assert.equal(compareRecoveryCatalog(baseline,await fingerprintRecoveryCatalog(c,{schema:2})),'different',fragment);
 }
 await assert.rejects(fingerprintRecoveryCatalog(mock(),{schema:3}),/Unsupported/);
});

test('portable independent catalog retains structural checks but not remapped ownership',async()=>{
 const live=mock(),portable=await fingerprintRecoveryCatalog(live,{schema:2,portable:true});
 assert.equal(portable.profile,'restore-portable-v1');
 assert.equal(compareRecoveryCatalog(portable,await fingerprintIsolatedPortableCatalog(mock())),'matched');
 assert.equal(compareRecoveryCatalog(portable,await fingerprintRecoveryCatalog(mock(),{schema:2})),'different');
 assert.equal(compareRecoveryCatalog(portable,await fingerprintIsolatedPortableCatalog(mock({called:false}))),'different');
 assert.ok(live.sql.some(q=>q.includes('pg_get_functiondef')));
 assert.ok(!live.sql.some(q=>q.includes('pg_auth_members')||q.includes('pg_get_userbyid(p.proowner)')||q.includes('c.relacl::text')));
 const altered=mock(),query=altered.query;
 altered.query=async(q,args)=>q.includes('FROM pg_policy p')?{rows:[{value:'changed'}]}:query(q,args);
 assert.equal(compareRecoveryCatalog(portable,await fingerprintIsolatedPortableCatalog(altered)),'different');
});

test('portable catalog excludes only numeric internal pg_attver, never other column settings',async()=>{
 const strict=mock(),portable=mock();
 const a=await fingerprintRecoveryCatalog(strict,{schema:2});
 const b=await fingerprintRecoveryCatalog(portable,{schema:2,portable:true});
 const original=strict.sql.find(q=>q.includes('a.attstorage,a.attcompression'));
 const normalized=portable.sql.find(q=>q.includes('a.attstorage,a.attcompression'));
 assert.ok(original&&normalized);
 assert.match(original,/a\.attacl::text,a\.attoptions,a\.attfdwoptions/);
 assert.doesNotMatch(original,/pg_attver/);
 assert.ok(normalized.includes("av.option ~ '^pg_attver=[0-9]+$'"));
 assert.ok(normalized.includes("av.option !~ '^pg_attver=[0-9]+$'"));
 assert.ok(normalized.includes('ORDER BY av.position'));
 assert.ok(normalized.includes('ELSE a.attoptions END,a.attfdwoptions,a.attstorage,a.attcompression'));
 assert.notEqual(a.catalogDigest,b.catalogDigest);
 const changed=mock(),query=changed.query;
 changed.query=async(q,args)=>q.includes('a.attstorage,a.attcompression')?{rows:[{value:'changed application column setting'}]}:query(q,args);
 assert.equal(compareRecoveryCatalog(b,await fingerprintRecoveryCatalog(changed,{schema:2,portable:true})),'different');
});
