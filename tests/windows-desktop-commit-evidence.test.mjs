import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createDesktopCommitEvidence,observeDesktopCommitIntent} from '../scripts/windows-desktop-commit-evidence.mjs';
function fixture(t){
 const control=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-commit-test-')));
 t.after(()=>fs.rmSync(control,{recursive:true,force:true}));
 const identity={pipe:'ars-pos-'+'a'.repeat(32),pid:123,databaseBindingDigest:'b'.repeat(64),database:{database:'hardware_pos_ars',systemIdentifier:'1234567890',databaseOid:'12345'}};
 const evidence=createDesktopCommitEvidence({control,identity});
 const prepare=xid=>evidence.prepare(async sql=>{assert.match(sql,/pg_current_xact_id_if_assigned/);return {rows:[{xid}]};});
 return {control,identity,prepare,files:()=>fs.readdirSync(control)};
}
test('read-only unassigned transaction creates no intent; assigned commit is durable until acknowledged',async t=>{
 const f=fixture(t);
 assert.equal(await f.prepare(null),undefined);assert.deepEqual(f.files(),[]);
 const ack=await f.prepare('9007199254740993');
 assert.equal(f.files().length,1);
 const p=path.join(f.control,f.files()[0]);
 assert.equal(JSON.parse(fs.readFileSync(p,'utf8')).xid,'9007199254740993');
 ack();assert.deepEqual(f.files(),[]);assert.throws(ack);
});
test('unacknowledged commit remains retained and outcome observations grant no authority',async t=>{
 const f=fixture(t);await f.prepare('123');
 const file=path.join(f.control,f.files()[0]);
 for(const status of ['committed','aborted','in progress',null]){
  const client={query:async(sql,args)=>sql.includes('pg_control_system')?{rows:[f.identity.database]}:(assert.deepEqual(args,['123']),{rows:[{status}]})};
  const r=await observeDesktopCommitIntent({...f,file,client,assertProtected:async()=>true});
  assert.equal(r.status,status??'unknown');assert.equal(r.startupAllowed,false);assert.equal(r.recoveryAllowed,false);assert.equal(r.automaticReplayAllowed,false);
 }
 assert.equal(f.files().length,1);
});
test('changed intent, invalid transaction ID, wrong database or lost exclusion blocks observation',async t=>{
 const f=fixture(t);await assert.rejects(f.prepare('0'));assert.deepEqual(f.files(),[]);
 const ack=await f.prepare('123'),file=path.join(f.control,f.files()[0]);
 const client={query:async()=>({rows:[{...f.identity.database,databaseOid:'999'}]})};
 await assert.rejects(observeDesktopCommitIntent({...f,file,client,assertProtected:async()=>true}),/identity differs/);
 await assert.rejects(observeDesktopCommitIntent({...f,file,client,assertProtected:async()=>false}),/protection unavailable/);
 fs.appendFileSync(file,' ');assert.throws(ack,/changed/);assert.equal(f.files().length,1);
});
