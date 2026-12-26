// Dell TEST. Offline release verification, read-only observations and retained build verification.
// No recovery decision, launch, managed release publication or database restore.
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {join,dirname,basename}=path;
const {execFileSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const {createRequire}=require('node:module');
const {isDeepStrictEqual:equal}=require('node:util');
const env=process.env,version='1.1.3';
const manifest={commit:'3651fd157e0f0a8f72dbd4b87ee42477246017ec',notes:'',platform:'windows',product:'ARS Distributor',sha256:'2b45f4234231d9b1fb4cdf0bacde06a5edbed3e8491ef79fc9202a67dd67ae0c',version};
const trusted='5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6';
const pins={
 "windows-setup-destination.ps1": "7650ec9a310a2acc4c4a115a003fa51f98714c89af8f8c2b538c30a90e2d8228",
 "windows-installation-identity.ps1": "a057c70faa957117c745eedc70f65649e436fa0c406ef4d29653397432bbef90",
 "expand-windows-release.ps1": "f4811d9cf83f55c2b3b6a59e40db2f534bd719753ef6d3ad81de14cad37ee58f",
 "verify-windows-staged-release.ps1": "fedf9a1e484ca8dbd5fae1700524ca92cd79fdeafb88d09cd7bde4ce6f297df0",
 "verify-windows-prepared-release.ps1": "ad5ba53abca434deffe3543b3453d639a2b38b5b12bf0675a70e82cd85a95339",
 "windows-prepared-fingerprint.ps1": "d8d8a9ce9b9e2546f07b98f6c58eb3d10483158ead902e681564ccf4bb20e99e",
 "windows-detached-signature.ps1": "8bb1500783064e7146b91d8be3fa49121fd6a09342bc7aad484fe035b8315cfa",
 "verify-windows-signature.mjs": "1faea64bde81e2c1342c0aeda908613406bce01644109c4e67797e626c74b7f2",
 "writer-loss-database-inspection.mjs": "9c6987a7fdec940e306ef5e5787d662cb221cbdec9336bca7c257adb5d546488",
 "uninstall-table-fingerprints.mjs": "3283ea782af62fe03e7205eec1b773d2681c4dceb14e02a383cc8c05571a974a",
 "writer-loss-archive-uploads.mjs": "a55b0f367de621d0104aa43823688ee67fa2ddf0f15f8e5a7dc782a40188644b",
 "inspect-windows-archive-uploads.ps1": "c32f3336d2d0af099539a8f28051e0e6c53199ce1d5d683a35947fd0b283dd95",
 "installed-database-host.mjs": "75f88dad0674c7c16590d593dfe3c92eee7de82eff05a48908f5a179cdb4214b",
 "windows-maintenance-database-config.mjs": "edbb4a8b40922f660546e696f78dc4ff920ca016a75c1850565a28dfde8494a8"
};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const hex=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const parse=b=>JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
const tableDigest=t=>hash(JSON.stringify(Object.entries(t).sort(([a],[b])=>a<b?-1:a>b?1:0)));
class Stop extends Error {}
function need(ok,note){if(!ok)throw new Stop(note);}
function plain(p,folder=false){
 const s=fs.lstatSync(p);
 need(path.isAbsolute(p)&&same(fs.realpathSync.native(p),p)&&!s.isSymbolicLink()&&
   (folder?s.isDirectory():s.isFile()&&s.nlink===1),'Unexpected file type or link');
 return s;
}
function exists(p){try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
function read(p,limit=65536){
 const s=plain(p);need(s.size>0&&s.size<=limit,'File size outside bounds');
 const b=fs.readFileSync(p),after=plain(p);
 need(s.size===b.length&&['size','ino','dev','mtimeMs','ctimeMs'].every(k=>s[k]===after[k]),'File changed while reading');
 return b;
}
function fingerprint(p){
 const s=plain(p);need(s.size>0,'Empty archive');
 const f=fs.openSync(p,'r'),buf=Buffer.alloc(262144),h=crypto.createHash('sha256');
 try{
  const check=a=>need(['size','ino','dev','mtimeMs','ctimeMs'].every(k=>s[k]===a[k]),'Archive changed');
  check(fs.fstatSync(f));let total=0,n;
  while((n=fs.readSync(f,buf,0,buf.length,null))>0){total+=n;need(total<=s.size,'Archive grew');h.update(buf.subarray(0,n));}
  need(total===s.size,'Short archive');check(fs.fstatSync(f));check(plain(p));return h.digest('hex');
 }finally{fs.closeSync(f);}
}
function checkFiles(project){
 for(const [name,expected] of Object.entries(pins)){
  const raw=read(join(project,'scripts',name),1048576);
  need(hash(raw.toString('utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n'))===expected,'Installed tool differs: '+name);
 }
}
function release(folder,key,expectedKey=trusted){
 plain(folder,true);
 const raw=read(join(folder,'manifest.json')),sig=read(join(folder,'manifest.sig'),16384);
 const pub=crypto.createPublicKey(key);
 need(hash(pub.export({type:'spki',format:'der'}))===expectedKey,'Unexpected release trust');
 need(crypto.verify('sha256',raw,pub,sig),'Invalid release signature');
 need(equal(parse(raw),manifest),'Unexpected signed manifest');
 const zip=read(join(folder,'release.zip'),50000000);
 need(hash(zip)===manifest.sha256,'Wrong release archive');
 return {raw,sig,zip,key};
}
function quiet(state){
 const c=join(state,'desktop-control'),rt=join(state,'runtime');
 plain(state,true);plain(c,true);plain(rt,true);
 const names=fs.readdirSync(c);
 need(!names.some(n=>/^commit-intent-/i.test(n)),'Pending transaction marker');
 const busy=['activation','runtime-switch-journal','runtime-migration-interrupted','switch-journal','repair-operational-authorization','installed-update-pending','maintenance','maintenance-shutdown','maintenance-hold','handoff-pending','runtime-activation-interrupted','runtime-switch-intent','repair-interrupted','cloud-recovery-pending','installed-selected-release','installed-operational-release'];
 need(!busy.some(n=>exists(join(c,n+'.json'))),'Maintenance or release selection requires review');
 need(!['.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json','.ars-writer-cold-start.json'].some(n=>exists(join(rt,n))),'Recovery action already pending');
 for(const d of ['staged-releases','prepared-releases'])need(!exists(join(state,d,version)),'Existing managed 1.1.3 retained');
}
function incident(state){
 quiet(state);
 const rt=join(state,'runtime'),folder=join(rt,'recovery-backup-tests'),back=join(rt,'backups');
 const raw=read(join(rt,'.ars-writer-loss.json'),8192),id=hash(raw),i=parse(raw);
 need(i.schema===1&&['writer-lease-lost','interrupted-write'].includes(i.reason)&&i.reconciliationRequired===true&&Number.isSafeInteger(i.pid)&&i.pid>0&&Number.isFinite(Date.parse(i.recordedAt)),'Held writer incident differs');
 const drain=read(join(rt,'.ars-writer-drain.json')),d=parse(drain);
 need(d.schema===1&&d.kind==='incident-session-drained'&&d.incidentDigest===id&&d.pid===i.pid&&d.writerSessionClosed===true&&d.poolDrained===true&&d.ordinaryShutdownVerified===false&&d.startupAllowed===false&&d.recoveryAllowed===false,'Drain does not match incident');
 // Only a diagnostic for separate compilation. Never clear an interrupted write.
 let diagnostic=null;
 if(i.reason==='interrupted-write'){
  const control=join(state,'desktop-control'),inst=read(join(control,'instance.json')),instance=parse(inst);
  need(instance.schema===1&&instance.pid===i.pid&&/^ars-pos-[a-f0-9]{32}$/.test(instance.pipe),'Exception session mismatch');
  const suffix=instance.pipe.slice(8),cp=read(join(control,'session-checkpoint-'+suffix+'.json'));
  const diag=read(join(control,'session-diagnostic-'+suffix+'-uncaught-exception.json'));
  const a=parse(cp),b=parse(diag);
  need(a.schema===1&&a.kind==='windows-desktop-session-checkpoint'&&a.pid===i.pid&&a.pipe===instance.pipe&&
   a.phase==='busy'&&a.activationAllowed===false&&Number.isSafeInteger(a.sequence)&&a.sequence>=3&&
   b.schema===1&&b.kind==='windows-desktop-session-diagnostic'&&b.pid===i.pid&&b.pipe===a.pipe&&
   b.reason==='uncaught-exception'&&b.category==='unspecified'&&b.phase==='idle'&&b.sequence===a.sequence-1&&
   b.fault===false&&b.active===0&&b.backgroundStage==null&&b.startupAllowed===false&&b.recoveryAllowed===false&&
   b.automaticReplayAllowed===false&&equal(b.activeByCategory,{startup:0,database:0,request:0,background:0,unspecified:0})&&
   hash(JSON.stringify({...a,sequence:b.sequence,phase:'idle'})+'\n')===b.checkpointDigest,'Unresolved activity at exception');
  diagnostic=[hash(inst),hash(cp),hash(diag)];
 }
 plain(back,true);plain(folder,true);
 const reports=fs.readdirSync(folder).filter(n=>n.toLowerCase().endsWith('.json')).map(n=>read(join(folder,n))).map(b=>({r:parse(b),sha:hash(b)})).filter(x=>x.r.incidentDigest===id);
 need(reports.length>0&&reports.every(({r})=>Number.isFinite(Date.parse(r.recordedAt))),'Matching backup report unavailable');
 reports.sort((a,b)=>Date.parse(b.r.recordedAt)-Date.parse(a.r.recordedAt));
 const {r,sha}=reports[0];
 need(!reports[1]||Date.parse(r.recordedAt)>Date.parse(reports[1].r.recordedAt),'Ambiguous backup reports');
 need(r.schema===1&&r.state==='fresh-incident-backup-verified'&&r.observationOnly===true&&r.tableCount===125&&hex(r.tableSetDigest)&&r.startupAllowed===false&&r.recoveryAllowed===false&&r.liveRestorePerformed===false&&r.accountingVerified===false&&Date.parse(r.recordedAt)>=Date.parse(i.recordedAt)&&hex(r.archiveSha256)&&typeof r.archive==='string'&&/^ars-[a-zA-Z0-9_-]{1,180}-with-uploads\.dump$/.test(r.archive),'Backup verification report differs');
 const check=name=>{
  const p=join(back,name),parts=read(p+'.sha256',4096).toString().trim().split(/\s+/),digest=fingerprint(p);
  need((parts.length===1||(parts.length===2&&parts[1]===name))&&parts[0].toLowerCase()===digest,'Backup checksum mismatch');
  return digest;
 };
 need(check(r.archive)===r.archiveSha256,'Dump differs from restore report');
 const base=r.archive.slice(0,-5),z=base+'-uploads.zip',upload=check(z);
 let meta=null;
 if(base.includes('-v2-')||exists(join(back,base+'.manifest.json'))||exists(join(back,base+'.manifest.json.sha256'))){
  const m=base+'.manifest.json';meta=check(m);
  const b=read(join(back,m),16777216),v=parse(b);
  need(hash(b)===meta&&v.version===1&&v.archive===r.archive&&v.dumpSha256===r.archiveSha256&&v.tables&&Object.keys(v.tables).length===125&&tableDigest(v.tables)===r.tableSetDigest,'Source manifest mismatch');
 }
 quiet(state);
 return {id,diagnostic,drain:hash(drain),reportHash:sha,report:r,meta,archive:r.archive,inventory:{[z]:upload}};
}
async function compare(db,expected,r,inspect,fingerprintTables,snapshotCheck){
 async function check(){
  const a=await inspect(db,expected);
  need(a.state==='no-activity-observed'&&a.identityMatched===true&&a.otherSessions===0&&a.preparedTransactions===0&&a.applicationLocks===0,'Database identity, activity or pending transaction requires review');
 }
 await check();
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 let count;
 try{
  for(const s of ["SET LOCAL search_path=pg_catalog","SET LOCAL lock_timeout='2s'","SET LOCAL statement_timeout='15s'","SET LOCAL row_security=off"])await db.query(s);
  const settings=await db.query("SELECT current_setting('transaction_read_only')='on' AND current_setting('transaction_isolation')='repeatable read' AS ok");
  need(settings.rows[0]?.ok===true,'Read-only isolation unavailable');await check();
  const t=await fingerprintTables(db);
  need(Object.keys(t).length===125&&r.tableCount===125&&tableDigest(t)===r.tableSetDigest,'Database differs from verified restore');
  count=t.customers?.rows;
  need(Number.isSafeInteger(count)&&count>0,'Original customer table requires review');
  const empty='sales_transactions sales_transaction_items ars_invoice_requests ars_invoice_due_dates ars_gl_sales_returns customer_credit_payments supplier_payments ars_financial_movements ars_customer_cheques ars_supplier_cheques ars_historical_receivable_payments ars_historical_payable_payments ars_gl_journals ars_gl_lines ars_gl_import_settlements ars_gl_salary_payments ars_partner_capital_entries ars_editable_invoice_drafts';
  need(empty.split(' ').every(n=>t[n]?.rows===0),'Unexpected sales, payments, postings or invoice drafts');
  if(snapshotCheck)await snapshotCheck(db,t,expected);
 }finally{await db.query('ROLLBACK');}
 await check();return count;
}
function ps(project,command,extra={}){
 const exe=join(env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const vars={...env,...extra,ARS113_PROJECT:project};
 for(const k of Object.keys(vars))if(['path','psmodulepath'].includes(k.toLowerCase()))delete vars[k];
 vars.PSModulePath=join(dirname(exe),'Modules');
 vars.Path=[dirname(process.execPath),join(env.SystemRoot,'System32'),env.SystemRoot,dirname(exe)].join(';');
 execFileSync(exe,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',
  "$ErrorActionPreference='Stop'; $tools=Join-Path $env:ARS113_PROJECT 'scripts'; "+command],
  {cwd:project,env:vars,stdio:'inherit',windowsHide:true});
}
function identity(project,state){
 checkFiles(project);
 ps(project,". (Join-Path $tools 'windows-installation-identity.ps1'); $ok=Review-ArsInstallationIdentity $env:ARS113_PROJECT $env:ARS113_STATE; if (!$ok.installationIdentityMatched) {throw 'Mismatch'}",{ARS113_STATE:state});
}
const names=['.ars-release-manifest.json','.ars-release-manifest.sig','.ars-release.zip'];
function checkPrepared(folder,assets){
 for(const [i,b] of [assets.raw,assets.sig,assets.zip].entries())need(fingerprint(join(folder,names[i]))===hash(b),'Candidate evidence differs');
 need(parse(read(join(folder,'package.json'),1048576)).version===version,'Prepared version differs');
 plain(join(folder,'dist','server.cjs'));plain(join(folder,'dist','index.html'));
 const fp=parse(read(join(folder,'.ars-prepared-fingerprint.json')));
 need(fp.schema===1&&fp.algorithm==='sha256'&&hex(fp.digest)&&Number.isSafeInteger(fp.files)&&fp.files>0,'Invalid prepared fingerprint');
 return fp;
}
function registration(local,state){
 quiet(state);
 need(!exists(join(local,'ARS-Dell111-restore-feed.json')),'Earlier update session still pending');
 const feed=read(join(state,'release-feed-url.txt'));
 need(feed.toString().trim()==='https://ars-distributors-updates.onrender.com/windows/','Original Render address requires review');
 const reg=read(join(state,'runtime-registration.json')),r=parse(reg),project=r.project;
 const id=read(join(state,'installation-identity.json')),meta=parse(id);
 const binding=read(join(state,'desktop-control','database-binding.json'));
 need(r.kind==='windows-fresh-runtime-registration'&&r.activationAllowed===false&&same(r.runtime,join(state,'runtime'))&&r.installationIdentityDigest===hash(id)&&r.databaseBindingDigest===hash(binding)&&same(project,meta.installation),'Different installation registration');
 plain(project,true);
 need(parse(read(join(project,'package.json'),1048576)).version==='1.1.0'&&same(fingerprint(join(project,'PILOT-FILES.json')),meta.packageManifestDigest),'Expected original 1.1.0 TEST');
 return {project,reg:hash(reg),id:hash(id),binding:parse(binding),feed:hash(feed),config:fingerprint(join(state,'runtime','.env.local')),trust:hash(read(join(state,'release-signing-public.pem')))};
}
async function closed(){
 const net=require('node:net');
 await new Promise((resolve,reject)=>{
  const s=net.createConnection({host:'127.0.0.1',port:3000});
  const fail=()=>{s.destroy();reject(new Stop('Close ERP and preview normally, then wait for shutdown'));};
  s.setTimeout(3000,fail);s.once('connect',fail);s.once('error',e=>e.code==='ECONNREFUSED'?resolve():fail());
 });
}
async function observe(state,reg,backup,snapshotCheck){
 const project=reg.project,rt=join(state,'runtime');
 const load=name=>import(pathToFileURL(join(project,'scripts',name+'.mjs')).href);
 const tables=await load('uninstall-table-fingerprints');
 const uploads=await load('writer-loss-archive-uploads');
 const {inspectRecoveryDatabase}=await load('writer-loss-database-inspection');
 const host=await load('installed-database-host');
 const fromApp=createRequire(join(project,'package.json'));
 for(const name of ['dotenv','pg'])need(fromApp.resolve(name).toLowerCase().startsWith(join(project,'node_modules').toLowerCase()+path.sep),'Unexpected dependency location');
 const cfg=read(join(rt,'.env.local'));
 need(hash(cfg)===reg.config,'Configuration changed');
 const opts=host.installedDatabaseConnection('win32',fromApp('dotenv').parse(cfg));
 const expected=host.validateInstalledDatabaseBinding('win32',reg.binding);
 const archived=await uploads.observeWindowsArchivedUploads(rt,backup);
 const live=await tables.fingerprintRecoveryUploads(join(rt,'uploads'));
 need(tables.compareRecoveryUploads(archived,live)==='matched','Current uploads differ from ZIP');
 const db=new (fromApp('pg').Client)({...opts,options:'-c default_transaction_read_only=on -c statement_timeout=15000'});
 try{
  await db.connect();
  const customers=await compare(db,expected,backup.report,inspectRecoveryDatabase,tables.fingerprintPublicTables,snapshotCheck);
  console.log('Read-only match: 125 tables. Original customers:',customers,'| uploads matched:',live.fileCount);
  return {customers,uploads:live.digest};
 }finally{await db.end();}
}
let step='Windows environment';
async function inspect(snapshotCheck){
 need(process.platform==='win32'&&same(basename(env.USERPROFILE),'DELL')&&same(env.LOCALAPPDATA,join(env.USERPROFILE,'AppData','Local')),'Dell TEST Windows account required');
 need([22,24].includes(Number(process.versions.node.split('.')[0])),'Node 22.12+ or 24 required');
 need(!Object.keys(env).some(k=>/^(NODE_OPTIONS|NODE_PATH|NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED|ARS_RUNTIME_ROOT|PGHOST|PGSERVICE|PGOPTIONS|PGSSLMODE)$/i.test(k)&&env[k]),'Custom runtime settings detected');
 const local=env.LOCALAPPDATA,state=join(local,'RS Nextward','ARS Distributor');
 plain(local,true);await closed();
 step='original registration and update state';
 const reg=registration(local,state),project=reg.project;
 step='signed 1.1.3 release';
 const folder=join(local,'ARS-1.1.3-Signed-TEST-3651fd157e0f','windows');
 const assets=release(folder,read(join(state,'release-signing-public.pem')));
 need(hash(assets.key)===reg.trust,'Trust changed');
 console.log('Signed 1.1.3 and archive verified. Original Render address confirmed.');
 step='incident, drain and full backup';
 const backup=incident(state);
 console.log('Record type:',backup.diagnostic?'interrupted write with idle exception diagnostic':'writer lease loss');
 console.log('Recovery hold retained. Dump and uploads checksums match.');
 step='original 1.1.0 application files';
 console.log('Checking the original application. This can take several minutes.');
 identity(project,state);
 const recheck=async()=>{
  await closed();checkFiles(project);
  need(equal(registration(local,state),reg)&&equal(incident(state),backup),'Original evidence changed');
 };
 step='read-only database and upload comparison';
 await recheck();
 const baseline=await observe(state,reg,backup,snapshotCheck);
 await recheck();
 return {local,project,assets,baseline,backup,recheck,state,reg};
}
// Do not enumerate or remove the temporary build-home, even if cleanup failed.
// Verify the embedded signed ZIP in memory. Do not run code from the candidate.
const checkSource=String.raw`
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$target=$env:ARS113_TARGET
$zipPath=Join-Path $target '.ars-release.zip'
$sha=[Security.Cryptography.SHA256]::Create()
$stream=[IO.File]::Open($zipPath,'Open','Read','Read')
try {
  $digest=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant()
  if ($digest -cne $env:ARS113_HASH) {throw 'Release archive changed'}
  $stream.Position=0
  $zip=[IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Read,$true)
  try {
    $count=0
    foreach($entry in $zip.Entries) {
      if ($entry.FullName.EndsWith('/')) {continue}
      $file=[IO.Path]::GetFullPath([IO.Path]::Combine($target,$entry.FullName))
      if (!$file.StartsWith($target + '\',[StringComparison]::OrdinalIgnoreCase)) {throw 'Invalid source path'}
      $z=$entry.Open()
      try { $expected=[BitConverter]::ToString($sha.ComputeHash($z)) } finally { $z.Dispose() }
      $f=[IO.File]::Open($file,'Open','Read','Read')
      try {
        if ($f.Length -ne $entry.Length -or [BitConverter]::ToString($sha.ComputeHash($f)) -cne $expected) {throw 'Source mismatch'}
      } finally { $f.Dispose() }
      $count++
    }
    if (!$count) {throw 'Empty release'}
    Write-Host ('Source files matched to signed archive: ' + $count)
  } finally { $zip.Dispose() }
} finally { $stream.Dispose(); $sha.Dispose() }
`;
function retained(parent,name){
 need(typeof name==='string'&&/^ARS113-[A-Za-z0-9]{6}$/.test(name),'Expected an exact separate build name');
 plain(parent,true);
 let folder=parent;
 for(const part of [name,'RS Nextward','ARS Distributor','prepared-releases',version]){
  folder=join(folder,part);plain(folder,true);
 }
 return folder;
}
function verifyExisting(project,parent,name,assets){
 checkFiles(project);
 const target=retained(parent,name);
 const fp=checkPrepared(target,assets);
 const vars={LOCALAPPDATA:join(parent,name),ARS113_TARGET:target,ARS113_HASH:manifest.sha256};
 ps(project,"& (Join-Path $tools 'verify-windows-prepared-release.ps1') -Version 1.1.3",vars);
 ps(project,checkSource,vars);
 need(equal(fp,checkPrepared(target,assets))&&target===retained(parent,name),'Candidate changed during verification');
 return fp;
}
async function verifyMain(){
 need(process.argv.length===3,'Use the verification launcher');
 const name=process.argv[2];
 const {local,project,assets,baseline,backup,recheck,state,reg}=await inspect();
 need(backup.diagnostic&&baseline.customers===3,'Expected the same incident and original customer count');
 step='retained 1.1.3 fingerprint and signed source';
 console.log('Checking the existing build. No npm, rebuild, cleanup or activation.');
 const fp=verifyExisting(project,local,name,assets);
 await recheck();
 step='final read-only database and upload comparison';
 need(equal(await observe(state,reg,backup),baseline),'Original observation changed');
 await recheck();
 console.log('VERIFIED ONLY | 1.1.3 | files:',fp.files,'| customers:',baseline.customers);
 console.log('Original 1.1.0 remains selected. Recovery hold retained. Keep ERP closed.');
}
function failure(e){
 console.error('STOPPED | '+step+' | '+(e instanceof Stop?e.message:['ENOENT','EACCES','EPERM','ENOSPC','ECONNREFUSED','ETIMEDOUT'].includes(e.code)?e.code:'check failed'));
 console.error('Keep all files. No activation or recovery action requested.');process.exitCode=1;
}
if(require.main===module)verifyMain().catch(failure);
module.exports={manifest,hash,tableDigest,release,incident,compare,checkFiles,checkPrepared,identity,quiet,plain,ps,names,version,fingerprint,need,observe,equal,inspect,verifyExisting,retained,failure,setStep:v=>{step=v;}};
