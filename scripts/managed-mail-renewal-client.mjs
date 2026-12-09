// Immutable successor records are indexed by the original credential ID and
// generation. No mutable pointer, new enrollment, or replay ledger reset.
import {createHash,randomBytes} from 'node:crypto';
const limit=120;
export function renewalRecordId(rootId,generation){
 const b=createHash('sha256').update(JSON.stringify(['ARS mail successor v1',rootId,generation])).digest().subarray(0,16);
 b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
 const h=b.toString('hex');
 return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}
const bound=(a,b)=>a.origin===b.origin&&a.ownerId===b.ownerId&&a.installationId===b.installationId&&a.email===b.email;
export async function resolveManagedCredential({root,store,read,probe,rotate,renew=false,allowed=()=>true}){
 if(!allowed())return null;
 // Legacy test adapters may omit inventory when renewal is disabled; the
 // installed native store always provides it.
 if(typeof store.listMailRenewalIds!=='function')return !renew&&(await probe(root)).authorized?root:null;
 const ids=new Set(await store.listMailRenewalIds());
 let latest=0;
 for(let i=1;i<=limit;i++){
  if(ids.has(renewalRecordId(root.id,i))){
   if(i!==latest+1)throw Error('Protected renewal history has a gap.');
   latest=i;
  }
 }
 async function load(generation){
  if(!generation)return root;
  const r=await read('mailrenew',renewalRecordId(root.id,generation));
  if(!bound(root,r)||r.rootId!==root.id||r.generation!==generation||r.token===root.token)throw Error('Protected renewal identity differs.');
  return r;
 }
 let generation=latest,active=await load(generation),status=await probe(active);
 if(!status.authorized){
  // Only a definitive unauthorized response permits examining the immediate
  // predecessor. A network failure is not proof that rotation failed.
  if(!generation||status.httpStatus!==401)return null;
  generation--;active=await load(generation);status=await probe(active);
  if(!status.authorized)return null;
 }
 if(!renew||!Number.isSafeInteger(status.expiresAt)||status.expiresAt>Math.floor(Date.now()/1000)+604800)return active;
 if(status.expiresAt<=Math.floor(Date.now()/1000)||generation>=limit||!allowed())return null;
 const nextGeneration=generation+1,id=renewalRecordId(root.id,nextGeneration);
 let next;
 if(latest===nextGeneration)next=await load(nextGeneration);
 else{
  const record={schema:1,kind:'mailrenew',id,origin:root.origin,ownerId:root.ownerId,email:root.email,installationId:root.installationId,rootId:root.id,generation:nextGeneration,token:randomBytes(32).toString('base64url')};
  if(!allowed())return null;
  await store.write('mailrenew-'+id,record);
  next=await load(nextGeneration);
 }
 if(next.token===active.token||!allowed())return null;
 // The server rechecks expiry and authority atomically. A response is
 // never sufficient; prove the successor's exact identity and revision.
 await rotate(active,next);
 if(!allowed())return null;
 const confirmed=await probe(next);
 if(confirmed.authorized)return confirmed.revision===status.revision?next:null;
 // A rejected renewal must not prematurely interrupt a still-authorized
 // installation. Prove the original credential again, never guess.
 if(confirmed.httpStatus===401&&allowed()){
  const previous=await probe(active);
  if(previous.authorized&&previous.revision===status.revision)return active;
 }
 return null;
}
