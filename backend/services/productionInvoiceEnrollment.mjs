// Enrollment is an explicit offline-host operation. Checkout and startup only
// open existing evidence. Losing it requires review, never automatic repair.
import {lstat,mkdir,open,readFile,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {createManagedRegistration} from '../../scripts/managed-registration.mjs';
import {createCustomerDeliveryBinding,openCustomerDeliveryGuard,retainCustomerConsentRevocation} from './customerEmailReplayGuard.mjs';

async function directory(root,create=false){
 const dir=join(await realpath(root),'production-invoice-evidence');
 if(create)await mkdir(dir,{mode:0o700});
 const stat=await lstat(dir);
 if(!stat.isDirectory()||stat.isSymbolicLink()||await realpath(dir)!==dir)throw Error('Invalid invoice evidence directory.');
 return dir;
}
function identity({profile,owner,database}){
 if(!profile?.allowed()||owner?.verified!==true||owner.enabled!==true||owner.role!=='Super Admin'||
    owner.revision!==profile.scope.originalOwnerRevision)throw Error('Current verified owner required.');
 return JSON.stringify([1,profile.origin,profile.scope.setupId,owner.revision,profile.scope.activatedAt,
  database.database,database.system_identifier,database.database_oid]);
}
async function reviewed(options){
 const {profile,owner,database,store,client,stillCurrent}=options;
 const current=async()=>profile.allowed()&&await stillCurrent()===true&&profile.allowed();
 const registration=createManagedRegistration({origin:profile.origin,bootstrapId:profile.scope.setupId,store,client,stillCurrent:current});
 const proof=await registration.activationProof({owner,database});
 const binding={credentialId:proof.credentialId,ownerId:proof.ownerId,installationId:proof.installationId,
  ownerRevision:owner.revision,email:owner.email};
 if(proof.state!=='verified-staging'||binding.credentialId!==profile.scope.setupId||
    binding.installationId!==profile.scope.setupId||binding.ownerId!=='self_'+profile.scope.setupId||
    !await current()||(await client.invoiceReview(binding)).state!=='approved'||!await current())
  throw Error('Independent invoice device approval required.');
 return binding;
}
export async function enrollProductionInvoices(options){
 const {root,profile,database,confirmation,stillCurrent}=options;
 const record=identity(options);
 if(confirmation!=='ENROLL INVOICES '+profile.scope.setupId)throw Error('Confirm the reviewed invoice installation.');
 await reviewed(options);
 const dir=await directory(root,true);
 await createCustomerDeliveryBinding(dir,profile.scope.setupId,database);
 if(await stillCurrent()!==true||identity(options)!==record)throw Error('Enrollment identity changed.');
 const file=await open(join(dir,'enrollment.json'),'wx',0o600);
 try{await file.writeFile(record);await file.sync();}finally{await file.close();}
 return openProductionInvoices(options);
}
export async function openProductionInvoices(options){
 try{
  const {root,profile,database}=options,record=identity(options);
  const dir=await directory(root),path=join(dir,'enrollment.json'),stat=await lstat(path);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>2048||await readFile(path,'utf8')!==record)return null;
  const guard=await openCustomerDeliveryGuard(dir,profile.scope.setupId,database);
  if(!guard)return null;
  const binding=await reviewed(options);
  return profile.matches(binding,guard)&&identity(options)===record?{binding,guard}:null;
 }catch{return null;}
}
// Keep withdrawals independent of the network and of the current sending flag.
export async function retainProductionWithdrawal(root,scope){
 let dir;
 try{dir=await directory(root);}catch(error){if(error.code==='ENOENT')return false;throw error;}
 return retainCustomerConsentRevocation(dir,scope);
}
