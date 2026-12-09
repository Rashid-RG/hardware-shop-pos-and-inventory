import {randomUUID} from 'node:crypto';

export const supplierContactFields=['name','companyName','phone','email','address','taxNumber'];
const limits={name:160,companyName:200,phone:60,email:254,address:1000,taxNumber:120};
/** Only these six fields are accepted; never accept balances or identity from this payload. */
export function parseSupplierContact(value,original=false){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==supplierContactFields.length||supplierContactFields.some(k=>typeof value[k]!=='string'))throw Error('Invalid supplier contact fields.');
 const details=Object.fromEntries(supplierContactFields.map(k=>[k,original?value[k]:value[k].trim()]));
 if(original){if(supplierContactFields.some(k=>details[k].length>10000))throw Error('Original supplier details exceed supported length.');return details;}
 if(!details.name||!details.companyName||supplierContactFields.some(k=>details[k].length>limits[k]))throw Error('Enter a supplier name, company and valid contact lengths.');
 if(details.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email))throw Error('Enter a valid email or leave it blank.');
 return details;
}
const matches=(a,b)=>supplierContactFields.every(k=>a[k]===b[k]);

/** Row lock and audit use the application's fenced PostgreSQL pool. */
export async function updateSupplierContact(pool,{id,shopId,expected,details,actor,role}){
 if(!id||!shopId||!actor||!['Super Admin','Store Manager'].includes(role))throw Error('Supplier contact edit access denied.');
 const before=parseSupplierContact(expected,true),next=parseSupplierContact(details);
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const row=(await client.query('SELECT name,company_name,phone,email,address,tax_number FROM suppliers WHERE id=$1 AND shop_id=$2 FOR UPDATE',[id,shopId])).rows[0];
  if(!row)throw Error('Supplier not found in this shop.');
  const current={name:row.name??'',companyName:row.company_name??'',phone:row.phone??'',email:row.email??'',address:row.address??'',taxNumber:row.tax_number??''};
  // Exact repeated saves do not create duplicate audit events.
  if(matches(current,next)){await client.query('COMMIT');return {replayed:true};}
  if(!matches(current,before))throw Error('Supplier details changed. Reload the supplier before editing again.');
  const updated=await client.query('UPDATE suppliers SET name=$1,company_name=$2,phone=$3,email=$4,address=$5,tax_number=$6,updated_at=NOW() WHERE id=$7 AND shop_id=$8 RETURNING id',[next.name,next.companyName,next.phone,next.email,next.address,next.taxNumber,id,shopId]);
  if(updated.rowCount!==1)throw Error('Supplier not found in this shop.');
  await client.query("INSERT INTO activity_logs (id,shop_id,date,user_name,role,action,details) VALUES ($1,$2,NOW(),$3,$4,'Updated Supplier',$5)",['supplier-edit-'+randomUUID(),shopId,actor,role,'Updated supplier contact details: '+id]);
  await client.query('COMMIT');return {replayed:false};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
