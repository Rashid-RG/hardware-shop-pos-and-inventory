import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {businessDatabaseName,verifyBusinessDatabase} from '../backend/businessDatabase.ts';
import {sealBusinessDump,openBusinessDump} from '../scripts/business-backup-envelope.mjs';
const a='rsn_biz_'+'a'.repeat(32),b='rsn_biz_'+'b'.repeat(32);
const connection=(role,db)=>'postgresql://'+role+'@127.0.0.1:5432/'+db;
test('dedicated database, role and external runtime must agree; installed legacy settings are unchanged',()=>{
 assert.equal(businessDatabaseName('/runtime',true,connection('ars','hardware_pos_ars')),null);
 assert.equal(businessDatabaseName('/runtime/'+a,true,connection(a,a)),a);
 for(const args of [[a,false,connection(a,a)],[a,true,connection(a,b)],[a,true,connection(b,a)],[b,true,connection(a,a)],[a,true,connection(a,a)+'?dbname='+b],['rsn_biz_bad',true,connection('ars','other')]])
   assert.throws(()=>businessDatabaseName(...args));
});
test('startup refuses shared, privileged or mismatched database roles',async()=>{
 const good={database:a,login:a,owns_database:true,limited:true,standalone:true,private:true};
 const check=rows=>verifyBusinessDatabase({query:async()=>({rows})},a);
 await check([good]);
 await assert.rejects(check([]));
 for(const override of [{login:b},{database:b},{owns_database:false},{limited:false},{private:false},{standalone:false}])
   await assert.rejects(check([{...good,...override}]));
});
test('encrypted TEST dump rejects another business, replacement header, wrong key and damaged contents',()=>{
 const key=randomBytes(32),dump=Buffer.from('PGDMPsample-record');
 const encrypted=sealBusinessDump(a,key,dump);
 assert.ok(!encrypted.includes(dump));
 assert.notDeepEqual(encrypted,sealBusinessDump(a,key,dump));
 assert.deepEqual(openBusinessDump(a,key,encrypted),dump);
 assert.throws(()=>openBusinessDump(b,key,encrypted));
 assert.throws(()=>openBusinessDump(a,randomBytes(32),encrypted));
 const swapped=Buffer.from(encrypted);swapped.write(b,swapped.indexOf(a));
 assert.throws(()=>openBusinessDump(b,key,swapped));
 for(const index of [0,encrypted.length-17,encrypted.length-1]){
  const broken=Buffer.from(encrypted);broken[index]^=1;
  assert.throws(()=>openBusinessDump(a,key,broken));
 }
 assert.throws(()=>openBusinessDump(a,key,encrypted.subarray(0,-1)));
 assert.throws(()=>sealBusinessDump(a,key,Buffer.from('not a dump')));
});
