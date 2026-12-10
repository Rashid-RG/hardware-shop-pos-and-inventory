// Bind the worker to the protected managed installation, not a browser request.
import {reminderKinds} from './customerEmailQueueSource.mjs';
import {returnEmailKinds} from './customerReturnEmailSource.mjs';
export function createCustomerFinancialAdapter({client,binding,shop}){
 if(typeof client?.customerFinancial!=='function'||!binding?.credentialId||!binding?.ownerId||!binding?.installationId||!binding?.email||!shop?.id||!shop?.name)throw Error('Protected managed customer binding required.');
 const call=async(operation,j,p,stillCurrent)=>{
  if(j.shopId!==shop.id||!['invoice','payment-receipt','refund-payment','fifo-receipt','registration','quotation','cheque-status','monthly-statement','settled-account',...reminderKinds,...returnEmailKinds].includes(j.kind)||p.recipient!==j.recipient||!p.transportSnapshot)return false;
  const r=await client.customerFinancial({credentialId:binding.credentialId,expectedEmail:binding.email,expectedOwnerId:binding.ownerId,expectedInstallationId:binding.installationId,customerEmail:j.recipient,kind:j.kind==='refund-payment'?'customer-refund-payment':j.kind==='fifo-receipt'?'customer-fifo-receipt':returnEmailKinds.includes(j.kind)?'customer-'+j.kind:j.kind==='settled-account'?'customer-settled-account':j.kind==='monthly-statement'?'customer-monthly-statement':reminderKinds.includes(j.kind)?'customer-'+j.kind:j.kind==='cheque-status'?'customer-cheque-status':j.kind==='quotation'?'customer-quotation':j.kind==='registration'?'customer-registration':j.kind==='invoice'?'customer-invoice':'customer-payment-receipt',operation,body:{binding:{shopId:j.shopId,customerId:j.customerId,preferenceRevision:j.preferenceRevision},sourceId:j.sourceId,shopName:shop.name,snapshot:p.transportSnapshot},stillCurrent});
  return r?.state===(operation==='inspect'?'authorized':'accepted');
 };
 return {inspect:(j,p,current)=>call('inspect',j,p,current),submit:(j,p,current)=>call('submit',j,p,current)};
}
