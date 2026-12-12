import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,mkdirSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
test('original release returns the exact verified installation digest, not an unchecked second scan',()=>{
 const s=read('windows-installed-release-review.ps1'),i=read('windows-installation-identity.ps1');
 assert.match(s,/Review-ArsInstallationIdentity \$Project \$State -IncludeVerifiedDigest/);
 assert.doesNotMatch(s,/\(Get-ArsInstallationIdentity \$Project \$State\)\.applicationTreeDigest/);
 assert.match(i,/\$result\['applicationTreeDigest'\]=\$observed\.applicationTreeDigest/);
});
test('prepared hashing still reads full contents and refuses changed file metadata and links',()=>{
 const s=read('windows-prepared-fingerprint.ps1');
 assert.match(s,/sha\.ComputeHash\(stream\)/);
 assert.match(s,/Parallel\.ForEach\(work, new ParallelOptions \{ MaxDegreeOfParallelism = workers \}/);
 assert.match(s,/workers < 1 \|\| workers > 8/);
 assert.match(s,/Math\]::Min\(8,/);
 assert.match(s,/FileShare\.Read/);
 assert.match(s,/file\.Refresh\(\)/);
 assert.match(s,/file\.LastWriteTimeUtc != modified/);
 assert.match(s,/Prepared release contains a reparse point/);
 assert.match(s,/records\.Sort\(StringComparer\.Ordinal\)/);
 const reviewer=read('windows-installed-release-review.ps1');
 assert.equal((reviewer.match(/Assert-ArsPreparedFingerprint \$Project/g)||[]).length,2);
 assert.match(reviewer,/Invoke-ArsPublisherSnapshot \$Project \$trust/);
 assert.match(reviewer,/Assert-ArsPublisherTree \$clean \$Project/);
});
test('Windows fingerprint matches independent canonical SHA-256 and rejects same-length tampering',{skip:process.platform!=='win32'},()=>{
 const root=mkdtempSync(join(tmpdir(),'ars-fingerprint-'));
 const script=fileURLToPath(new URL('../scripts/windows-prepared-fingerprint.ps1',import.meta.url));
 const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const sha=b=>createHash('sha256').update(b).digest('hex');
 const files={'a.txt':Buffer.from('hello'),'z/x.bin':Buffer.from([0,1,2,255]),'z/empty':Buffer.alloc(0)};
 const lines=Object.entries(files).map(([p,b])=>p+'\t'+b.length+'\t'+sha(b)).sort();
 const expected={schema:1,algorithm:'sha256',files:lines.length,digest:sha(lines.join('\n'))};
 try{
  mkdirSync(join(root,'z'));for(const [p,b] of Object.entries(files))writeFileSync(join(root,p),b);
  writeFileSync(join(root,'.ars-prepared-fingerprint.json'),JSON.stringify(expected));
  const run=()=>spawnSync(ps,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',"$ErrorActionPreference='Stop'; . '"+script.replaceAll("'","''")+"'; Assert-ArsPreparedFingerprint '"+root.replaceAll("'","''")+"' | ConvertTo-Json -Compress"],{encoding:'utf8',timeout:30000,windowsHide:true});
  let r=run();assert.ifError(r.error);assert.equal(r.status,0,r.stderr);assert.deepEqual(JSON.parse(r.stdout),expected);
  writeFileSync(join(root,'a.txt'),'world');r=run();assert.ifError(r.error);assert.notEqual(r.status,0);assert.match(r.stderr,/Prepared release fingerprint mismatch/);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('migration uses corrected verifier in development bootstrap and signed native toolkit',()=>{
 for(const p of ['review-windows-coordinator-migration-candidate.ps1','review-windows-coordinator-migration-recovery.ps1','windows-coordinator-migration-prepare.ps1']){
  const s=read(p);
  assert.ok(s.includes("Join-Path $PSScriptRoot 'windows-installed-release-review.ps1'"),p);
  assert.ok(!s.includes("Join-Path $original 'scripts\\\\windows-installed-release-review.ps1'"),p);
 }
 const worker=read('windows-installed-update-native.ps1'),host=read('windows-installed-native-host.mjs');
 assert.ok(worker.includes("Join-Path $toolkitScripts 'windows-installed-release-review.ps1'"));
 assert.ok(worker.includes("Join-Path $lifecycleScripts 'windows-installed-lifecycle.ps1'"));
 assert.ok(host.includes("const reviewRoot=migrationReview?join(loc.state,'prepared-releases',migrationReview.version):toolProject;"));
 assert.ok(host.includes("const migration=await authenticateMigration();"));
 assert.ok(host.includes("report('verifying-'+role+'-release')"));
});

test('migration shutdown allows bounded full release authentication while ordinary deadline stays unchanged',()=>{const s=read('windows-installed-native-host.mjs');assert.match(s,/version:previous\.version,recover\},\(migrationReview\|\|managedTest\)\?WINDOWS_MIGRATION_REVIEW_TIMEOUT_MS:300000\)/);});

test('release reviewer contains exactly one intact original identity guard and maintenance review',()=>{
 const s=read('windows-installed-release-review.ps1');
 assert.equal(s.split('function Get-ArsInstalledReleaseReview(').length-1,1);
 assert.equal(s.split('function Get-ArsMaintenanceToolkitReview(').length-1,1);
 assert.ok(s.includes("if ($identity.installationIdentityMatched -ne $true -or $identity.applicationTreeDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Original installation identity differs.'}"));
 assert.equal(s.split("$provenance='retained-initial-installation'").length-1,1);
});
test('all changed migration PowerShell sources parse on Windows before physical acceptance',{skip:process.platform!=='win32'},()=>{
 const dir=fileURLToPath(new URL('../scripts/',import.meta.url));
 const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const command="$ErrorActionPreference='Stop'; Get-ChildItem -LiteralPath '"+dir.replaceAll("'","''")+"' -Recurse -Filter '*.ps1' | ForEach-Object { $tokens=$null; $errorsFound=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($_.FullName,[ref]$tokens,[ref]$errorsFound); if($errorsFound){throw ($_.Name+': '+($errorsFound.Message -join '; '))} }; 'ALL POWERSHELL SCRIPTS PARSED'";
 const result=spawnSync(ps,['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',timeout:120000,windowsHide:true});
 assert.ifError(result.error);assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/ALL POWERSHELL SCRIPTS PARSED/);
});

test('compiled publisher comparison rejects changed, missing, extra and linked source entries',{skip:process.platform!=='win32'},()=>{
 const root=mkdtempSync(join(tmpdir(),'ars-publisher-compiled-'));
 const script=fileURLToPath(new URL('../scripts/windows-prepared-fingerprint.ps1',import.meta.url));
 const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const clean=join(root,'clean'),project=join(root,'project');
 const quote=p=>"'"+p.replaceAll("'","''")+"'";
 try{
  for(const dir of [clean,project]){mkdirSync(join(dir,'scripts'),{recursive:true});writeFileSync(join(dir,'scripts','file.js'),'hello');}
  mkdirSync(join(project,'dist'));writeFileSync(join(project,'dist','server.cjs'),'generated');
  mkdirSync(join(project,'node_modules'));writeFileSync(join(project,'node_modules','module.js'),'dependency');
  writeFileSync(join(project,'.ars-release.zip'),'retained');
  const run=()=>spawnSync(ps,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',"$ErrorActionPreference='Stop'; . "+quote(script)+"; Assert-ArsPublisherTree "+quote(clean)+" "+quote(project)+"; 'OK'"],{encoding:'utf8',timeout:30000,windowsHide:true});
  let r=run();assert.ifError(r.error);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/OK/);
  writeFileSync(join(project,'scripts','file.js'),'world');r=run();assert.ifError(r.error);assert.notEqual(r.status,0);assert.match(r.stderr,/Signed source file differs/);
  rmSync(join(project,'scripts','file.js'));r=run();assert.ifError(r.error);assert.notEqual(r.status,0);
  writeFileSync(join(project,'scripts','file.js'),'hello');
  writeFileSync(join(project,'scripts','extra.js'),'extra');r=run();assert.ifError(r.error);assert.notEqual(r.status,0);assert.match(r.stderr,/Unexpected prepared source file/);
  rmSync(join(project,'scripts','extra.js'));symlinkSync(join(clean,'scripts'),join(project,'linked'),'junction');
  r=run();assert.ifError(r.error);assert.notEqual(r.status,0);assert.match(r.stderr,/Linked prepared release entry/);
 }finally{rmSync(root,{recursive:true,force:true});}
});
