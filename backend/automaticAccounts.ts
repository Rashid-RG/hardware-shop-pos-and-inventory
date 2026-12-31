import type {PoolClient} from 'pg';
import {postJournal} from './ledgerPosting';

// An active shop may add a new account. Allocate a distinct subaccount in
// the same transaction without changing any established mapping.
export async function mapNewAccount(c:PoolClient,shop:string,id:string,name:string,actor:string,partner=false){
 const active=await c.query('SELECT 1 FROM ars_gl_cutover WHERE shop_id=$1 AND posting_enabled FOR SHARE',[shop]);
 if(!active.rowCount)return;
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ars-gl-mappings:'+shop]);
 const start=partner?310000:110000;
 for(const k of partner?['partnerCapital','partnerDrawings']:['financialAccount']){
   const {rows}=await c.query(`SELECT coalesce(max(code::int)+1,$2::int) AS next FROM ars_gl_accounts
     WHERE shop_id=$1 AND length(code)=6 AND code::bigint BETWEEN $2::int AND $2::int+89999`,[shop,start]);
   if(rows[0].next>=start+90000)throw Error('No unused ledger numbers in this group.');
   const code=String(rows[0].next);
   const label=(partner?(k==='partnerCapital'?'Capital · ':'Drawings · '):'')+name;
   await c.query('INSERT INTO ars_gl_accounts(shop_id,code,name,kind) VALUES($1,$2,$3,$4)',[shop,code,label.slice(0,160),partner?'Equity':'Asset']);
   await c.query(`INSERT INTO ars_gl_account_mappings(shop_id,mapping_kind,source_id,account_code,evidence,recorded_by)
     VALUES($1,$2,$3,$4,$5,$6)`,[shop,k,id,code,'Created with '+label.slice(0,160),actor]);
 }
}

export async function postAccountOpening(c:PoolClient,i:{id:string;shopId:string;accountId:string;amount:number;effectiveDate:string;recordedBy:string}){
 const {shopId,accountId,amount,effectiveDate,recordedBy}=i;
 const enabled=await c.query('SELECT 1 FROM ars_gl_cutover WHERE shop_id=$1 AND posting_enabled FOR SHARE',[shopId]);
 if(!enabled.rowCount)return;
 const {rows}=await c.query(`SELECT m.mapping_kind AS kind,a.code FROM ars_gl_account_mappings m JOIN ars_gl_accounts a
   ON a.shop_id=m.shop_id AND a.code=m.account_code AND a.active WHERE m.shop_id=$1 AND
   ((m.mapping_kind='financialAccount' AND m.source_id=$2 AND a.kind='Asset')
    OR (m.mapping_kind='capital' AND m.source_id='control' AND a.kind='Equity')) FOR SHARE OF a`,[shopId,accountId]);
 if(rows.length!==2)throw Error('Opening requires a mapped financial account and capital account.');
 const code=(kind:string)=>rows.find(r=>r.kind===kind).code;
 const value=Math.abs(amount).toFixed(2);
 await postJournal(c,{id:'fund-opening:'+i.id,shopId,sourceId:i.id,sourceKind:'FinancialOpening',actor:recordedBy,postingDate:effectiveDate,
   description:'Opening balance against capital · '+accountId,lines:[
    {accountCode:code('financialAccount'),debit:amount>0?value:'0',credit:amount<0?value:'0'},
    {accountCode:code('capital'),debit:amount>0?'0':value,credit:amount<0?'0':value}
   ]});
}
