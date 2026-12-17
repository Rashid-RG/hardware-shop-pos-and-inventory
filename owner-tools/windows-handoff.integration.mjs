// GitHub-hosted Windows only. No real setup, network, account or database.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtemp,readFile,writeFile,rm,mkdir,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {initialize} from './issue-pilot-license.mjs';
import {windowsPilotActivation} from '../backend/businessActivation.mjs';

if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')
 throw Error('Requires a disposable hosted Windows runner.');
const base=await mkdtemp(join(process.env.RUNNER_TEMP,'RSN rehearsal '));
const pass=randomBytes(32).toString('hex');
async function ps(command,input=''){
 const script=join(base,'probe.ps1');
 await writeFile(script,"$ErrorActionPreference='Stop'; $fixture=$PSScriptRoot\n"+command);
 const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File',script],
  {input:input+'\n',encoding:'utf8',timeout:30000});
 if(result.status!==0)throw Error('Windows rehearsal failed: '+result.stderr.replaceAll(pass,'[redacted]').slice(0,600));
}
try{
 const dir=join(base,'owner');
 await initialize(dir,pass);
 const key=(await readFile(join(dir,'rsn-test-public.txt'),'utf8')).trim();
 const wizard=await readFile('scripts/setup-wizard.ps1','utf8');
 const start=wizard.indexOf(' $password=New-Secret');
 const end=wizard.indexOf(" Write-ArsSetupCheckpoint 'credentials-created'",start);
 assert.ok(start>=0&&end>start);
 const credentials=wizard.slice(start,end);
 for(const variant of ['ordinary','licensed','altered']){
  const root=join(base,variant);
  await mkdir(root);
  if(variant!=='ordinary')await writeFile(join(root,'rsn-pilot-issuer.txt'),key);
  await ps(`
   $root=Join-Path $fixture '${variant}'
   . ./scripts/windows-setup-destination.ps1
   # Load only the real helper used by the credential block, without running setup.
   $tokens=$null
   $errors=$null
   $ast=[System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path './scripts/setup-wizard.ps1').Path,[ref]$tokens,[ref]$errors)
   if ($errors.Count) { throw 'Setup wizard parse failure.' }
   $helper=$ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-ArsFreshTestMail'},$true)
   if (!$helper) { throw 'Fresh TEST mail helper missing from wizard.' }
   . ([scriptblock]::Create($helper.Extent.Text))
   function New-Secret { return ('a'*96) }
   $manifest=@{}
   $pub=Join-Path $root 'rsn-pilot-issuer.txt'
   if(Test-Path -LiteralPath $pub){
    $manifest['rsn-pilot-issuer.txt']=@{sha256=(Get-FileHash -LiteralPath $pub -Algorithm SHA256).Hash}
   }
   $manifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'PILOT-FILES.json')
   if ('${variant}' -eq 'altered') { [IO.File]::WriteAllText($pub,('X'*60)) }
   try {
    ${credentials}
   } catch {
    if ('${variant}' -ne 'altered' -or $_.Exception.Message -ne 'Invalid TEST public issuer.') { throw }
   }
  `);
  if(variant==='altered'){
   assert.ok(!(await readdir(root)).includes('.env.local'));
   continue;
  }
  const cfg=parseEnv(await readFile(join(root,'.env.local'),'utf8'));
  assert.equal(Object.keys(cfg).some(k=>k.startsWith('ARS_MANAGED_MAIL_')),false,'No mail profile supplied');
  const open=()=>windowsPilotActivation(root,cfg,cfg.DATABASE_URL,process.platform);
  if(variant==='ordinary'){assert.equal(open(),null);continue;}
  const {request}=await open().setupStatus();
  await writeFile(join(base,'request.json'),JSON.stringify(request));
  await ps(`
   . ./owner-tools/License-Manager.ps1 -CheckUI
   $params=@{action='review';dir=(Join-Path $fixture 'owner');path=(Join-Path $fixture 'request.json')}
   $phrase=[Console]::ReadLine()
   if($phrase.Length -ne 64){throw 'No fixture passphrase received.'}
   $reviewed=Invoke-LicenseOperation $params
   $out=Invoke-LicenseOperation (@{action='issue';dir=$params.dir;path=$params.path;confirmed=$reviewed;days=7;passphrase=$phrase})
   $check=Invoke-LicenseOperation (@{action='check';dir=$params.dir;path=$params.path;file=$out.output})
   $inventoryResult=Invoke-LicenseOperation @{action='register';dir=$params.dir;folder=$fixture}
   if($inventoryResult.rows.Count -ne 1 -or $inventoryResult.rows[0].state -ne 'Due soon'){throw 'Missing renewal reminder.'}
   Show-LicenseRegister $fixture $inventoryResult -Probe
   $report=Invoke-LicenseOperation @{action='reminders';dir=$params.dir;folder=$fixture}
   if((Get-Content -LiteralPath $report.output -Raw) -match "Demo Traders|Awaiting reply|RSN-TEST-101|120005"){throw "Private fields in report."}
   $pending=@(Import-Csv -LiteralPath $report.output)
   if($pending.Count -ne 1 -or $pending[0].'Business ID' -cne $reviewed.businessId){throw 'Reminder report mismatch.'}
   $sent=Invoke-LicenseOperation @{action='copy';dir=$params.dir;folder=$fixture;path=$params.path;serial=$check.serial;destination=$fixture}
   if(!(Test-Path -LiteralPath $sent.output)){throw 'Missing delivery file.'}
   $store=Join-Path $fixture 'probe-notes'
   $row=$inventoryResult.rows[0]
   $issuer=$inventoryResult.issuer
   $prior=Read-OwnerBusiness $store $issuer $row.businessId
   $denied=$false
   try { [void](Invoke-PaidRenewal $store $issuer $row $prior 'RSN-TEST-101' $params.dir $fixture $phrase) } catch { $denied=($_.Exception.Message -eq 'Receipt no longer eligible.') }
   if(!$denied){throw 'Voided receipt accepted.'}
   $change=@{kind='record';reference='TEST-EXTEND';amount=[decimal]100;received='2025-01-01';until=[datetime]::UtcNow.AddDays(60).ToString('yyyy-MM-dd')}
   $paid=Save-OwnerBusiness $store $issuer $row $prior 'Demo Traders' 'Pilot' 'Awaiting reply' $change
   $renewed=Invoke-PaidRenewal $store $issuer $row $paid 'TEST-EXTEND' $params.dir $fixture $phrase
   $checkedAgain=Invoke-LicenseOperation @{action='check';dir=$params.dir;path=$params.path;file=$renewed.output}
   if($checkedAgain.expiresUtc -cne ($change.until+'T18:30:00.000Z')){throw 'Renewal expiry mismatch.'}
   if(!$check.serial -or $check.businessId -cne $reviewed.businessId){ throw 'Review mismatch.' }
  `,pass);
  const files=(await readdir(base)).filter(name=>/^RSN-TEST-[0-9a-f]{32}\.json$/.test(name));
  assert.equal(files.length,2);
  const records=await Promise.all(files.map(async f=>JSON.parse(await readFile(join(base,f),'utf8'))));
  records.sort((a,b)=>a.grant.expiresAt-b.grant.expiresAt);
  const [record,renewed]=records;
  assert.ok(!JSON.stringify(renewed).includes('TEST-EXTEND'));
  const original='RSN-TEST-'+record.grant.serial+'.json';
  const delivery=join(base,'RSN-delivery-'+record.grant.serial);
  assert.deepEqual(await readdir(delivery),[original]);
  assert.deepEqual(JSON.parse(await readFile(join(delivery,original),'utf8')),record);
  assert.equal(record.grant.expiresAt-record.grant.issuedAt,7*86400000);
  assert.equal((await open().activate(record)).state,'verified');
  assert.equal((await open().setupStatus()).state,'verified');
 }
 console.log('Windows ordinary, licensed and tampered issuer handoffs passed.');
}finally{await rm(base,{recursive:true,force:true});}
