// Repeat safely after offline failure or a lost response. Never sends mail.
export async function syncCustomerRevocations({guard,client,binding,allowed,limit=10}){
 if(typeof allowed!=='function'||!allowed()||!binding?.ownerId||!binding?.installationId||!binding?.credentialId||!binding?.email||typeof guard?.pendingRevocations!=='function'||typeof guard?.acknowledgeRevocation!=='function'||typeof client?.revokeCustomerConsent!=='function')return 'paused';
 try{
  const keys=await guard.pendingRevocations(binding.ownerId,limit);
  for(const consentKey of keys){
   if(!allowed())return 'paused';
   const result=await client.revokeCustomerConsent({credentialId:binding.credentialId,expectedEmail:binding.email,expectedOwnerId:binding.ownerId,expectedInstallationId:binding.installationId,consentKey,stillCurrent:allowed});
   if(result?.state!=='revoked'||!allowed())return 'deferred';
   if(!await guard.acknowledgeRevocation(binding.ownerId,consentKey))return 'deferred';
  }
  return keys.length?'synchronized':'idle';
 }catch{return 'deferred';}
}
