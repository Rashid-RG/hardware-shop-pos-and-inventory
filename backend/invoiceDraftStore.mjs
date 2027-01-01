// Durable editable invoice drafts only. No checkout, inventory, ledger, invoice
// numbering, or pending transaction replay. Call through the fenced server pool.
// Routes must derive scope from current authenticated account and shop access.
import {randomUUID} from 'node:crypto';
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
export const validInvoiceDraftRevision=uuid;
// No default shop, no inferred permission from an empty filtered role list.
export function invoiceDraftShopAllowed(shop,auth,shops,roleShops,fixedShop){
 if(typeof shop!=='string'||!shop||!Array.isArray(shops)||!shops.includes(shop)||!auth||!['Super Admin','Store Manager','Cashier'].includes(auth.role))return false;
 if((auth.scopedShopId&&auth.scopedShopId!==shop)||(auth.fixedShopId&&auth.fixedShopId!==shop)||(fixedShop&&fixedShop!==shop))return false;
 if(Array.isArray(auth.allowedShopIds)&&!auth.allowedShopIds.includes(shop))return false;
 if(Array.isArray(roleShops)&&!roleShops.includes(shop))return false;
 return true;
}
function keys(v,allowed){
 if(!object(v)||Object.keys(v).some(k=>!allowed.includes(k)))throw Error('Unsupported invoice draft fields.');
}
function text(v,max=200,required=false){
 if(typeof v!=='string'||v.length>max||v.includes('\0')||(required&&!v.trim()))throw Error('Invalid invoice draft text.');
 return v;
}
function number(v,min,max,integer=false){
 if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||(integer&&!Number.isSafeInteger(v)))throw Error('Invalid invoice draft number.');
 return v;
}
function optionalTexts(v,names,max=200){
 return Object.fromEntries(names.filter(k=>v[k]!==undefined).map(k=>[k,text(v[k],max)]));
}
const methods=['Cash','Credit Card','Debit Card','QR Code','Bank Transfer','Mobile Wallet','Credit Account'];
const shipping=['paperReference','paperDate','minimumReason','billingMode','receiptFormat','cashTendered','transportCharges','deliveryCharges','warrantyInformation','dispatchMethod','vehicleNumber','deliveryNoteNumber','batchNumber','supplierReference','deliveryStatus'];
const lineFields=['productId','sellingUnitId','variantId','quantity','discount','discountAmount','customUnitPrice','priceTier','priceOverrideReason','invoiceDescription','catalogUnitPrice','baseUnitsPerSaleUnit'];
export function parseEditableInvoiceDraft(raw){
 keys(raw,['schema','lines','customerId','salesRepId','customerName','customerPhone','customerAddress','discountMode','discountInput','paymentMethod','invoiceAccountId','creditDueDate','creditEvidence','wholesaleMeta','chequeSelected','chequeRows','multipleChequeAmounts','mixedSelected','mixedCash','mixedBank','mixedCashAccount','mixedBankAccount']);
 if(raw.schema!==1||!Array.isArray(raw.lines)||raw.lines.length>500)throw Error('Unsupported invoice draft schema or line count.');
 const lines=raw.lines.map(line=>{
  keys(line,lineFields);
  const result={productId:text(line.productId,200,true),quantity:number(line.quantity,1,2147483647,true),discount:number(line.discount,0,100),...optionalTexts(line,['sellingUnitId','variantId','priceOverrideReason'],500),...optionalTexts(line,['invoiceDescription'],2000)};
  for(const k of ['discountAmount','customUnitPrice','catalogUnitPrice'])if(line[k]!==undefined)result[k]=number(line[k],0,1e12);
  if(line.baseUnitsPerSaleUnit!==undefined)result.baseUnitsPerSaleUnit=number(line.baseUnitsPerSaleUnit,1,2147483647,true);
  if(line.priceTier!==undefined){
   if(!['wholesale','dealer'].includes(line.priceTier))throw Error('Invalid draft price tier.');
   result.priceTier=line.priceTier;
  }
  return result;
 });
 if(!['amount','percent'].includes(raw.discountMode)||!methods.includes(raw.paymentMethod))throw Error('Invalid draft payment or discount mode.');
 const draft={schema:1,lines,discountMode:raw.discountMode,discountInput:text(raw.discountInput,64),paymentMethod:raw.paymentMethod,
  ...optionalTexts(raw,['customerId','salesRepId','customerName','customerPhone','invoiceAccountId','creditDueDate','mixedCashAccount','mixedBankAccount'],200),
  ...optionalTexts(raw,['customerAddress','creditEvidence'],500),...optionalTexts(raw,['mixedCash','mixedBank'],64)};
 for(const k of ['chequeSelected','multipleChequeAmounts','mixedSelected']){
  if(raw[k]!==undefined){if(typeof raw[k]!=='boolean')throw Error('Invalid invoice draft flag.');draft[k]=raw[k];}
 }
 if(raw.wholesaleMeta!==undefined){keys(raw.wholesaleMeta,shipping);
  if(raw.wholesaleMeta.billingMode&&!['retail','wholesale','dealer'].includes(raw.wholesaleMeta.billingMode))throw Error('Invalid billing mode.');
  if(raw.wholesaleMeta.receiptFormat&&!['thermal','thermal58','a4'].includes(raw.wholesaleMeta.receiptFormat))throw Error('Invalid receipt format.');
  draft.wholesaleMeta=optionalTexts(raw.wholesaleMeta,shipping,1000);}
 if(raw.chequeRows!==undefined){
  if(!Array.isArray(raw.chequeRows)||raw.chequeRows.length>20)throw Error('Invalid draft cheque count.');
  draft.chequeRows=raw.chequeRows.map(row=>{
   const fields=['chequeNumber','issuingBank','drawerName','dueDate','note','amount'];keys(row,fields);
   return optionalTexts(row,fields,500);
  });
 }
 if(Buffer.byteLength(JSON.stringify(draft),'utf8')>512*1024)throw Error('Invoice draft exceeds storage limit.');
 return draft;
}
// No foreign key to users: existing legacy saves truncate users. The route
// must verify the current account incarnation and authorization each time.
function scoped(scope){
 keys(scope,['ownerId','ownerCreatedAt','shopId']);
 return [text(scope.ownerId,200,true),text(scope.ownerCreatedAt,100,true),text(scope.shopId,200,true)];
}
export async function initInvoiceDraftStore(database){
 await database.query("CREATE TABLE IF NOT EXISTS ars_editable_invoice_drafts (owner_id TEXT NOT NULL, owner_created_at TEXT NOT NULL, shop_id TEXT NOT NULL, revision UUID NOT NULL, payload JSONB NOT NULL CHECK(jsonb_typeof(payload)='object'), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(owner_id,owner_created_at,shop_id)); ALTER TABLE ars_editable_invoice_drafts ADD COLUMN IF NOT EXISTS checkout_revision UUID");
}
function readRow(row){
 if(!row)return null;
 if(!uuid(row.revision))throw Error('Stored invoice draft revision invalid.');
 return {...(row.checkout_revision?{checkoutRevision:row.checkout_revision}:{}),revision:row.revision,draft:parseEditableInvoiceDraft(row.payload),updatedAt:row.updated_at};
}
export async function readInvoiceDraft(database,scope){
 const q=await database.query('SELECT revision,payload,updated_at,checkout_revision FROM ars_editable_invoice_drafts WHERE owner_id=$1 AND owner_created_at=$2 AND shop_id=$3',scoped(scope));
 return readRow(q.rows[0]);
}
// Compare-and-swap: stale windows cannot overwrite or discard newer work.
// A null expected revision means create only. Never silently replace.
export async function saveInvoiceDraft(database,scope,raw,expectedRevision,prepare=false){
 const args=scoped(scope),draft=parseEditableInvoiceDraft(raw),revision=randomUUID();
 if(expectedRevision!==null&&!uuid(expectedRevision))throw Error('Expected invoice draft revision required.');
 const payload=JSON.stringify(draft);
 // Only the server issues the protected revision. Checkout must consume it
 // in the same transaction as stock, payment, account and invoice changes.
 const marker=prepare?'$4::uuid':'NULL';
 const q=expectedRevision===null
  ?await database.query('INSERT INTO ars_editable_invoice_drafts(owner_id,owner_created_at,shop_id,revision,payload,checkout_revision) VALUES($1,$2,$3,$4,$5::jsonb,'+marker+') ON CONFLICT DO NOTHING RETURNING revision,payload,updated_at,checkout_revision',[...args,revision,payload])
  :await database.query('UPDATE ars_editable_invoice_drafts SET revision=$4,payload=$5::jsonb,checkout_revision='+marker+',updated_at=NOW() WHERE owner_id=$1 AND owner_created_at=$2 AND shop_id=$3 AND revision=$6 RETURNING revision,payload,updated_at,checkout_revision',[...args,revision,payload,expectedRevision]);
 return q.rows.length?{state:'saved',...readRow(q.rows[0])}:{state:'conflict'};
}
export async function discardInvoiceDraft(database,scope,expectedRevision){
 const args=scoped(scope);
 if(!uuid(expectedRevision))throw Error('Expected invoice draft revision required.');
 const q=await database.query('DELETE FROM ars_editable_invoice_drafts WHERE owner_id=$1 AND owner_created_at=$2 AND shop_id=$3 AND revision=$4 RETURNING revision',[...args,expectedRevision]);
 return {state:q.rows.length?'discarded':'conflict'};
}

