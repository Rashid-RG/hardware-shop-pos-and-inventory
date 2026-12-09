import {randomUUID} from 'node:crypto';

const fields=['name','phone','email'];
const limits={name:160,phone:80,email:200};
export function parseStaffContact(value,original=false){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==fields.length||fields.some(k=>!Object.hasOwn(value,k)||typeof value[k]!=='string'))throw Error('Invalid staff contact fields.');
 const details=Object.fromEntries(fields.map(k=>[k,original?value[k]:value[k].trim()]));
 if(original){if(fields.some(k=>details[k].length>10000))throw Error('Original staff details exceed supported length.');return details;}
 if(!details.name||fields.some(k=>details[k].length>limits[k]))throw Error('Enter a staff name and valid contact lengths.');
 if(details.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email))throw Error('Enter a valid email or leave it blank.');
 return details;
}
const matches=(a,b)=>fields.every(k=>a[k]===b[k]);

export async function updateStaffContact(pool,{id,shopId,expected,details,actor,role}){
 if(!id||!shopId||!actor||!['Super Admin','Store Manager'].includes(role))throw Error('Staff contact edit access denied.');
 const before=parseStaffContact(expected,true),next=parseStaffContact(details);
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const row=(await client.query('SELECT name,phone,email FROM employees WHERE id=$1 AND shop_id=$2 FOR UPDATE',[id,shopId])).rows[0];
  if(!row)throw Error('Staff member not found in this shop.');
  const current={name:row.name??'',phone:row.phone??'',email:row.email??''};
  if(matches(current,next)){await client.query('COMMIT');return {replayed:true};}
  if(!matches(current,before))throw Error('Staff details changed. Reload the staff record before editing again.');
  const updated=await client.query('UPDATE employees SET name=$1,phone=$2,email=$3,updated_at=NOW() WHERE id=$4 AND shop_id=$5 RETURNING id',[next.name,next.phone,next.email,id,shopId]);
  if(updated.rowCount!==1)throw Error('Staff member not found in this shop.');
  await client.query("INSERT INTO activity_logs (id,shop_id,date,user_name,role,action,details) VALUES ($1,$2,NOW(),$3,$4,'Updated Staff Contact',$5)",['staff-contact-'+randomUUID(),shopId,actor,role,'Updated staff contact details: '+id]);
  await client.query('COMMIT');return {replayed:false};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
