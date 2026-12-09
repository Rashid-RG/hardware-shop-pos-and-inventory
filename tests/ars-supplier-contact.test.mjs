import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSupplierContact,updateSupplierContact} from '../backend/supplierContact.mjs';
const original={name:'Contact',companyName:'Original Hardware',phone:'0771234567',email:'',address:'Colombo',taxNumber:''};
const details={...original,companyName:'Updated Hardware'};
function fixture({row=original,failAudit=false}={}){
 const calls=[];
 const client={async query(sql,args=[]){
  calls.push({sql,args});
  if(sql.startsWith('SELECT'))return {rows:row?[{name:row.name,company_name:row.companyName,phone:row.phone,email:row.email,address:row.address,tax_number:row.taxNumber}]:[]};
  if(sql.startsWith('UPDATE'))return {rowCount:1};
  if(sql.startsWith('INSERT')&&failAudit)throw Error('audit failure');
  return {};
 },release(){calls.push({sql:'release'});}};
 return {calls,pool:{async connect(){return client;}}};
}
const args={id:'sup-1',shopId:'shop-1',expected:original,details,actor:'manager@example.com',role:'Store Manager'};
test('contact validation rejects financial fields, missing values and invalid email',()=>{
 assert.deepEqual(parseSupplierContact({...details,phone:' 0771234567 '}),details);
 for(const invalid of [{...details,balance:100},{...details,name:''},{...details,email:'invalid'},{...details,phone:17}])assert.throws(()=>parseSupplierContact(invalid));
});
test('targeted supplier edit locks shop row, updates contact only, and atomically audits',async()=>{
 const f=fixture();
 assert.deepEqual(await updateSupplierContact(f.pool,args),{replayed:false});
 assert.equal(f.calls[0].sql,'BEGIN');
 assert.match(f.calls[1].sql,/WHERE id=\$1 AND shop_id=\$2 FOR UPDATE/);
 assert.deepEqual(f.calls[1].args,['sup-1','shop-1']);
 assert.match(f.calls[2].sql,/UPDATE suppliers SET name=\$1,company_name=\$2,phone=\$3,email=\$4,address=\$5,tax_number=\$6,updated_at=NOW\(\) WHERE id=\$7 AND shop_id=\$8/);
 assert.deepEqual(f.calls[2].args,[details.name,details.companyName,details.phone,details.email,details.address,details.taxNumber,'sup-1','shop-1']);
 assert.match(f.calls[3].sql,/INSERT INTO activity_logs/);
 assert.equal(f.calls[4].sql,'COMMIT');
 assert.equal(f.calls[5].sql,'release');
});
test('stale or missing supplier rejects without updating or auditing',async()=>{
 for(const row of [{...original,phone:'changed'},null]){
  const f=fixture({row});
  await assert.rejects(updateSupplierContact(f.pool,args),/changed|not found/);
  assert.deepEqual(f.calls.map(x=>x.sql.split(' ')[0]),['BEGIN','SELECT','ROLLBACK','release']);
 }
});
test('exact replay leaves contact and audit unchanged',async()=>{
 const f=fixture({row:details});
 assert.deepEqual(await updateSupplierContact(f.pool,args),{replayed:true});
 assert.deepEqual(f.calls.map(x=>x.sql.split(' ')[0]),['BEGIN','SELECT','COMMIT','release']);
});
test('audit failure rolls back and non-manager never accesses the pool',async()=>{
 const f=fixture({failAudit:true});
 await assert.rejects(updateSupplierContact(f.pool,args),/audit failure/);
 assert.equal(f.calls.at(-2).sql,'ROLLBACK');
 const denied=fixture();
 await assert.rejects(updateSupplierContact(denied.pool,{...args,role:'Inventory Staff'}),/access denied/);
 assert.equal(denied.calls.length,0);
});
