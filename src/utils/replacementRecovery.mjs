// Display an isolated drill only when the retained copy, drill and review agree.
// The server reopens the evidence and requires separate owner confirmation
// for maintenance. A browser summary never grants permission to switch data.
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const count=value=>typeof value==='string'&&/^\d{1,20}$/.test(value);
export const recoveryRows=[
 ['products','Products'],['customers','Customers'],['sales_transactions','Invoices'],
 ['sales_transaction_items','Invoice lines'],['purchase_orders','Purchase orders'],
 ['purchase_order_items','Purchase lines'],['supplier_payments','Supplier payments'],
 ['customer_credit_payments','Customer credit payments']
];
export function verifiedRecoveryReview(stem,data){
 const {copy,drill,review}=data||{};
 if(typeof stem!=='string'||stem.length>160||!/^ars-[a-z0-9_-]+-(with-uploads|database-only)$/i.test(stem)||data?.state!=='review-complete'||
    data.operationalRecoveryAuthorized!==false||copy?.stem!==stem||!uuid(copy.id)||
    typeof copy.verifiedAt!=='string'||!Number.isFinite(Date.parse(copy.verifiedAt))||
    !verifiedRecoveryComparison(copy,drill,review))return false;
 return true;
}

// Recheck the same receipt identifiers on a manual re-review as on the
// guided path. A local dump can have exactly the same name as a Drive copy.
export function verifiedRecoveryComparison(copy,drill,review){
 const stem=copy?.stem;
 if(!uuid(copy?.id)||typeof stem!=='string'||!stem||
    (drill?.copyId!==undefined&&drill.copyId!==copy.id)||
    (drill?.stem!==undefined&&drill.stem!==stem)||
    drill?.success!==true||drill.operationalRecoveryAuthorized!==false||!uuid(drill.drillId)||
    drill.isolation!=='separate-postgres-instance'||typeof drill.target!=='string'||
    review?.state!=='preflight-observed'||review.operationalRecoveryAuthorized!==false||
    review.drillId!==drill.drillId||review.copyId!==copy.id||review.stem!==stem||
    typeof review.handoffEvidenceReady!=='boolean'||typeof review.existingCoreRecords!=='boolean'||
    !Array.isArray(review.blockers)||!review.blockers.every(v=>typeof v==='string'))return false;
 for(const [name] of recoveryRows){
  if(!count(review.currentCounts?.[name])||!count(review.restoredCounts?.[name])||
     review.restoredCounts[name]!==drill.recordCounts?.[name])return false;
 }
 if(review.existingCoreRecords!==recoveryRows.some(([name])=>BigInt(review.currentCounts[name])>0n))return false;
 const restored=review.restoredCounts;
 if(drill.counts?.products!==restored.products||drill.counts?.customers!==restored.customers||
    drill.counts?.sales!==restored.sales_transactions||drill.uploadArchiveChecked!==review.archiveIncludesUploads||
    (drill.businessIntegrity&&(!drill.businessIntegrity.accounting||!drill.businessIntegrity.packaging)))return false;
 if(review.handoffEvidenceReady){
  if(drill.includesUploads!==true||drill.uploadArchiveChecked!==true)return false;
  for(const evidence of [review,drill]){
   if(evidence.sourceEvidence?.sourceComparison!=='all-public-tables-matched'||
      evidence.businessIntegrity?.accounting?.status!=='structural-check-passed'||
      evidence.businessIntegrity?.packaging?.status!=='structural-check-passed')return false;
  }
 }
 return true;
}

export function verifiedTestSource(archive,copy,result){
 if(result?.success!==true||result.operationalRecoveryAuthorized!==false||
    typeof result.target!=='string'||!result.target||
    !['products','customers','sales'].every(k=>count(result.counts?.[k])))return false;
 if(copy){
  return !archive&&uuid(copy.id)&&typeof copy.stem==='string'&&!!copy.stem&&
   result.copyId===copy.id&&result.stem===copy.stem&&uuid(result.drillId)&&
   result.isolation==='separate-postgres-instance'&&result.archive===undefined&&
   result.includesUploads===copy.stem.endsWith('-with-uploads')&&result.uploadArchiveChecked===result.includesUploads&&
   !!result.businessIntegrity?.accounting&&!!result.businessIntegrity?.packaging;
 }
 return typeof archive==='string'&&!!archive&&result.archive===archive&&
  result.includesUploads===archive.endsWith('-with-uploads.dump')&&
  result.isolation===undefined&&result.copyId===undefined&&result.drillId===undefined&&result.stem===undefined;
}

export function countComparison(review){
 if(!review||!recoveryRows.every(([k])=>count(review.currentCounts?.[k])&&count(review.restoredCounts?.[k])))return '';
 const changes=recoveryRows.filter(([key])=>review.currentCounts[key]!==review.restoredCounts[key]);
 return changes.length?'Counts differ for '+changes.map(([,label])=>label).join(', ')+'. Check entries made after the backup.':
  'All eight record counts match. Check amounts and uploaded files separately.';
}
