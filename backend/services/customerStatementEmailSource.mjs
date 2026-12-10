import {previousCustomerStatementMonth} from './customerEmailStatements.mjs';
// Read only under the same repeatable-read transaction as the queue binding.
export async function readCustomerStatementEmailSource(c,j,readStatement){
 if(typeof readStatement!=='function'||j.kind!=='monthly-statement')throw Error('Trusted statement ledger required.');
 const rows=(await c.query("SELECT name,(NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day FROM customers WHERE shop_id=$1 AND id=$2 AND created_at=$3::timestamptz AND email=$4",[j.shop_id,j.customer_id,j.incarnation,j.recipient])).rows;
 const r=rows.length===1?rows[0]:null;
 if(!r||typeof r.name!=='string'||!r.name.trim()||r.name.length>160)throw Error('Statement customer unavailable.');
 const period=previousCustomerStatementMonth(r.day);
 if(j.source_id!==period.month)throw Error('Statement period no longer current.');
 const statement=await readStatement(c,j.shop_id,j.customer_id,r.day);
 if(statement?.month!==period.month||statement.from!==period.from||statement.to!==period.to||!Array.isArray(statement.entries)||(!statement.entries.length&&!statement.opening&&!statement.closing))throw Error('Statement no longer eligible.');
 return {...statement,customerName:r.name};
}