// Run inside runInvoiceDraftOperation. A missing receipt alone is never
// permission to edit. Serialize with checkoutTransaction, prove the original
// draft still exists, and invalidate its DELETE predicate before responding.
// Repeating a lost recovery reply returns the same rotated revision.
export async function resolvePreparedInvoice(client,scope,id){
 if(!uuid(id))throw Error('Invalid invoice reference.');
 const tx='tx-'+id;
 const lock=await client.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS held',[tx]);
 if(lock.rows[0]?.held!==true)return {state:'checking'};
 const row=(await client.query('SELECT revision,payload,updated_at,checkout_revision FROM ars_editable_invoice_drafts WHERE owner_id=$1 AND owner_created_at=$2 AND shop_id=$3 AND checkout_revision=$4 FOR UPDATE',[...scoped(scope),id])).rows[0];
 if(!row||row.checkout_revision!==id)return {state:'unconfirmed'};
 const proof=await client.query('SELECT NOT EXISTS(SELECT 1 FROM ars_invoice_requests WHERE id=$1) AND NOT EXISTS(SELECT 1 FROM sales_transactions WHERE id=$1) AS absent',[tx]);
 if(proof.rows[0]?.absent!==true)return {state:'unconfirmed'};
 const next=row.revision===id?(await client.query('UPDATE ars_editable_invoice_drafts SET revision=$5,updated_at=NOW() WHERE owner_id=$1 AND owner_created_at=$2 AND shop_id=$3 AND revision=$4 AND checkout_revision=$4 RETURNING revision,payload,updated_at,checkout_revision',[...scoped(scope),id,randomUUID()])).rows[0]:row;
 if(!next||next.revision===id||next.checkout_revision!==id)throw Error('Invoice revision changed.');
 return {state:'not-saved',...readRow(next)};
}

