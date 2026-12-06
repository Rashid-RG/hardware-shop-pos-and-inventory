// A rehearsal result is evidence, not an activation grant.
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const image=x=>typeof x==='string'&&/^sha256:[a-f0-9]{64}$/.test(x);
const equal=(a,b)=>a&&b&&['project','version','digest','serverDigest'].every(k=>a[k]===b[k]);
export const requiredTables=['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'];
export function validateFinalCompatibilityReceipt(platform,receipt,request,tables){
 const flags=['authenticatedReadsPassed','authenticatedWritesPassed','backwardStartupPassed','backwardReadsPassed','backwardWritesPassed'];
 if(receipt?.schema!==1||receipt.kind!=='installed-final-compatibility-native'||receipt.activationAllowed!==false||receipt.activationApproved!==false||receipt.id!==request.id||receipt.backup!==request.backup||!equal(receipt.previous,request.previous)||!equal(receipt.candidate,request.candidate)||receipt.version!==request.candidate.version||typeof receipt.archiveSha256!=='string'||receipt.archiveSha256.toLowerCase()!==request.archiveSha256||!flags.every(k=>receipt[k]===true))throw Error('Final compatibility evidence incomplete or mismatched.');
 if(!requiredTables.every(k=>Number.isSafeInteger(tables?.[k]?.rows)&&tables[k].rows>=0&&receipt.restoredRowCounts?.[k]===tables[k].rows))throw Error('Restored row counts differ from final backup.');
 if(platform==='linux'){
  if(receipt.restoreTestPassed!==true||receipt.migrationCompatibilityPassed!==true||!hex(receipt.buildFingerprint)||!hex(receipt.previousBuildFingerprint))throw Error('Mint compatibility rehearsal incomplete.');
 }else if(platform==='win32'){
  if(receipt.offlineRestorePassed!==true||receipt.candidateStartupPassed!==true||receipt.historicalRowsCompared!==true||receipt.preparedDigest!==request.candidate.digest||!hex(receipt.previousBuildDigest)||!image(receipt.dependencyImageId)||!image(receipt.previousDependencyImageId)||receipt.dependencyImageId!==request.dependencyImage||receipt.previousDependencyImageId!==request.previousDependencyImage)throw Error('Windows compatibility rehearsal incomplete.');
 }else throw Error('Unsupported compatibility platform.');
 return true;
}
