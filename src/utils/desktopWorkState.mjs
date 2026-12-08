// Read-only inventory of the existing tab-local invoice drafts. This is not
// durable storage, permission to discard, or authority to close the server.
const prefix='ars:invoice-draft:v1:';
const validId=value=>typeof value==='string'&&value.length>0;
export function inspectInvoiceDrafts(storage,owner,shopIds){
 if(!validId(owner)||!Array.isArray(shopIds)||!shopIds.every(validId)||!storage)return {state:'unavailable',drafts:0,unconfirmed:0};
 let drafts=0,unconfirmed=0,unavailable=false;
 for(const shop of new Set(shopIds)){
  try{
   const raw=storage.getItem(prefix+encodeURIComponent(owner)+':'+encodeURIComponent(shop));
   if(raw===null)continue;
   if(typeof raw!=='string'||raw.length>4*1024*1024)throw Error('Invalid draft');
   const value=JSON.parse(raw);
   if(!value||typeof value!=='object'||!Array.isArray(value.cart)||typeof value.pending!=='boolean')throw Error('Invalid draft');
   // A pending request is never an ordinary unpaid document, even if the
   // cart is empty or the legacy request body is missing.
   if(value.pending||value.requestBody!==null&&value.requestBody!==undefined){unconfirmed++;continue;}
   // A retained record with no lines is still unfinished work. Future
   // editor snapshots may contain customer or payment details only. The
   // inspector must never certify such a record as safe to abandon.
   drafts++;
  }catch{unavailable=true;}
 }
 return {state:unconfirmed?'unconfirmed':unavailable?'unavailable':drafts?'dirty':'clean',drafts,unconfirmed};
}
// Pure close decision. Pending or unreadable work cannot be discarded by
// an ordinary document confirmation. No decision grants database authority.
export function decideDesktopClose(work,choice){
 if(!work||typeof work!=='object')return 'keep-open';
 switch(work.state){
  case 'clean':return 'request-verified-shutdown';
  case 'dirty':
   if(choice==='save')return 'persist-and-verify';
   if(choice==='discard')return 'confirm-discard-and-verify';
   return choice==='cancel'?'keep-open':'ask';
  case 'saving':return 'wait';
  case 'unconfirmed':return 'reconcile';
  default:return 'keep-open';
 }
}
