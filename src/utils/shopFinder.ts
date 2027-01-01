import {tasks,allowedTask,type Task} from './workflowTasks.ts';
import type {Customer, Product, SalesTransaction, PurchaseOrder, Quotation} from '../types';
import {reportDay} from './reporting.ts';

export type FindMode = 'all'|'invoices'|'payment'|'stock'|'low';
export type Destination = {tab:'customers'|'inventory'; id:string; payment?:boolean};
export type SearchRecord={task:'quote'|'purchase'|'shipment'|'incoming'|'outgoing';recordId:string;reference:string;detail:string;shop:string};
type Entry = {record?:SearchRecord;kind:'invoice'|'customer'|'stock'|'task'; id:string; label:string; detail:string};
type Catalog = {
  orders?:PurchaseOrder[];quotes?:Quotation[];records?:SearchRecord[];
  shop:string; customers:Customer[]; products:Product[]; transactions:SalesTransaction[];
  allowed:readonly string[]; names:Record<string,string>;
};
const aliases:Record<string,string> = {
  dashboard:'daily work dashboard', pos:'new invoice sale billing',
  'customer-outstandings':'balance unpaid customer bills statement debt',
  outstandings:'outstanding unpaid bills',
  register:'manual entry warranty delivery notes',
  accounting:'ledger expenses journal',
  inventory:'adjust stock movement count damage shelf', reports:'sales analytics',
  'company-profile':'settings printer', customers:'phone customer profile',
};
const digits=(s:string)=>s.replace(/\D/g,'');
const normalize=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
export const rupees=(n:number)=>'Rs. '+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});

export function findEntries(c:Catalog, mode:FindMode, query:string):Entry[] {
  if(!c.shop)return [];
  const q=query.trim().toLowerCase(), key=normalize(q);
  const hits:{entry:Entry; rank:number}[]=[];
  function add(entry:Entry, ...fields:(string|undefined)[]){
    const values=[entry.label,...fields].filter((v):v is string=>!!v).map(v=>v.toLowerCase());
    const rank=!q?2:values.some(v=>v===q||key&&normalize(v)===key)?0:
      values.some(v=>v.startsWith(q))?1:values.some(v=>v.includes(q)||key&&normalize(v).includes(key))?2:3;
    if(rank<3)hits.push({entry,rank});
  }
  const can=(tab:string)=>c.allowed.includes(tab);
  if(mode==='all'&&q){
    const link=(r:SearchRecord)=>{
      if(r.shop!==c.shop||!allowedTask(r.task,c.allowed)||!r.reference)return;
      add({kind:'task',id:r.task+'/'+r.recordId,label:r.reference,detail:r.detail,record:r},r.detail);
    };
    for(const o of c.orders??[])link({shop:o.shopId||'',task:'purchase',recordId:o.id,reference:o.poNumber,detail:'Purchase order · '+o.supplierName+' · '+o.status});
    for(const t of c.quotes??[])link({shop:t.shopId||'',task:'quote',recordId:t.id,reference:t.quoteNumber,detail:'Quotation · '+t.customerName+' · '+t.status});
    for(const r of c.records??[])link(r);
  }
  if(mode==='all'&&q)for(const task of Object.keys(tasks) as Task[]){
    if(!allowedTask(task,c.allowed))continue;
    const [tab,label,keywords]=tasks[task];
    if(normalize(c.names[tab]||'')===normalize(label))continue;
    add({kind:'task',id:'task/'+task,label,detail:c.names[tab]||'Open workspace'},keywords);
  }
  if(mode==='all')for(const id of c.allowed){
    if(!c.names[id])continue;
    const keywords=Object.values(tasks).find(([tab,label])=>tab===id&&normalize(label)===normalize(c.names[id]))?.[2];
    add({kind:'task',id,label:c.names[id],detail:'Open workspace'},aliases[id],keywords);
  }
  if((mode==='all'||mode==='invoices')&&can('reports')){
    for(const t of c.transactions){
      if(t.shopId!==c.shop)continue;
      add({kind:'invoice',id:t.id,label:t.invoiceNumber,
      detail:[reportDay(t.date),t.customerName,rupees(t.total),t.status==='Refunded'?'Refunded':''].filter(Boolean).join(' · ')},
      t.customerName,t.customerPhone);
    }
  }
  if((mode==='all'||mode==='payment')&&can('customers')){
    for(const person of c.customers){
      if(person.shopId!==c.shop||person.id==='cust-walkin')continue;
      if(mode==='payment'&&!(Number(person.creditBalance)>0))continue;
      const phone=digits(person.phone||'');
      add({kind:'customer',id:person.id,label:person.name,
        detail:[person.phone, mode==='payment'?rupees(person.creditBalance!)+' outstanding':'Customer file'].filter(Boolean).join(' · ')},
        person.phone,phone.startsWith('94')?'0'+phone.slice(2):phone);
    }
  }
  if((mode==='all'||mode==='stock'||mode==='low')&&can('inventory')){
    for(const p of c.products){
      if(p.shopId!==c.shop||mode==='low'&&p.quantity>0&&p.quantity>p.reorderLevel)continue;
      add({kind:'stock',id:p.id,label:p.name,detail:[p.sku,p.quantity+' '+(p.sharedStockUnits?.baseUnit||'units'),p.location].filter(Boolean).join(' · ')},
        p.sku,p.barcode,p.brand,p.location,...(p.variants||[]).flatMap(v=>[v.name,v.sku,v.barcode]));
    }
  }
  return hits.sort((a,b)=>a.rank-b.rank).map(h=>h.entry);
}
