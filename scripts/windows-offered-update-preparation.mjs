// Preparation-only orchestration for the native Windows update wizard.
// No activation, shutdown, recovery-marker changes or database restoration.
const stable=v=>typeof v==='string'&&/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
const failureReasons=new Set(['runtime','inputs','signature','manifest','checksum','extraction','dependencies','build','fingerprint']);
export function preparationFailureCode(error){
 const reason=typeof error?.failureReason==='string'&&failureReasons.has(error.failureReason)?error.failureReason:
  (typeof error?.stderr==='string'?error.stderr.match(/(?:^|\r?\n)ARS_PREPARATION_FAILURE=(runtime|inputs|signature|manifest|checksum|extraction|dependencies|build|fingerprint)(?:\r?\n|$)/)?.[1]:undefined);
 return reason?'ARS-PREP-'+reason.toUpperCase():'ARS-PREP-BLOCKED';
}
export async function prepareOfferedWindowsUpdate(version,{status,preflight,inventory,prepare,build,onProgress=()=>{}}){
 if(!stable(version))throw Error('Exact offered version required.');
 const check=async()=>{
  await preflight();
  const s=await status();
  if(s?.installationEnabled!==true||s.state!=='available'||s.version!==version||!stable(s.installedVersion))throw Error('Signed update offer or installation capability changed.');
  const a=s.installedVersion.split('.').map(Number),b=version.split('.').map(Number),i=b.findIndex((v,j)=>v!==a[j]);
  if(i<0||b[i]<=a[i])throw Error('Expected newer update.');
  return s.installedVersion;
 };
 const current=await check();
 const existing=await inventory(version);
 if(!existing.prepared){
  if(existing.staged){
   onProgress('Verifying staged signature and preparing build');
   const r=await build(version);
   if(r?.phase!=='build-staged')throw Object.assign(Error('Build preparation not verified.'),{failureReason:r?.failureReason});
  }else{
   onProgress('Downloading and verifying signed release');
   const r=await prepare(version,current,onProgress);
   if(r?.phase!=='build-staged'||r.version!==version)throw Object.assign(Error('Update preparation not verified.'),{failureReason:r?.failureReason});
  }
 }
 if((await check())!==current||!(await inventory(version)).prepared)throw Error('Prepared release or installed version changed.');
 // Presence is NOT provenance. The installed coordinator verifies the signed
 // source and local build independently before it is allowed to stop billing.
 return {schema:1,type:'result',mode:'prepare',version,prepared:true,activationAllowed:false,operationalReady:false};
}
