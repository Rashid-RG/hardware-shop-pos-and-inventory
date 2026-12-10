// Trusted staging operator only. Never import into the public Worker or POS.
// The review marker represents a human review, not proof of consent.
import {createStagingOperatorDatabase} from './operator-invite.mjs';
import {customerConsentKey} from './customer-revocation.mjs';
import {validCustomerVerificationInput} from './customer-verification.mjs';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@<>,;:"\\\u0000-\u001f\u007f]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(v);
const kinds=new Set(['customer-invoice','customer-payment-receipt','customer-registration','customer-quotation','customer-cheque-status','customer-upcoming-reminder','customer-due-reminder','customer-overdue-reminder','customer-monthly-statement','customer-settled-account','customer-invoice-cancellation','customer-partial-return','customer-fifo-receipt','customer-refund-payment']);
const fail=()=>{throw Error('Customer consent operation not confirmed; review the exact revision.');};
const only=(v,keys)=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const ownerLive="EXISTS(SELECT 1 FROM mail_owners o WHERE o.owner_id=? AND o.revision=? AND o.enabled=1 AND o.verified=1)";
export async function runTrustedCustomerConsent({db,input}={}){
 if(!db||!input||typeof input!=='object'||Array.isArray(input)||!id(input.ownerId)||!Number.isSafeInteger(input.ownerRevision)||input.ownerRevision<1||input.reviewed!==true||!validCustomerVerificationInput({shopId:input.shopId,customerId:input.customerId,preferenceRevision:input.preferenceRevision}))fail();
 const {action,ownerId,ownerRevision,shopId,customerId,preferenceRevision}=input;
 const base=['action','ownerId','ownerRevision','shopId','customerId','preferenceRevision','reviewed'];
 const scope=[ownerId,shopId,customerId],key=await customerConsentKey(input),owner=[ownerId,ownerRevision];
 const current=()=>db.prepare("SELECT owner_revision,preference_revision,email,enabled,verified_at FROM mail_customer_approvals WHERE owner_id=? AND shop_id=? AND customer_id=?").bind(...scope).first();
 const result=state=>({state,ownerId,shopId,customerId,preferenceRevision});
 if(action==='approve'){
  if(!only(input,[...base,'email'])||!email(input.email))fail();
  const row=await db.prepare("INSERT INTO mail_customer_approvals(owner_id,owner_revision,shop_id,customer_id,preference_revision,email,enabled) SELECT ?,?,?,?,?,?,1 WHERE "+ownerLive+" AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations WHERE owner_id=? AND consent_key=?) ON CONFLICT(owner_id,shop_id,customer_id) DO NOTHING RETURNING preference_revision").bind(ownerId,ownerRevision,shopId,customerId,preferenceRevision,input.email,...owner,ownerId,key).first();
  if(row?.preference_revision===preferenceRevision)return result('approved');
  // Exact replay after an ambiguous response is safe, but must not revive consent.
  const a=await current(),live=await db.prepare("SELECT 1 AS ok WHERE "+ownerLive+" AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations WHERE owner_id=? AND consent_key=?)").bind(...owner,ownerId,key).first();
  if(!live||a?.owner_revision!==ownerRevision||a.preference_revision!==preferenceRevision||a.email!==input.email||a.enabled!==1)fail();
  return result('approved');
 }
 if(action==='replace'){
  if(!only(input,[...base,'email','previousRevision'])||!email(input.email)||input.previousRevision===preferenceRevision||!validCustomerVerificationInput({shopId,customerId,preferenceRevision:input.previousRevision}))fail();
  const oldKey=await customerConsentKey({shopId,customerId,preferenceRevision:input.previousRevision});
  // CAS on predecessor plus irreversible tombstone. Reset all OTP evidence.
  // Old grants remain bound to the old revision and cannot authorize the new one.
  const row=await db.prepare("UPDATE mail_customer_approvals SET owner_revision=?,preference_revision=?,email=?,enabled=1,challenge_id=NULL,challenge_installation_id=NULL,digest=NULL,requested_at=NULL,expires_at=NULL,attempts=0,verified_at=NULL WHERE owner_id=? AND shop_id=? AND customer_id=? AND preference_revision=? AND "+ownerLive+" AND EXISTS(SELECT 1 FROM mail_customer_revocations WHERE owner_id=? AND consent_key=?) AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations WHERE owner_id=? AND consent_key=?) RETURNING preference_revision").bind(ownerRevision,preferenceRevision,input.email,...scope,input.previousRevision,...owner,ownerId,oldKey,ownerId,key).first();
  if(row?.preference_revision!==preferenceRevision){
   const a=await current(),live=await db.prepare("SELECT 1 AS ok WHERE "+ownerLive+" AND EXISTS(SELECT 1 FROM mail_customer_revocations WHERE owner_id=? AND consent_key=?) AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations WHERE owner_id=? AND consent_key=?)").bind(...owner,ownerId,oldKey,ownerId,key).first();
   if(!live||a?.owner_revision!==ownerRevision||a.preference_revision!==preferenceRevision||a.email!==input.email||a.enabled!==1)fail();
  }
  return result('approved');
 }
 if(action==='revoke'){
  if(!only(input,base))fail();
  // Revocation remains possible for a disabled owner or superseded revision.
  // This command never removes a tombstone.
  const row=await db.prepare("INSERT INTO mail_customer_revocations(owner_id,consent_key,revoked_at) SELECT owner_id,?,? FROM mail_owners WHERE owner_id=? AND revision=? ON CONFLICT(owner_id,consent_key) DO UPDATE SET revoked_at=mail_customer_revocations.revoked_at RETURNING consent_key").bind(key,Math.floor(Date.now()/1000),...owner).first();
  if(row?.consent_key!==key)fail();return result('revoked');
 }
 const verified="a.owner_id=? AND a.shop_id=? AND a.customer_id=? AND a.owner_revision=? AND a.preference_revision=? AND a.enabled=1 AND a.verified_at IS NOT NULL AND "+ownerLive+" AND EXISTS(SELECT 1 FROM mail_installations i WHERE i.installation_id=a.challenge_installation_id AND i.owner_id=a.owner_id AND i.owner_revision=a.owner_revision AND i.scope='notifications' AND i.revoked=0 AND i.expires_at>?) AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations r WHERE r.owner_id=a.owner_id AND r.consent_key=?)";
 const liveArgs=[...scope,ownerRevision,preferenceRevision,...owner,Math.floor(Date.now()/1000),key];
 if(action==='grant'){
  if(!only(input,[...base,'kind'])||!kinds.has(input.kind))fail();
  const row=await db.prepare("INSERT INTO mail_customer_financial_grants(owner_id,shop_id,customer_id,owner_revision,preference_revision,kind,enabled) SELECT a.owner_id,a.shop_id,a.customer_id,a.owner_revision,a.preference_revision,?,1 FROM mail_customer_approvals a WHERE "+verified+" ON CONFLICT(owner_id,shop_id,customer_id,kind) DO UPDATE SET owner_revision=excluded.owner_revision,preference_revision=excluded.preference_revision,enabled=1 WHERE mail_customer_financial_grants.preference_revision<>excluded.preference_revision OR (mail_customer_financial_grants.owner_revision=excluded.owner_revision AND mail_customer_financial_grants.enabled=1) RETURNING kind").bind(input.kind,...liveArgs).first();
  if(row?.kind!==input.kind)fail();return {...result('granted'),kind:input.kind};
 }
 if(action==='reminder-policy'){
  if(!only(input,[...base,'overdueDays'])||![3,7,14,30].includes(input.overdueDays))fail();
  // Only a current verified approval and exact overdue grant can change cadence.
  const row=await db.prepare("INSERT INTO mail_customer_reminder_policy(owner_id,shop_id,customer_id,overdue_days,preference_revision) SELECT a.owner_id,a.shop_id,a.customer_id,?,a.preference_revision FROM mail_customer_approvals a WHERE "+verified+" AND EXISTS(SELECT 1 FROM mail_customer_financial_grants g WHERE g.owner_id=a.owner_id AND g.shop_id=a.shop_id AND g.customer_id=a.customer_id AND g.owner_revision=a.owner_revision AND g.preference_revision=a.preference_revision AND g.kind='customer-overdue-reminder' AND g.enabled=1) ON CONFLICT(owner_id,shop_id,customer_id) DO UPDATE SET overdue_days=excluded.overdue_days,preference_revision=excluded.preference_revision RETURNING overdue_days").bind(input.overdueDays,...liveArgs).first();
  if(row?.overdue_days!==input.overdueDays)fail();return {...result('configured'),overdueDays:input.overdueDays};
 }
 fail();
}
async function main(){
 if(process.argv.length!==2)fail();
 const raw=readFileSync(0,'utf8');if(raw.length>8192)fail();
 const db=createStagingOperatorDatabase({mode:process.env.ARS_MAIL_OPERATOR_MODE,accountId:process.env.ARS_MAIL_OPERATOR_ACCOUNT_ID,databaseId:process.env.ARS_MAIL_OPERATOR_STAGING_DATABASE_ID,apiToken:process.env.CLOUDFLARE_API_TOKEN});
 const r=await runTrustedCustomerConsent({db,input:JSON.parse(raw)});
 // No mailbox, code, secret or raw database error is printed.
 console.log(JSON.stringify(r));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(()=>{console.error('Customer consent operation not confirmed. Review the exact request and current consent revision.');process.exitCode=1;});
