import type {BusinessReport,ReportCell} from './businessReport';
export function reportMetricColumns(count:number){return Math.max(1,Math.min(5,count));}
export function formatReportValue(report:BusinessReport,value:ReportCell,index:number){
 return typeof value==='number'?value.toLocaleString('en-LK',{minimumFractionDigits:report.moneyColumns?.includes(index)?2:0,maximumFractionDigits:2}):String(value??'');
}
export function reportColumnWeights(report:BusinessReport){
 return report.headers.map((h,i)=>/^(bill no\.|invoice no\.?|invoice number|bill reference|invoice reference)$/i.test(h)?1.55:/customer|supplier|product|description|address|notes|recorded sales by/i.test(h)?1.65:report.moneyColumns?.includes(i)?1.18:/date/i.test(h)?1.05:/overdue days|^qty$|^u\/m$|^#$/i.test(h)?.75:1);
}
/** Reserve width for money, dates and invoice IDs where the page permits it.
 * Very wide reports retain wrapping; no identifiers are truncated. */
export function reportColumnWidths(report:BusinessReport,width:number,measure:(value:string)=>number){
 const weights=reportColumnWeights(report),sum=weights.reduce((a,b)=>a+b,0);
 const initial=weights.map(w=>width*w/sum);
 const mins=report.headers.map((h,i)=>{
  const important=report.moneyColumns?.includes(i)||/date|^bill no\.|^invoice no\.?$|^invoice number$|^bill reference$|^invoice reference$/i.test(h);
  // Keep the words in wide sales headings intact when the page permits it.
  const sales=report.title==='Sales performance report';
  const words=sales?h.split(/\s+/):[];
  const minimum=sales?Math.max(28,...words.map(word=>measure(word)*1.12+10)):35;
  if(!important&&!sales)return Math.min(initial[i],35);
  let required=minimum;
  for(const row of report.rows){
    const value=formatReportValue(report,row[i]??'',i);
    if(important)required=Math.max(required,measure(value)+9);
    else for(const word of value.split(/\s+/))required=Math.max(required,Math.min(80,measure(word)+10));
  }
  return Math.min(required,width*.23);
 });
 const total=mins.reduce((a,b)=>a+b,0);
 if(total>width)return initial;
 const flex=initial.map((w,i)=>Math.max(0,w-mins[i])),flexSum=flex.reduce((a,b)=>a+b,0);
 return mins.map((m,i)=>m+(width-total)*(flexSum?flex[i]/flexSum:weights[i]/sum));
}
/** Only explicitly additive registers get a total row. Never sum running
 * balances, rates, balances repeated on several rows, or arbitrary money fields. */
export function reportGrandTotal(report:BusinessReport):ReportCell[]|null{
 const expected:Record<string,string[]>={
  'customer outstandings — bill register':['Bill amount (LKR)','Paid (LKR)','Outstanding (LKR)'],
  'customer open balance statement':['Outstanding (LKR)'],
  'outstanding collection sheet':['Outstanding (LKR)']
 };
 const headers=expected[report.title.toLowerCase().trim()];
 if(!headers||!report.rows.length)return null;
 const indices=headers.map(h=>report.headers.indexOf(h));
 if(indices.some(i=>i<1||!report.moneyColumns?.includes(i)))return null;
 const result:ReportCell[]=report.headers.map(()=> '');
 result[0]='TOTAL';
 for(const i of indices){
  let cents=0;
  for(const row of report.rows){
   const v=row[i];
   if(typeof v!=='number'||!Number.isFinite(v)||!Number.isSafeInteger(Math.round(v*100))||Math.abs(v*100-Math.round(v*100))>0.0001)return null;
   cents+=Math.round(v*100);
   if(!Number.isSafeInteger(cents))return null;
  }
  result[i]=cents/100;
 }
 return result;
}
