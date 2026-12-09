import test from 'node:test';
import assert from 'node:assert/strict';
import {parseStaffContact,updateStaffContact} from '../backend/staffContact.mjs';
const original={name:'Representative',phone:'0771234567',email:'old@example.com'};
const details={...original,email:'new@example.com'};
const args={id:'emp-1',shopId:'shop-1',expected:original,details,actor:'manager@example.com',role:'Store Manager'};
function fixture({row=original,failAudit=false}={}){
 const calls=[];
 const client={async query(sql,args=[]){
  calls.push({sql,args});
  if(sql.startsWith('SELECT'))return {rows:row?[{...row,salary:50000,role:'Cashier',attendance_status:'Present'}]:[]};
  if(sql.startsWith('UPDATE'))return {rowCount:1};
  if(sql.startsWith('INSERT')&&failAudit)throw Error('audit failure');
  return {};
 },release(){calls.push({sql:'release'});}};
 return {calls,pool:{async connect(){return client;}}};
}
test('accept only contact fields and reject injected payroll or permission changes',()=>{
 assert.deepEqual(parseStaffContact({...details,name:' Representative '}),details);
 for(const invalid of [{...details,salary:100},{...details,role:'Super Admin'},{...details,attendanceStatus:'Absent'},{...details,loginId:'user-1'},{...details,email:'invalid'},{...details,name:''},{name:details.name,email:details.email}])assert.throws(()=>parseStaffContact(invalid));
});
test('staff update locks exact shop row and changes only contact columns with atomic audit',async()=>{
 const f=fixture();
 assert.deepEqual(await updateStaffContact(f.pool,args),{replayed:false});
 assert.equal(f.calls[0].sql,'BEGIN');
 assert.match(f.calls[1].sql,/WHERE id=\$1 AND shop_id=\$2 FOR UPDATE/);
 assert.deepEqual(f.calls[1].args,['emp-1','shop-1']);
 assert.equal(f.calls[2].sql,'UPDATE employees SET name=$1,phone=$2,email=$3,updated_at=NOW() WHERE id=$4 AND shop_id=$5 RETURNING id');
 assert.deepEqual(f.calls[2].args,[details.name,details.phone,details.email,'emp-1','shop-1']);
 assert.match(f.calls[3].sql,/INSERT INTO activity_logs/);
 assert.equal(f.calls[4].sql,'COMMIT');
 assert.equal(f.calls[5].sql,'release');
});
test('stale contact and missing shop member do not write',async()=>{
 for(const row of [{...original,phone:'changed'},null]){
  const f=fixture({row});
  await assert.rejects(updateStaffContact(f.pool,args),/changed|not found/);
  assert.deepEqual(f.calls.map(x=>x.sql.split(' ')[0]),['BEGIN','SELECT','ROLLBACK','release']);
 }
});
test('already matching contact values do not create a second audit',async()=>{
 const f=fixture({row:details});
 assert.deepEqual(await updateStaffContact(f.pool,args),{replayed:true});
 assert.deepEqual(f.calls.map(x=>x.sql.split(' ')[0]),['BEGIN','SELECT','COMMIT','release']);
});
test('audit failure rolls back and denied role never obtains a connection',async()=>{
 const f=fixture({failAudit:true});
 await assert.rejects(updateStaffContact(f.pool,args),/audit failure/);
 assert.equal(f.calls.at(-2).sql,'ROLLBACK');
 const denied=fixture();
 await assert.rejects(updateStaffContact(denied.pool,{...args,role:'Inventory Staff'}),/access denied/);
 assert.equal(denied.calls.length,0);
});
