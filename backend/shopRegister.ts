import {postJournal} from './ledgerPosting';
import {moneyCents} from './generalLedger';
import {decimal} from './supplierAdvance';
import type {Pool,PoolClient} from 'pg';
import {workflows,nextStates,countedBalance,type Kind} from '../src/utils/shopRegister';
import {reportDay} from '../src/utils/reporting';

export async function initShopRegister(db:Pool|PoolClient){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_shop_records (
  id uuid PRIMARY KEY,shop_id text NOT NULL, kind text NOT NULL,ref text NOT NULL,
  entry jsonb NOT NULL, creation jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(shop_id,kind,ref));
 CREATE INDEX IF NOT EXISTS ars_shop_records_recency ON ars_shop_records(shop_id,updated_at DESC);
 CREATE UNIQUE INDEX IF NOT EXISTS ars_shop_serial ON ars_shop_records(shop_id,upper(entry->>'serial')) WHERE kind='Warranty'`);
}
export class RegisterError extends Error {}
function requireValue(value:unknown,message:string):asserts value {
 if(!value)throw new RegisterError(message);
}
function field(x:unknown,max=200,required=false){
 if(x==null&&!required)return '';
 requireValue(typeof x==='string'&&x.trim().length<=max&&(!required||!!x.trim()),'Complete the required fields and check text lengths.');
 return x.trim();
}
function validDay(x:string){
 return /^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
}
type Scope={shopId:string;recordedBy:string;role:string};
export async function saveRecord(db:Pool,{shopId,recordedBy:actor,role}:Scope,input:Record<string,unknown>){
 requireValue(shopId&&actor&&['Super Admin','Store Manager'].includes(role),'Manager access required.');
 const id=field(input.id,36,true),note=field(input.note,500,true);
 requireValue(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id),'Invalid record reference.');
 const client=await db.connect();
 try{
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[id]);
  const previous=(await client.query('SELECT entry,creation=$3::jsonb AS repeated FROM ars_shop_records WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,id,JSON.stringify({actor,input})])).rows[0];
  const at=new Date().toISOString();
  let entry;
  if(input.version!==undefined){
    const before=previous?.entry,status=field(input.status,40,true);
    requireValue(before&&before.version===input.version&&nextStates(before.kind,before.status).includes(status),'This record changed or the next step is invalid. Refresh the register.');
    entry={...before,status,version:before.version+1,history:[...before.history,{actor,at,status,note}]};
    await client.query('UPDATE ars_shop_records SET entry=$3,updated_at=now() WHERE shop_id=$1 AND id=$2',[shopId,id,entry]);
  }else{
    if(previous){
      requireValue(previous.repeated,'This entry already exists. Refresh the register.');
      await client.query('COMMIT');return previous.entry;
    }
    const kind=field(input.kind,32,true) as Kind;
    requireValue(Object.hasOwn(workflows,kind),'Choose a record type.');
    const status=workflows[kind][0],day=field(input.day,10,true),reference=field(input.reference,80,true);
    const due=field(input.due,10,kind==='Warranty'||kind==='Delivery');
    requireValue(validDay(day)&&day<=reportDay(at)&&(!due||(validDay(due)&&due>=day)),'Check the original and due dates.');
    let journal: {journalId:string;postingDate:string;unitCost:string;value:string}|undefined;
    let product='',invoice='',before:number|undefined,after:number|undefined,quantity:number|undefined;
    const serial=field(input.serial,120,kind==='Warranty'),driver=field(input.driver,100,kind==='Delivery'),vehicle=field(input.vehicle,60,kind==='Delivery');
    const productId=field(input.productId),invoiceId=field(input.invoiceId),variantId=field(input.variantId);
    if(kind==='Warranty'||kind==='Delivery'){
      const bill=(await client.query("SELECT invoice_number,(date AT TIME ZONE 'Asia/Colombo')::date::text AS issued FROM sales_transactions WHERE shop_id=$1 AND id=$2 AND status='Completed' FOR SHARE",[shopId,invoiceId])).rows[0];
      requireValue(bill&&day>=bill.issued,'Select a completed invoice from this shop and check its date.');
      invoice=bill.invoice_number;
      if(kind==='Warranty'){
        const item=(await client.query('SELECT product_name FROM sales_transaction_items WHERE transaction_id=$1 AND product_id=$2 AND coalesce(variant_id,\'\')=$3 LIMIT 1',[invoiceId,productId,variantId])).rows[0];
        requireValue(item,'Select an item on the invoice.');product=item.product_name;
      }
    }
    if(kind==='Stock count'||kind==='Damage'){
      const row=(await client.query("SELECT name,quantity,cost_price::text,variants_json FROM products WHERE shop_id=$1 AND id=$2 AND status IS DISTINCT FROM 'Inactive' FOR UPDATE",[shopId,productId])).rows[0];
      requireValue(row,'Choose active stock in this shop.');
      const variants:any[]=row.variants_json||[],variant=variants.find(v=>v.id===variantId);
      requireValue(variants.length?!!variant:!variantId,'Choose the correct stock variant.');
      requireValue(!variants.length||variants.reduce((n,v)=>n+Number(v.quantity),0)===Number(row.quantity),'Reconcile variant stock first.');
      before=Number(variant?.quantity??row.quantity);
      product=row.name+(variant?' · '+variant.name:'');
      quantity=input.quantity as number;
      try{after=countedBalance(before,input.expected as number,quantity,kind);}catch(e){throw new RegisterError((e as Error).message);}
      const delta=after-before;
      if(delta){
        const config=(await client.query('SELECT posting_enabled,cutover_date::text AS start FROM ars_gl_cutover WHERE shop_id=$1 FOR SHARE',[shopId])).rows[0];
        if(config?.posting_enabled){
          const postingDate=reportDay(at);
          requireValue(day>=config.start&&postingDate>=config.start,'Pre-opening stock requires reconciliation.');
          const cost=String(variant?variant.costPrice:row.cost_price);
          requireValue(/^\d{1,14}(\.\d{1,2})?$/.test(cost)&&moneyCents(cost)>0n,'Verify a positive stock cost with at most two decimal places.');
          const cents=moneyCents(cost)*BigInt(Math.abs(delta));
          requireValue(cents<=9999999999999999n,'Adjustment exceeds journal capacity.');
          const mappings=(await client.query(`SELECT m.mapping_kind,a.code,a.kind FROM ars_gl_account_mappings m
            JOIN ars_gl_accounts a ON a.shop_id=m.shop_id AND a.code=m.account_code
            WHERE m.shop_id=$1 AND m.source_id='control' AND m.mapping_kind IN ('inventory','operatingExpense') AND a.active FOR SHARE OF a`,[shopId])).rows;
          const inventory=mappings.find(m=>m.mapping_kind==='inventory'&&m.kind==='Asset')?.code;
          const expense=mappings.find(m=>m.mapping_kind==='operatingExpense'&&m.kind==='Expense')?.code;
          requireValue(inventory&&expense&&inventory!==expense,'Map active inventory and operating expense accounts before adjusting stock.');
          const value=decimal(cents),journalId='stock-adjustment:'+id;
          const result=await postJournal(client,{id:journalId,shopId,postingDate,actor,sourceId:id,
            sourceKind:kind==='Damage'?'StockDamage':'StockCount',description:kind+' '+reference+' · '+product.slice(0,280),
            lines:[{accountCode:delta>0?inventory:expense,debit:value,credit:'0.00'},
                   {accountCode:delta>0?expense:inventory,debit:'0.00',credit:value}]});
          requireValue(!result.replayed,'Existing stock journal requires reconciliation.');
          journal={journalId,postingDate,unitCost:decimal(moneyCents(cost)),value};
        }
        requireValue(Number(row.quantity)+delta<=2147483647,'Stock total is too large.');
        if(variant)variant.quantity=after;
        await client.query('UPDATE products SET quantity=quantity+$3,variants_json=CASE WHEN $4::boolean THEN $5::jsonb ELSE variants_json END,updated_at=now() WHERE shop_id=$1 AND id=$2',[shopId,productId,delta,!!variant,JSON.stringify(variants)]);
        await client.query("INSERT INTO stock_logs(id,shop_id,date,product_id,product_name,type,quantity,reason,user_name,reference_id) VALUES ($1,$2,now(),$3,$4,'Stock Adjust',$5,$6,$7,$8)",['count-'+id,shopId,productId,product,delta,kind+' '+reference+' · '+note,actor,id]);
      }
    }
    entry={id,kind,day,journal,due,reference,status,actor,note,version:1,invoiceId,invoice,productId,product,variantId,serial,driver,vehicle,quantity,before,after,history:[{status,actor,at,note}]};
    await client.query('INSERT INTO ars_shop_records (id,shop_id,kind,ref,entry,creation) VALUES($1,$2,$3,upper($4),$5,$6)',[id,shopId,kind,reference,entry,{actor,input}]);
  }
  await client.query('INSERT INTO activity_logs(id,shop_id,date,user_name,role,action,details) VALUES ($1,$2,now(),$3,$4,$5,$6)',['register-'+id+'-'+entry.version,shopId,actor,role,entry.kind,entry.reference+' · '+entry.status]);
  await client.query('COMMIT');
  return entry;
 }catch(error){
   await client.query('ROLLBACK');
   if((error as {code?:string}).code==='23505')throw new RegisterError('Duplicate reference or serial number. Review existing records.');
   throw error;
 }finally{client.release();}
}
