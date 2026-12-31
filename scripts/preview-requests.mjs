// Shared by the desktop close guard and the server. Match the exact API path,
// never a request body, a query parameter or a generic "/review" suffix.
export function isCalculationRequest(method,path){
 return method==='POST' && (path==='/ars/payroll/calculate' ||
   path==='/ars/payroll/calculate-statutory' || path==='/reports/render-pdf');
}

// These previews take row locks. Their handlers roll back before returning,
// so keep tracking the database checkout until release, even on disconnect.
export function isLockingPreview(method,path){
 if(typeof path!=='string')return false;
 const parts=path.split('/');
 const id=parts.at(-2);
 if(parts[0]!==''||!id||id==='.'||id==='..'||!/^[A-Za-z0-9_.:-]{1,200}$/.test(id))return false;
 if(method==='POST')return parts.length===4&&parts[1]==='item-returns'&&parts[3]==='review';
 if(method!=='GET')return false;
 return (parts.length===4&&parts[1]==='transactions'&&parts[3]==='mixed-refund-preview')||
   (parts.length===5&&parts[1]==='ledger'&&['import-charge-recoveries','supplier-refunds'].includes(parts[2])&&parts[4]==='availability');
}
