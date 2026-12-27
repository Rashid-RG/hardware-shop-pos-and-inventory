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
