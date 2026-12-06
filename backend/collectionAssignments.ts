import type {Pool,PoolClient} from 'pg';
import {receivableAging} from './receivableAging';
export async function initCollectionAssignments(db:Pool|PoolClient){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_collection_assignments(shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,employee_id TEXT NOT NULL,assigned_by TEXT NOT NULL,assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(shop_id,customer_id));
 CREATE TABLE IF NOT EXISTS ars_collection_assignment_events(shop_id TEXT NOT NULL,request_id TEXT NOT NULL,customer_id TEXT NOT NULL,employee_id TEXT,recorded_by TEXT NOT NULL,reason TEXT NOT NULL,recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(shop_id,request_id));`);
}
export async function collectionRepresentatives(db:Pool|PoolClient,shopId:string){
 return (await db.query(`SELECT e.id,e.name FROM ars_representative_logins l JOIN users u ON u.id=l.user_id AND u.role='Cashier'
 JOIN employees e ON e.id=l.employee_id AND e.shop_id=l.shop_id AND e.role='Cashier'
 JOIN ars_representative_accounts r ON r.shop_id=l.shop_id AND r.employee_id=l.employee_id
 JOIN ars_financial_accounts a ON a.shop_id=r.shop_id AND a.id=r.account_id AND a.active AND a.kind='Representative Cash'
 WHERE l.shop_id=$1 ORDER BY e.name,e.id`,[shopId])).rows;
}
export async function assignCollection(db:Pool,shopId:string,actor:string,input:any){
 const {requestId,customerId,employeeId}=input||{},reason=typeof input?.reason==='string'?input.reason.trim():'';
 const valid=(x:unknown)=>typeof x==='string'&&x.trim().length>0&&x.length<=200;
 if(!valid(requestId)||!valid(customerId)||(employeeId!==null&&!valid(employeeId))||!reason||reason.length>500)throw Error('Invalid collection assignment.');
 const c=await db.connect();try{await c.query('BEGIN');
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['collection-assignment',shopId,requestId])]);
 const prior=(await c.query('SELECT * FROM ars_collection_assignment_events WHERE shop_id=$1 AND request_id=$2',[shopId,requestId])).rows[0];
 if(prior){if(prior.customer_id!==customerId||prior.employee_id!==employeeId||prior.recorded_by!==actor||prior.reason!==reason)throw Error('Assignment request already used.');await c.query('COMMIT');return {replayed:true};}
 if(!(await c.query('SELECT id FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,customerId])).rowCount)throw Error('Customer not found in this branch.');
 if(employeeId!==null&&!(await collectionRepresentatives(c,shopId)).some(e=>e.id===employeeId))throw Error('Select a linked active sales representative.');
 if(employeeId===null)await c.query('DELETE FROM ars_collection_assignments WHERE shop_id=$1 AND customer_id=$2',[shopId,customerId]);
 else await c.query('INSERT INTO ars_collection_assignments(shop_id,customer_id,employee_id,assigned_by) VALUES($1,$2,$3,$4) ON CONFLICT(shop_id,customer_id) DO UPDATE SET employee_id=EXCLUDED.employee_id,assigned_by=EXCLUDED.assigned_by,assigned_at=NOW()',[shopId,customerId,employeeId,actor]);
 await c.query('INSERT INTO ars_collection_assignment_events(shop_id,request_id,customer_id,employee_id,recorded_by,reason) VALUES($1,$2,$3,$4,$5,$6)',[shopId,requestId,customerId,employeeId,actor,reason]);
 await c.query('COMMIT');return {replayed:false};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function collectionAssignments(db:Pool,shopId:string,employeeId?:string){
 const assignments=(await db.query(`SELECT a.customer_id,a.employee_id,e.name AS employee_name,a.assigned_at FROM ars_collection_assignments a JOIN customers c ON c.shop_id=a.shop_id AND c.id=a.customer_id LEFT JOIN employees e ON e.shop_id=a.shop_id AND e.id=a.employee_id WHERE a.shop_id=$1 AND ($2::text IS NULL OR a.employee_id=$2) ORDER BY c.name,a.customer_id`,[shopId,employeeId||null])).rows;
 const aging=await receivableAging(db,shopId);
 const reconciled=new Set(aging.customers.filter((x:any)=>x.difference===0&&x.unallocated_payments===0).map((x:any)=>x.id));
 const allowed=new Set(assignments.map(x=>x.customer_id));
 const tasks=aging.invoices.filter((x:any)=>allowed.has(x.customer_id)&&reconciled.has(x.customer_id)&&x.outstanding>0&&x.bucket!=='Review'&&x.due_date&&x.due_date<=aging.asOf);
 return {asOf:aging.asOf,assignments,tasks, ...(employeeId?{}:{representatives:await collectionRepresentatives(db,shopId)})};
}
