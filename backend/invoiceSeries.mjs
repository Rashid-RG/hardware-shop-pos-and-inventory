// The profile flag is assigned at first setup, never inferred from a trading
// name. Older installations keep their issued ARS numbering convention.
export function businessSeries(profiles,shopId){
 const profile=Array.isArray(profiles)&&profiles.find(p=>p?.id===shopId);
 if(!Array.isArray(profiles)||!profiles.some(p=>p?.profileInvoiceSeries===true))return 'ARS-INV';
 if(profile?.profileInvoiceSeries!==true||profiles.filter(p=>p?.id===shopId).length!==1)
   throw Error('Invoice branch is unavailable.');
 const prefix=profile.invoicePrefix;
 if(typeof prefix!=='string'||prefix.length>16||!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(prefix))
   throw Error('Check the invoice series in Company Profile.');
 return prefix;
}

// Must be called inside the existing sale transaction. There is still just
// one permanent company counter, even after a prefix change or branch switch.
export async function allocateInvoiceNumber(client,shopId,date){
 const {rows}=await client.query("SELECT shop_profiles FROM store_settings WHERE id='default' FOR SHARE");
 const prefix=businessSeries(rows[0]?.shop_profiles,shopId);
 const allocated=await client.query(`
   INSERT INTO ars_invoice_counter (id, last_number)
   SELECT 'sales', GREATEST(10009, COALESCE(MAX(
     CASE WHEN invoice_number ~ '^ARS-INV-([0-9]{2}-)?[0-9]{5,15}$'
       OR (left(invoice_number,length($1::text)+1)=$1||'-'
         AND substring(invoice_number FROM length($1::text)+2) ~ '^([0-9]{2}-)?[0-9]{5,15}$')
     THEN substring(invoice_number FROM '[0-9]+$')::bigint END),10009)) + 1
   FROM sales_transactions
   ON CONFLICT (id) DO UPDATE SET last_number =
     GREATEST(ars_invoice_counter.last_number + 1, EXCLUDED.last_number)
   RETURNING last_number
 `,[prefix]);
 const year=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Colombo',year:'2-digit'}).format(new Date(date));
 return prefix+'-'+year+'-'+allocated.rows[0].last_number;
}