// A single held bill per cashier and shop. The text key for an active owner
// is always an ISO timestamp from the database. Prefixing that server value
// gives the held copy a separate namespace that checkout can never consume.
const heldScope=scope=>({...scope,ownerCreatedAt:'held:'+scope.ownerCreatedAt});
export async function heldRevision(client,scope){
 const result=await client.query('SELECT revision FROM ars_editable_invoice_drafts WHERE owner_id=$1 AND owner_created_at=$2 AND shop_id=$3',scoped(heldScope(scope)));
 return result.rows[0]?.revision??null;
}
export async function moveInvoiceDraft(client,scope,revision,direction){
 if(!uuid(revision)||!['hold','resume'].includes(direction))throw Error('Invalid draft move.');
 const held=heldScope(scope);
 const from=direction==='hold'?scope:held,to=direction==='hold'?held:scope;
 // Compare and move in a single statement. A concurrent insert is also
 // protected by the primary key and rolls the enclosing transaction back.
 const result=await client.query(`UPDATE ars_editable_invoice_drafts d
    SET owner_created_at=$4,revision=$6,updated_at=NOW()
    WHERE owner_id=$1 AND owner_created_at=$2 AND shop_id=$3 AND revision=$5 AND checkout_revision IS NULL
    AND NOT EXISTS (SELECT 1 FROM ars_editable_invoice_drafts WHERE owner_id=$1 AND owner_created_at=$4 AND shop_id=$3)
    RETURNING revision,payload,updated_at,checkout_revision`,
    [...scoped(from),to.ownerCreatedAt,revision,randomUUID()]);
 return result.rows.length?{state:'saved',...readRow(result.rows[0])}:{state:'conflict'};
}
