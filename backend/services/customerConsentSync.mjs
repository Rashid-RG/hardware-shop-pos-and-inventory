// Repeat safely after offline failure or a lost response. Never sends mail.
export async function syncCustomerRevocations({guard,client,binding,allowed,current=allowed,limit=10}){
 if(typeof allowed!=='function'||typeof current!=='function'||!allowed()||!binding?.ownerId||!binding?.installationId||!binding?.credentialId||!binding?.email||typeof guard?.pendingRevocations!=='function'||typeof guard?.acknowledgeRevocation!=='function'||typeof client?.revokeCustomerConsent!=='function')return 'paused';
 const stillCurrent=async()=>allowed()&&await current()===true&&allowed();
 try{
  if(!await stillCurrent())return 'paused';
  const keys=await guard.pendingRevocations(binding.ownerId,limit);
  if(!await stillCurrent())return 'paused';
  for(const consentKey of keys){
   if(!await stillCurrent())return 'paused';
   const result=await client.revokeCustomerConsent({credentialId:binding.credentialId,expectedEmail:binding.email,expectedOwnerId:binding.ownerId,expectedInstallationId:binding.installationId,consentKey,stillCurrent});
   if(result?.state!=='revoked'||!await stillCurrent())return 'deferred';
   if(!await guard.acknowledgeRevocation(binding.ownerId,consentKey)||!await stillCurrent())return 'deferred';
  }
  return keys.length?'synchronized':'idle';
 }catch{return 'deferred';}
}
