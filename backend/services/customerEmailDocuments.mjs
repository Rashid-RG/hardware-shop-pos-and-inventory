// Shared report descriptions for server-rendered customer attachments.
// No recipient information, internal cost or account credentials in reports.
const cents=n=>{if(typeof n!=='number'||!Number.isSafeInteger(Math.round(n*100))||n<0||Math.abs(n*100-Math.round(n*100))>0.00001)throw Error('Invalid document amount.');return Math.round(n*100);};
const name=v=>typeof v==='string'&&v.trim().length>0&&v.length<=200;
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export function buildCustomerQuotationReport(q){
 if(!name(q?.customerName)||!name(q.quoteNumber)||!day(q.day)||(q.validUntil!==null&&(!day(q.validUntil)||q.validUntil<q.day))||!Array.isArray(q.items)||!q.items.length||q.items.length>100)throw Error('Invalid saved quotation.');
 const rows=q.items.map((i,n)=>{
  if(i.lineMathVersion!==1||!name(i.productName)||!Number.isSafeInteger(i.quantity)||i.quantity<=0||cents(i.discount)>10000)throw Error('Invalid quotation line.');
  const gross=BigInt(cents(i.sellingPrice))*BigInt(i.quantity);
  const net=(gross*(10000n-BigInt(cents(i.discount)))+5000n)/10000n;
  const fixed=BigInt(cents(i.discountAmount??0));
  if(fixed>net||net-fixed>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Invalid quotation line discount.');
  return [n+1,i.productName,i.sellingUnitLabel||'Not recorded',i.quantity,i.sellingPrice,i.discount+'% / '+(i.discountAmount??0).toFixed(2),Number(net-fixed)/100];
 });
 const sum=rows.reduce((n,row)=>n+BigInt(cents(row[6])),0n);
 if(sum!==BigInt(cents(q.subtotal))||cents(q.discountAmount)>cents(q.subtotal)||cents(q.subtotal)-cents(q.discountAmount)+cents(q.tax)!==cents(q.total))throw Error('Quotation totals require reconciliation.');
 return {title:'Quotation '+q.quoteNumber,filename:'Quotation-'+q.quoteNumber.replace(/[^A-Za-z0-9_-]/g,'_').slice(0,90),period:'Prepared for: '+q.customerName+' | Issued: '+q.day+' | Valid until: '+(q.validUntil||'Not specified')+' | Quotation only - not an invoice or proof of payment.',headers:['#','Product','U/M','Qty','Rate (LKR)','Disc % / LKR','Amount (LKR)'],moneyColumns:[4,6],rows,summary:[{label:'Subtotal (LKR)',value:q.subtotal.toFixed(2)},{label:'Discount (LKR)',value:q.discountAmount.toFixed(2)},{label:'Tax (LKR)',value:q.tax.toFixed(2)},{label:'Total (LKR)',value:q.total.toFixed(2)}]};
}
export function buildCustomerMonthlyStatementReport(s,customerName){
 if(!name(customerName)||!day(s?.from)||!day(s.to)||s.from>s.to||s.from.slice(0,7)!==s.to.slice(0,7)||s.from.slice(8)!=='01'||new Date(Date.parse(s.to)+86400000).toISOString().slice(8,10)!=='01'||!Array.isArray(s.entries))throw Error('Invalid monthly statement.');
 let running=cents(s.opening),debit=0,credit=0,prior=s.from;
 const kinds=['Historical opening','Credit invoice','Credit repayment','Credit refund','Sales return','Collection refunded'];
 const rows=s.entries.map(e=>{
  if(!day(e.day)||e.day<prior||e.day>s.to||!kinds.includes(e.kind)||!name(e.reference))throw Error('Invalid statement movement.');
  prior=e.day;const d=cents(e.debit),c=cents(e.credit);
  if(d+c<=0||( ['Historical opening','Credit invoice','Collection refunded'].includes(e.kind)?c!==0:d!==0))throw Error('Invalid statement movement.');
  debit+=d;credit+=c;running+=d-c;
  if(![debit,credit,running].every(Number.isSafeInteger)||running<0||running!==cents(e.balance))throw Error('Statement running balance requires reconciliation.');
  return [e.day,e.kind,e.reference,e.debit,e.credit,e.balance];
 });
 if(debit!==cents(s.debit)||credit!==cents(s.credit)||running!==cents(s.closing))throw Error('Statement totals require reconciliation.');
 return {title:'Monthly customer account statement',filename:'Statement-'+s.from.slice(0,7),period:'Customer: '+customerName+' | '+s.from+' to '+s.to+' | Closing balance for this period, not necessarily the current amount due.',headers:['Date','Movement','Reference','Debit (LKR)','Credit (LKR)','Balance (LKR)'],moneyColumns:[3,4,5],rows,summary:[{label:'Opening outstanding (LKR)',value:s.opening.toFixed(2)},{label:'Debit movements (LKR)',value:s.debit.toFixed(2)},{label:'Credit movements (LKR)',value:s.credit.toFixed(2)},{label:'Closing outstanding (LKR)',value:s.closing.toFixed(2)}]};
}
export function customerPdfAttachment(pdf,filename){
 if(typeof filename!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(filename)||!Buffer.isBuffer(pdf)||pdf.length<10||pdf.length>5*1024*1024||pdf.subarray(0,5).toString()!=='%PDF-'||!pdf.subarray(-1024).toString().trimEnd().endsWith('%%EOF'))throw Error('Invalid customer PDF.');
 return {filename:filename+'.pdf',contentType:'application/pdf',content:pdf};
}
