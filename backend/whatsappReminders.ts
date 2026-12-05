import type {Pool,PoolClient} from 'pg';
import {receivableAging} from './receivableAging';
export async function initWhatsAppReminders(db:Pool|PoolClient){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_whatsapp_consent(shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,phone TEXT NOT NULL,enabled BOOLEAN NOT NULL,evidence TEXT NOT NULL,actor TEXT NOT NULL,changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(shop_id,customer_id));
 CREATE TABLE IF NOT EXISTS ars_whatsapp_consent_events(id BIGSERIAL PRIMARY KEY,shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,phone TEXT NOT NULL,enabled BOOLEAN NOT NULL,evidence TEXT NOT NULL,actor TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS ars_whatsapp_reminders(shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,day DATE NOT NULL,phone TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('Queued','Submitting','Accepted','Review','Cancelled')),provider_id TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(shop_id,customer_id,day));`);
}
export function normalizeWhatsAppPhone(value:string){
 const cleaned=String(value||'').replace(/[\s()-]/g,'');
 const phone=/^0[0-9]{9}$/.test(cleaned)?'94'+cleaned.slice(1):cleaned.replace(/^\+/,'');
 return /^[1-9][0-9]{7,14}$/.test(phone)?phone:null;
}
export async function saveReminderConsent(db:Pool,shopId:string,actor:string,input:any){
 const {customerId,enabled}=input||{},evidence=typeof input?.evidence==='string'?input.evidence.trim():'';
 if(typeof customerId!=='string'||!customerId||customerId.length>200||typeof enabled!=='boolean'||!evidence||evidence.length>500)throw Error('Invalid reminder consent.');
 const c=await db.connect();try{await c.query('BEGIN');
 const customer=(await c.query('SELECT phone FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,customerId])).rows[0];
 if(!customer)throw Error('Customer not found.');
 const phone=normalizeWhatsAppPhone(customer.phone)||'';
 if(enabled&&!phone)throw Error('Customer needs a verified international phone number.');
 await c.query('INSERT INTO ars_whatsapp_consent(shop_id,customer_id,phone,enabled,evidence,actor) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(shop_id,customer_id) DO UPDATE SET phone=EXCLUDED.phone,enabled=EXCLUDED.enabled,evidence=EXCLUDED.evidence,actor=EXCLUDED.actor,changed_at=NOW()',[shopId,customerId,phone,enabled,evidence,actor]);
 await c.query('INSERT INTO ars_whatsapp_consent_events(shop_id,customer_id,phone,enabled,evidence,actor) VALUES($1,$2,$3,$4,$5,$6)',[shopId,customerId,phone,enabled,evidence,actor]);
 if(!enabled)await c.query("UPDATE ars_whatsapp_reminders SET status='Cancelled',updated_at=NOW() WHERE shop_id=$1 AND customer_id=$2 AND status='Queued'",[shopId,customerId]);
 await c.query('COMMIT');return {enabled,phone};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export function whatsappConfig(env:NodeJS.ProcessEnv=process.env){
 const shop=env.ARS_WHATSAPP_SHOP_ID||'',version=env.ARS_WHATSAPP_API_VERSION||'',phoneId=env.ARS_WHATSAPP_PHONE_ID||'',token=env.ARS_WHATSAPP_TOKEN||'',template=env.ARS_WHATSAPP_TEMPLATE||'',language=env.ARS_WHATSAPP_LANGUAGE||'';
 return env.ARS_WHATSAPP_AUTO_SEND==='true'&&shop&&/^v[0-9]+\.[0-9]+$/.test(version)&&/^[0-9]{5,30}$/.test(phoneId)&&token&&/^[a-z0-9_]{1,512}$/.test(template)&&/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)?{shop,version,phoneId,token,template,language}:null;
}
export async function listReminderQueue(db:Pool,shopId:string){
 const consent=(await db.query('SELECT customer_id,phone,enabled,changed_at FROM ars_whatsapp_consent WHERE shop_id=$1 ORDER BY customer_id',[shopId])).rows;
 const rows=(await db.query('SELECT r.customer_id,c.name AS customer_name,r.day::text,r.status,r.updated_at FROM ars_whatsapp_reminders r JOIN customers c ON c.shop_id=r.shop_id AND c.id=r.customer_id WHERE r.shop_id=$1 ORDER BY r.day DESC,r.customer_id LIMIT 100',[shopId])).rows;
 return {consent,rows,autoSend:whatsappConfig()?.shop===shopId};
}
export async function generateReminderQueue(db:Pool,shopId:string){
 const c=await db.connect();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['whatsapp-queue',shopId])]);
 const aging=await receivableAging(c,shopId);
 const accounts=new Set(aging.customers.filter((x:any)=>x.difference===0&&x.unallocated_payments===0).map((x:any)=>x.id));
 const due=new Set(aging.invoices.filter((x:any)=>x.outstanding>0&&x.bucket!=='Review'&&x.due_date&&x.due_date<=aging.asOf&&accounts.has(x.customer_id)).map((x:any)=>x.customer_id));
 const consent=(await c.query('SELECT a.customer_id,a.phone,c.phone AS current_phone FROM ars_whatsapp_consent a JOIN customers c ON c.shop_id=a.shop_id AND c.id=a.customer_id WHERE a.shop_id=$1 AND a.enabled',[shopId])).rows;
 const eligible=consent.filter(x=>due.has(x.customer_id)&&normalizeWhatsAppPhone(x.current_phone)===x.phone);
 // Old queued reminders are never sent after their day. One reminder at most per seven days, including uncertain sends.
 await c.query("UPDATE ars_whatsapp_reminders SET status='Cancelled',updated_at=NOW() WHERE shop_id=$1 AND status='Queued' AND (day<>$2::date OR NOT(customer_id=ANY($3::text[])))",[shopId,aging.asOf,eligible.map(x=>x.customer_id)]);
 for(const x of eligible)await c.query(`INSERT INTO ars_whatsapp_reminders(shop_id,customer_id,day,phone,status)
 SELECT $1,$2,$3,$4,'Queued' WHERE NOT EXISTS(SELECT 1 FROM ars_whatsapp_reminders WHERE shop_id=$1 AND customer_id=$2 AND day>=$3::date-6 AND status<>'Cancelled')
 ON CONFLICT DO NOTHING`,[shopId,x.customer_id,aging.asOf,x.phone]);
 await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function runWhatsAppReminders(db:Pool,allowSend:()=>boolean){
 const shops=(await db.query('SELECT DISTINCT shop_id FROM ars_whatsapp_consent WHERE enabled UNION SELECT DISTINCT shop_id FROM ars_whatsapp_reminders WHERE status=\'Queued\'')).rows;
 for(const x of shops)try{await generateReminderQueue(db,x.shop_id);}catch(e){console.error('WhatsApp reminder preparation failed',e);}
 const config=whatsappConfig();if(!config||!allowSend())return;
 // Generic approved template: no debt amount or other financial details are disclosed.
 // A timeout or interrupted submission is not retried automatically: provider acceptance may be unknown.
 const queued=(await db.query("SELECT customer_id,day::text,phone FROM ars_whatsapp_reminders WHERE shop_id=$1 AND status='Queued' AND day=(NOW() AT TIME ZONE 'Asia/Colombo')::date ORDER BY customer_id LIMIT 10",[config.shop])).rows;
 for(const row of queued){
 if(!allowSend())break;
 const c=await db.connect();let claimed=false;
 try{await c.query('BEGIN');
 const current=(await c.query('SELECT a.enabled,a.phone,c.phone AS current_phone FROM ars_whatsapp_consent a JOIN customers c ON c.shop_id=a.shop_id AND c.id=a.customer_id WHERE a.shop_id=$1 AND a.customer_id=$2 FOR UPDATE OF a,c',[config.shop,row.customer_id])).rows[0];
 if(current?.enabled&&current.phone===row.phone&&normalizeWhatsAppPhone(current.current_phone)===row.phone){
 const aging=await receivableAging(c,config.shop);
 const account=aging.customers.find((a:any)=>a.id===row.customer_id);
 if(account&&account.difference===0&&account.unallocated_payments===0&&aging.invoices.some((i:any)=>i.customer_id===row.customer_id&&i.outstanding>0&&i.bucket!=='Review'&&i.due_date&&i.due_date<=aging.asOf))
 claimed=(await c.query("UPDATE ars_whatsapp_reminders SET status='Submitting',updated_at=NOW() WHERE shop_id=$1 AND customer_id=$2 AND day=$3 AND status='Queued' RETURNING customer_id",[config.shop,row.customer_id,row.day])).rowCount===1;
 }
 if(!claimed)await c.query("UPDATE ars_whatsapp_reminders SET status='Cancelled',updated_at=NOW() WHERE shop_id=$1 AND customer_id=$2 AND day=$3 AND status='Queued'",[config.shop,row.customer_id,row.day]);
 await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');console.error('Reminder claim failed',e);continue;}finally{c.release();}
 if(!claimed)continue;
 let providerId:string|null=null;
 try{const response=await fetch('https://graph.facebook.com/'+config.version+'/'+config.phoneId+'/messages',{method:'POST',headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:row.phone,type:'template',template:{name:config.template,language:{code:config.language}}}),signal:AbortSignal.timeout(15000),redirect:'error'});
 const data=await response.json();if(response.ok&&typeof data.messages?.[0]?.id==='string')providerId=data.messages[0].id;
 }catch{/* ambiguous response: never resend automatically */}
 await db.query("UPDATE ars_whatsapp_reminders SET status=$4,provider_id=$5,updated_at=NOW() WHERE shop_id=$1 AND customer_id=$2 AND day=$3 AND status='Submitting'",[config.shop,row.customer_id,row.day,providerId?'Accepted':'Review',providerId]);
 }
}
