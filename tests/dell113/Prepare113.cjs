// Dell TEST. The verification-only kit does not ship this builder.
'use strict';
const fs=require('node:fs'),{join,dirname,basename}=require('node:path');
const checks=require('./Verify113.cjs');
const {plain,checkFiles,ps,names,version,fingerprint,need,manifest,checkPrepared,inspect,observe,equal,setStep,failure}=checks;
async function build(project,parent,assets,recheck){
 checkFiles(project);plain(parent,true);await recheck();
 // Windows PowerShell 5.1 must be able to remove npm's long cache entries.
 // The installed script creates a unique ars-reverify-GUID under this parent.
 need(parent.length+225<260,'Temporary path too long for legacy cache cleanup');
 const local=fs.mkdtempSync(join(parent,'ARS113-'));
 console.log('Separate build folder:',basename(local));
 const state=join(local,'RS Nextward','ARS Distributor'),staged=join(state,'staged-releases',version),target=join(state,'prepared-releases',version);
 fs.mkdirSync(dirname(staged),{recursive:true});
 const write=(p,b)=>fs.writeFileSync(p,b,{flag:'wx',flush:true});
 write(join(state,'release-signing-public.pem'),assets.key);
 const archive=join(local,'input.zip');write(archive,assets.zip);
 need(fingerprint(archive)===manifest.sha256,'Archive copy differs');
 const vars={LOCALAPPDATA:local,ARS113_ZIP:archive,ARS113_STAGE:staged,TEMP:parent,TMP:parent};
 ps(project,". (Join-Path $tools 'expand-windows-release.ps1'); Expand-ArsRelease $env:ARS113_ZIP $env:ARS113_STAGE",vars);
 [assets.raw,assets.sig,assets.zip].forEach((b,i)=>write(join(staged,names[i]),b));
 checkFiles(project);await recheck();
 console.log('Building signed 1.1.3 separately. Keep this window open.');
 ps(project,"& (Join-Path $tools 'verify-windows-staged-release.ps1') -Version 1.1.3 -PrepareBuild -ApprovedManagedBuild",vars);
 ps(project,"& (Join-Path $tools 'verify-windows-prepared-release.ps1') -Version 1.1.3",vars);
 const fp=checkPrepared(target,assets);
 await recheck();
 return {local,target,fp};
}
async function main(){
 need(process.argv.length===2,'Unexpected arguments');
 const {local,project,assets,baseline,recheck,state,reg,backup}=await inspect();
 const disk=fs.statfsSync(local);
 need(disk.bavail*disk.bsize>=4*1024**3,'Less than 4 GiB free');
 console.log('Dell TEST only. Separate build requires internet for npm. No launch, restore or activation.');
 const rl=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
 let answer;
 try{answer=await rl.question('Type PREPARE 113 to build, or press Enter to stop: ');}finally{rl.close();}
 if(answer!=='PREPARE 113'){console.log('Stopped before build.');return;}
 setStep('separate Windows build and integrity check');
 const result=await build(project,local,assets,recheck);
 setStep('final read-only comparison');
 need(equal(await observe(state,reg,backup),baseline),'Original observation changed');
 await recheck();
 console.log('PREPARED ONLY | 1.1.3 | files:',result.fp.files,'| folder:',basename(result.local));
 console.log('Original 1.1.0 still selected. Recovery hold retained. Do not start ERP.');
}
if(require.main===module)main().catch(failure);
module.exports={...checks,build};
