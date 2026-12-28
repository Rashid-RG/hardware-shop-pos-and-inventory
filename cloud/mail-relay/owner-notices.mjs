// Staging only. The operator must independently select one exact TEST source
// and recipient. A signup token can pair a new credential, never send a notice.
import {hashInstallationCredential,settleMailDelivery} from './delivery-ledger.mjs';
const source=` FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision
 JOIN mail_signup s ON s.installation_id=i.installation_id AND s.credential_hash=i.credential_hash AND s.email=o.email COLLATE BINARY `;
const live=` WHERE i.installation_id=? AND o.email=? COLLATE BINARY AND i.scope='verification' AND i.revoked=0 AND i.expires_at>?
 AND o.enabled=1 AND o.verified=1 AND o.owner_id='self_'||i.installation_id `;
const joined=source+` JOIN mail_owner_notices n ON n.source_id=i.installation_id AND n.owner_id=o.owner_id AND n.owner_revision=o.revision `+
 live+' AND n.token_hash=? AND n.revoked=0 AND n.token_hash<>i.credential_hash ';
const clock=()=>Math.floor(Date.now()/1000);
const types=new Set(['invoice','customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created','daily-summary']);
export async function ownerNotice({env,operation,token,data,render,deliver}){
 const id=env.MAIL_TEST_NOTICE_SOURCE,email=env.MAIL_TEST_NOTICE_RECIPIENT;
 if(env.MAIL_RELAY_MODE!=='staging'||env.MAIL_OWNER_SIGNUP_ENABLED!=='true'||typeof id!=='string'||
   !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)||
   typeof email!=='string'||!/^[^\s@]+@[^\s@]+$/.test(email)||!data||typeof data!=='object'||Array.isArray(data))return 'unavailable';
 const digest=await hashInstallationCredential(token);
 const one=(sql,...args)=>env.DB.prepare(sql).bind(...args).first();
 if(operation==='pair'){
  if(Object.keys(data).join()!=='noticeToken'||data.noticeToken===token)return 'unavailable';
  const next=await hashInstallationCredential(data.noticeToken);
  const paired=await one(`INSERT INTO mail_owner_notices(source_id,owner_id,owner_revision,token_hash,approved_at)
   SELECT i.installation_id,o.owner_id,o.revision,?,? `+source+live+` AND i.credential_hash=?
   AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE credential_hash=?)
   ON CONFLICT(source_id) DO NOTHING RETURNING source_id`,next,clock(),id,email,clock(),digest,next);
  if(!paired&&!await one('SELECT n.source_id'+joined+' AND i.credential_hash=?',id,email,clock(),next,digest))return 'unavailable';
  return 'paired';
 }
 const row=await one('SELECT o.owner_id,o.revision'+joined,id,email,clock(),digest);
 if(!row||!(await env.MAIL_RATE_LIMIT.limit({key:'owner:'+row.owner_id})).success)return 'unavailable';
 if(operation==='status')return Object.keys(data).length?'unavailable':'authorized';
 if(!types.has(operation))return 'unavailable';
 const message=render(operation,data);
 if(typeof message.eventId!=='string'||!/^[A-Za-z0-9:._-]{1,256}$/.test(message.eventId))return 'unavailable';
 const bytes=new TextEncoder().encode(JSON.stringify(['ARS mail event v1',row.owner_id,operation,message.eventId]));
 const eventKey=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 const attemptId=crypto.randomUUID(),limit=Number(env.MAIL_GLOBAL_DAILY_LIMIT);
 if(!Number.isSafeInteger(limit)||limit<1||limit>100000)return 'unavailable';
 let reserved=false;
 const result=await deliver(email,operation,message.rendered,async()=>{
  const now=clock(),day=Math.floor(now/86400);
  const r=await one(`INSERT INTO mail_delivery_ledger(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,state)
    SELECT o.owner_id,?,i.installation_id,o.revision,?,?,?,?,'reserved' `+joined+` AND o.owner_id=? AND o.revision=?
    AND (SELECT count(*) FROM mail_delivery_ledger WHERE owner_id=o.owner_id AND quota_day=?)<o.daily_limit
    AND (SELECT count(*) FROM mail_delivery_ledger WHERE quota_day=?)<?
    ON CONFLICT(owner_id,event_key) DO NOTHING RETURNING attempt_id`,
    eventKey,operation,attemptId,day,now,id,email,now,digest,row.owner_id,row.revision,day,day,limit);
  reserved=r?.attempt_id===attemptId;return reserved;
 });
 if(!reserved)return 'held-for-review';
 const state=result.state==='accepted'?'accepted':'uncertain';
 return await settleMailDelivery(env.DB,{ownerId:row.owner_id,eventKey,attemptId},state)?state:'held-for-review';
}
