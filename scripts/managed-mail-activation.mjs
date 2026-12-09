// Fresh-install activation only. The caller supplies the trusted live
// account/database identity, serialized admission and fenced DB publication.
// File evidence is retained before the owner can produce queued messages.
const accountIdValid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
import {createEmailDeliveryBinding,openEmailDeliveryGuard} from '../backend/services/businessEmailReplayGuard.mjs';
export async function activateManagedMail({root,bootstrapId,owner,database,consent,registration,bindingStore,stillCurrent,publishOwner}){
 if(consent!==true||!accountIdValid(bootstrapId)||owner?.role!=='Super Admin'||typeof stillCurrent!=='function'||typeof publishOwner!=='function')throw Error('Explicit protected activation required.');
 const check=async()=>{if(!await stillCurrent())throw Error('Local activation identity changed.');};
 await check();
 const proof=await registration.activationProof({owner,database});
 if(proof?.state!=='verified-staging'||!accountIdValid(proof.credentialId))throw Error('Verified managed registration required.');
 await check();
 // Stable revision makes an interrupted file-first activation exactly
 // retryable. Never replace an old SMTP guard or unrelated binding.
 let guard=await openEmailDeliveryGuard(root,bootstrapId,database,'managed');
 if(!guard){
  await createEmailDeliveryBinding(root,bootstrapId,database,'managed');
  guard=await openEmailDeliveryGuard(root,bootstrapId,database,'managed');
 }
 if(!guard)throw Error('Managed delivery evidence unavailable.');
 await check();
 const selectedOwner={...owner,revision:bootstrapId,verified:true,enabled:true};
 await bindingStore.retain({owner:selectedOwner,database,credentialId:proof.credentialId,ownerId:proof.ownerId,installationId:proof.installationId});
 await check();
 const selected=await bindingStore.open({owner:selectedOwner,database});
 if(!selected||selected.binding.credentialId!==proof.credentialId||selected.binding.ownerId!==proof.ownerId||selected.binding.installationId!==proof.installationId)throw Error('Managed activation selection unavailable.');
 await check();
 // Must use the original local account incarnation, database identity
 // and exact revision under the server's fenced owner transaction.
 if(!await publishOwner(selectedOwner,database))throw Error('Managed owner publication not confirmed.');
 return {state:'activated-staging'};
}
