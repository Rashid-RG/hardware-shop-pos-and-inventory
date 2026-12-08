import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fingerprintRecoveryUploads,fingerprintPublicTables,fingerprintRecoveryCatalog,compareRecoveryCatalog} from '../scripts/uninstall-table-fingerprints.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {restoredSourceEvidence} from '../scripts/cloud-recovery-source-verification.mjs';
import {observeRestoredCandidate} from '../scripts/cloud-recovery-restored-candidate.mjs';
import {switchCloudRecoveryUploads} from '../scripts/cloud-recovery-upload-switch.mjs';
import {executeCloudCutoverRehearsal,executeInstalledCloudCutover} from '../scripts/cloud-recovery-cutover-rehearsal.mjs';
import {prepareWindowsCloudRegistrationPair,classifyWindowsCloudRegistration} from '../scripts/windows-cloud-registration-pair.mjs';
import {switchDisposableWindowsCloudRegistration,switchInstalledWindowsCloudRegistration} from '../scripts/windows-cloud-registration-switch-rehearsal.mjs';
import {withDisposableCloudClusterFence,withInstalledCloudClusterFence,assertInstalledCloudClusterScope} from '../scripts/cloud-recovery-cluster-fence.mjs';
import {withMaintenanceSession} from '../scripts/database-maintenance-session.mjs';
import {withMaintenanceTableFence} from '../scripts/database-maintenance-table-fence.mjs';
import pg from 'pg';
import {databaseCutoverNames,recoveryDatabaseNames,classifyDatabaseCutover,switchDisposableCloudDatabase,switchInstalledCloudDatabase} from '../scripts/cloud-recovery-database-switch.mjs';
const recoveryId='a'.repeat(32),names=databaseCutoverNames(recoveryId);
const pair={recoveryId,previousOid:'10001',candidateOid:'10002'};
const row=(name,oid,allowConnections=false)=>({name,oid,allowConnections});
test('classify only the exact original and candidate OIDs',()=>{
 assert.equal(classifyDatabaseCutover([row(names.active,pair.previousOid),row(names.candidate,pair.candidateOid)],pair),'previous');
 assert.equal(classifyDatabaseCutover([row(names.active,pair.candidateOid),row(names.previous,pair.previousOid)],pair),'candidate');
 assert.throws(()=>classifyDatabaseCutover([row(names.active,'10003'),row(names.candidate,pair.candidateOid)],pair));
 assert.throws(()=>classifyDatabaseCutover([row(names.active,pair.previousOid),row(names.active,pair.candidateOid)],pair));
 const between=[row(names.previous,pair.previousOid),row(names.candidate,pair.candidateOid)];
 assert.throws(()=>classifyDatabaseCutover(between,pair));
 assert.equal(classifyDatabaseCutover(between,{...pair,allowBetween:true}),'between');
 assert.throws(()=>classifyDatabaseCutover([row(names.previous,pair.previousOid,true),between[1]],{...pair,allowBetween:true}));
 assert.throws(()=>classifyDatabaseCutover([row(names.previous,'10003'),between[1]],{...pair,allowBetween:true}));
 assert.throws(()=>databaseCutoverNames('invalid'));
});
test('installed database profile accepts only the generated installed pair',()=>{
 const installed={...pair,recoveryId:'12345678-1234-4123-8123-123456789abc',profile:'installed-windows'};
 const n=recoveryDatabaseNames(installed.recoveryId,installed.profile);
 assert.equal(n.active,'hardware_pos_ars');
 assert.equal(n.candidate,'ars_cloud_candidate_12345678123441238123123456789abc');
 assert.equal(classifyDatabaseCutover([row(n.active,pair.previousOid),row(n.candidate,pair.candidateOid)],installed),'previous');
 assert.equal(classifyDatabaseCutover([row(n.active,pair.candidateOid),row(n.previous,pair.previousOid)],installed),'candidate');
 assert.equal(classifyDatabaseCutover([row(n.previous,pair.previousOid),row(n.candidate,pair.candidateOid)],{...installed,allowBetween:true}),'between');
 assert.throws(()=>classifyDatabaseCutover([row(names.active,pair.previousOid),row(names.candidate,pair.candidateOid)],installed));
 assert.throws(()=>recoveryDatabaseNames(installed.recoveryId,'arbitrary'));
 assert.throws(()=>recoveryDatabaseNames(recoveryId,'installed-windows'));
});
test('installed adapters reject missing or forged protection before SQL execution',async()=>{
 const client={connectionParameters:{database:'postgres',host:'127.0.0.1',port:5433,user:'ars'},query(){assert.fail('SQL must not execute');}};
 await assert.rejects(withInstalledCloudClusterFence(client),/Protected installed Windows/);
 await assert.rejects(switchInstalledCloudDatabase(client),/Protected installed Windows/);
 await assert.rejects(assertInstalledCloudClusterScope(client,{assertActive:async()=>true}),/not owned/);
});
test('reject non-CI database target before SQL execution',async()=>{
 await assert.rejects(switchDisposableCloudDatabase({connectionParameters:{database:'hardware_pos_ars'},query(){assert.fail('SQL must not execute');}},{...pair,direction:'candidate'}),/Disposable/);
});
test('real PostgreSQL cutover retains original records and reverses selection', {skip:process.env.ARS_CLOUD_CUTOVER_CI!=='disposable-postgres'},async()=>{
 assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
 const password='ci-cloud-cutover-only';
 const options={host:'127.0.0.1',port:55439,user:'postgres',password,database:'postgres'};
 const admin=new pg.Client(options);await admin.connect();
 try{
  const recoveryId=randomBytes(16).toString('hex'),names=databaseCutoverNames(recoveryId);
  const cluster=(await admin.query('SELECT system_identifier::text AS id FROM pg_control_system()')).rows[0].id;
  await admin.query('CREATE DATABASE "'+names.candidate+'"');
  const put=async(database,value)=>{
   const c=new pg.Client({...options,database});await c.connect();
   try{await c.query('CREATE TABLE recovery_fixture (value text NOT NULL)');await c.query('INSERT INTO recovery_fixture VALUES ($1)',[value]);}finally{await c.end();}
  };
  const get=async database=>{
   const c=new pg.Client({...options,database});await c.connect();
   try{return (await c.query('SELECT value FROM recovery_fixture')).rows[0].value;}finally{await c.end();}
  };
  await put(names.active,'original');
  // Restore a genuine custom-format archive rather than manually inserting
  // the replacement rows into the selected candidate database.
  const container=process.env.ARS_CLOUD_CUTOVER_CONTAINER;
  assert.match(container,/^[a-f0-9]{64}$/);
  const docker=async(...args)=>(await promisify(execFile)('docker',['exec',container,...args],{timeout:120000,encoding:'buffer',maxBuffer:16*1024*1024})).stdout;
  const source='ars_cloud_ci_source_'+recoveryId,reference='ars_cloud_ci_reference_'+recoveryId;
  await admin.query('CREATE DATABASE "'+source+'"');
  await admin.query('CREATE DATABASE "'+reference+'"');
  await put(source,'recovered');
  const core=['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'];
  const sourceClient=new pg.Client({...options,database:source});await sourceClient.connect();
  let sourceTables,sourceCatalog;
  // Diagnose source-to-restore catalog differences without logging records.
  // The production drill compares two independently restored catalogs.
  const catalogSections=async(client,sections)=>fingerprintRecoveryCatalog({async query(sql,params){
   const result=await client.query(sql,params);
   if(sql.startsWith('SELECT ')&&!sql.includes('current_setting')&&!sql.includes('set_config')){
    const key=createHash('sha256').update(sql).digest('hex').slice(0,12);
    const digest=createHash('sha256').update(JSON.stringify(result.rows.map(row=>JSON.stringify(row)).sort())).digest('hex');
    sections.set(key,{kind:sql.match(/FROM\s+(\w+)/i)?.[1]||'sequence',digest,count:result.rows.length,...(sql.includes('a.attstorage,a.attcompression')?{columnAttributes:result.rows.map(row=>JSON.parse(row.value))}:{})});
   }
   return result;
  }},{schema:2,portable:true});
  // Only this synthetic CI fixture logs catalog metadata; never business rows.
  const reportAttributeDifferences=(left,right,label)=>{
   for(const [key,section] of left){
    const other=right.get(key);
    if(!section.columnAttributes||!other?.columnAttributes||section.digest===other.digest)continue;
    const index=rows=>new Map(rows.map(row=>[JSON.stringify(row.slice(0,3)),row]));
    const a=index(section.columnAttributes),b=index(other.columnAttributes);
    const changed=[...new Set([...a.keys(),...b.keys()])].sort().flatMap(k=>{
     const first=a.get(k),second=b.get(k);
     if(JSON.stringify(first)===JSON.stringify(second))return [];
     return [{attribute:JSON.parse(k),before:first?.slice(3),after:second?.slice(3)}];
    });
    console.log(label+' column metadata [options,fdwOptions,storage,compression]: '+JSON.stringify(changed));
   }
  };
  const sourceSections=new Map(),referenceSections=new Map();
  try{
   for(const table of core){
    await sourceClient.query('CREATE TABLE public."'+table+'" (id bigserial PRIMARY KEY, label text NOT NULL)');
    await sourceClient.query('INSERT INTO public."'+table+'" (label) VALUES ($1)',['recovered '+table]);
   }
   await sourceClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   sourceTables=await fingerprintPublicTables(sourceClient);
   sourceCatalog=await catalogSections(sourceClient,sourceSections);
   await sourceClient.query('ROLLBACK');
  }finally{await sourceClient.end();}
  const archivePath='/tmp/ars-cloud-'+recoveryId+'.dump';
  await docker('pg_dump','-U','postgres','-d',source,'-Fc','-f',archivePath);
  const archiveDigest=(await docker('sha256sum',archivePath)).toString('utf8').trim().split(/\s+/)[0];
  const archive='ars-hardware_pos_ars-20261209-120000-000-'+recoveryId+'-v2-with-uploads.dump';
  const manifest={version:1,archive,dumpSha256:archiveDigest,tables:sourceTables};
  // The earlier fixture incorrectly used the original database's catalog
  // as the isolated drill's receipt. Run a separate restore to generate it.
  await docker('pg_restore','-U','postgres','-d',reference,'--single-transaction','--exit-on-error','--no-owner','--no-acl',archivePath);
  const referenceClient=new pg.Client({...options,database:reference});await referenceClient.connect();
  let sourceEvidence;
  try{
   await referenceClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const referenceTables=await fingerprintPublicTables(referenceClient);
   const referenceCatalog=await catalogSections(referenceClient,referenceSections);
   sourceEvidence=restoredSourceEvidence({backup:archive,sha256:archiveDigest,tableFingerprints:referenceTables,counts:Object.fromEntries(core.map(k=>[k,referenceTables[k].rows])),portableCatalog:referenceCatalog},manifest);
   await referenceClient.query('ROLLBACK');
   if(compareRecoveryCatalog(sourceCatalog,referenceCatalog)!=='matched'){
    const changed=[...new Set([...sourceSections.keys(),...referenceSections.keys()])].filter(key=>sourceSections.get(key)?.digest!==referenceSections.get(key)?.digest).map(key=>({section:sourceSections.get(key)?.kind||referenceSections.get(key)?.kind,key,sourceCount:sourceSections.get(key)?.count,restoredCount:referenceSections.get(key)?.count}));
    console.log('Source-to-restore portable catalog diagnostic: '+JSON.stringify({catalogMatched:sourceCatalog.catalogDigest===referenceCatalog.catalogDigest,sequenceMatched:sourceCatalog.sequenceDigest===referenceCatalog.sequenceDigest,changed}));
    reportAttributeDifferences(sourceSections,referenceSections,'Source-to-reference');
   }
   assert.equal(compareRecoveryCatalog(sourceCatalog,referenceCatalog),'matched','Original and independently restored portable catalogs must match');
  }finally{await referenceClient.end();}
  await docker('pg_restore','-U','postgres','-d',names.candidate,'--single-transaction','--exit-on-error','--no-owner','--no-acl',archivePath);
  const candidate=new pg.Client({...options,database:names.candidate});await candidate.connect();
  try{
   const candidateOid=(await admin.query('SELECT oid::text AS oid FROM pg_database WHERE datname=$1',[names.candidate])).rows[0].oid;
   const evidenceArgs={expectedIdentity:{database:names.candidate,databaseOid:candidateOid,systemIdentifier:cluster},manifest,sourceEvidence,archive,archiveDigest,signal:new AbortController().signal,assertProtected:async()=>true};
   // Capture both independently restored catalogs before making any changes.
   const candidateSections=new Map();
   await candidate.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   try{
    const observed=await catalogSections(candidate,candidateSections);
    if(compareRecoveryCatalog(sourceEvidence.portableCatalog,observed)!=='matched'){
     const changed=[...new Set([...referenceSections.keys(),...candidateSections.keys()])].filter(key=>referenceSections.get(key)?.digest!==candidateSections.get(key)?.digest).map(key=>({section:referenceSections.get(key)?.kind||candidateSections.get(key)?.kind,key,referenceCount:referenceSections.get(key)?.count,candidateCount:candidateSections.get(key)?.count}));
     console.log('Reference-to-candidate catalog diagnostic: '+JSON.stringify(changed));
     reportAttributeDifferences(referenceSections,candidateSections,'Reference-to-candidate');
    }
   }finally{await candidate.query('ROLLBACK');}
   const verified=await observeRestoredCandidate(candidate,evidenceArgs);
   assert.equal(verified.operationalRecoveryAuthorized,false);
   assert.deepEqual(verified.sourceEvidence,sourceEvidence);
   await candidate.query("UPDATE public.products SET label='changed'");
   await assert.rejects(observeRestoredCandidate(candidate,evidenceArgs),/fingerprint differs/);
   await candidate.query("UPDATE public.products SET label='recovered products'");
   assert.deepEqual((await observeRestoredCandidate(candidate,evidenceArgs)).sourceEvidence,sourceEvidence);
   await candidate.query("SELECT setval('public.products_id_seq',2,true)");
   await assert.rejects(observeRestoredCandidate(candidate,evidenceArgs),/sequence state differs/);
   await candidate.query("SELECT setval('public.products_id_seq',1,true)");
   await candidate.query('ALTER TABLE public.products ADD CONSTRAINT recovery_label_nonempty CHECK (length(label)>0)');
   await assert.rejects(observeRestoredCandidate(candidate,evidenceArgs),/catalog differs/);
   await candidate.query('ALTER TABLE public.products DROP CONSTRAINT recovery_label_nonempty');
   assert.deepEqual((await observeRestoredCandidate(candidate,evidenceArgs)).sourceEvidence,sourceEvidence);
   await candidate.query('ALTER TABLE public.products ALTER COLUMN label SET (n_distinct = 0.5)');
   await assert.rejects(observeRestoredCandidate(candidate,evidenceArgs),/catalog differs/);
   await candidate.query('ALTER TABLE public.products ALTER COLUMN label RESET (n_distinct)');
   assert.deepEqual((await observeRestoredCandidate(candidate,evidenceArgs)).sourceEvidence,sourceEvidence);
   await candidate.query('ALTER TABLE public.products ALTER COLUMN label SET STORAGE PLAIN');
   await assert.rejects(observeRestoredCandidate(candidate,evidenceArgs),/catalog differs/);
   await candidate.query('ALTER TABLE public.products ALTER COLUMN label SET STORAGE EXTENDED');
   assert.deepEqual((await observeRestoredCandidate(candidate,evidenceArgs)).sourceEvidence,sourceEvidence);
  }finally{await candidate.end();}
  assert.equal(await get(names.active),'original');
  const oid=async name=>(await admin.query('SELECT oid::text AS oid FROM pg_database WHERE datname=$1',[name])).rows[0].oid;
  const previousOid=await oid(names.active),candidateOid=await oid(names.candidate);
  const allow=(name,value)=>admin.query('ALTER DATABASE "'+name+'" ALLOW_CONNECTIONS '+(value?'true':'false'));
  const fenceArgs={recoveryId,previousOid,candidateOid,systemIdentifier:cluster,signal:new AbortController().signal,assertMaintenanceHold:async()=>true};
  const busy=new pg.Client({...options,database:names.active});await busy.connect();
  try{
   await assert.rejects(withDisposableCloudClusterFence(admin,{...fenceArgs,work:async()=>assert.fail('Busy database cannot enter recovery')}),/Existing database sessions/);
   assert.equal((await busy.query('SELECT value FROM recovery_fixture')).rows[0].value,'original');
  }finally{await busy.end();}
  const allowed=async name=>(await admin.query('SELECT datallowconn AS allowed FROM pg_database WHERE datname=$1',[name])).rows[0].allowed;
  assert.equal(await allowed(names.active),true);assert.equal(await allowed(names.candidate),true);
  // Candidate staging leaves its own database inaccessible. The original
  // maintenance client must remain connected until its fence is durable.
  await allow(names.candidate,false);
  const handoffOriginal=async disable=>{
   const original=new pg.Client({...options,database:names.active});
   return withMaintenanceSession(original,names.active,session=>withMaintenanceTableFence(original,session,async scope=>{
    assert.equal(await allowed(names.active),true);
    assert.equal((await original.query('SELECT value FROM recovery_fixture')).rows[0].value,'original');
    await disable(scope);
    assert.equal(await allowed(names.active),false);
    assert.equal((await original.query('SELECT value FROM recovery_fixture')).rows[0].value,'original');
    const rejected=new pg.Client({...options,database:names.active});
    try{await assert.rejects(rejected.connect(),error=>error.code==='55000');}finally{await rejected.end().catch(()=>{});}
    await scope.assertActive();
   }));
  };
  // Refuse an invented owner before any connection setting is changed.
  await assert.rejects(withDisposableCloudClusterFence(admin,{...fenceArgs,handoffOriginal:async disable=>disable({owner:{database:names.active,databaseOid:previousOid,pid:1,started:'2026-12-01T00:00:00Z'},signal:new AbortController().signal,assertActive:async()=>true}),work:async()=>assert.fail('Unverified owner cannot transfer protection')}),/not exclusive/);
  assert.equal(await allowed(names.active),true);
  // Interrupt after fencing and closing the original, before cutover begins.
  // The original remains preserved and both databases remain closed.
  await assert.rejects(withDisposableCloudClusterFence(admin,{...fenceArgs,handoffOriginal:async disable=>{await handoffOriginal(disable);throw Error('simulated handoff interruption');},work:async()=>assert.fail('Interrupted transfer cannot switch')}),/simulated handoff interruption/);
  assert.equal(await allowed(names.active),false);assert.equal(await allowed(names.candidate),false);
  assert.equal(await oid(names.active),previousOid);assert.equal(await oid(names.candidate),candidateOid);
  // Reopening here is test-only; verify the uninterrupted transition too.
  await allow(names.active,true);
  await withDisposableCloudClusterFence(admin,{...fenceArgs,handoffOriginal,work:async scope=>{
   assert.equal(await scope.assertActive(),true);
   assert.equal(await allowed(names.active),false);assert.equal(await allowed(names.candidate),false);
   const contender=new pg.Client(options);await contender.connect();
   try{
    await assert.rejects(withDisposableCloudClusterFence(contender,{...fenceArgs,work:async()=>assert.fail('Competing coordinator cannot enter recovery')}),/Another cluster recovery coordinator/);
   }finally{await contender.end();}
   const rejected=new pg.Client({...options,database:names.active});
   try{await assert.rejects(rejected.connect(),error=>error.code==='55000');}finally{await rejected.end().catch(()=>{});}
   const bound={recoveryId,previousOid,candidateOid,systemIdentifier:cluster,signal:scope.signal,assertProtected:scope.assertActive,assertRenameBoundary:scope.assertRenameBoundary};
   assert.equal((await switchDisposableCloudDatabase(admin,{...bound,direction:'candidate'})).selection,'candidate');
   assert.equal(await scope.assertActive(),true);
   assert.equal(await oid(names.active),candidateOid);assert.equal(await oid(names.previous),previousOid);
   assert.equal((await switchDisposableCloudDatabase(admin,{...bound,direction:'previous'})).selection,'previous');
   assert.equal(await scope.assertActive(),true);
   assert.equal(await oid(names.active),previousOid);assert.equal(await oid(names.candidate),candidateOid);
  }});
  assert.equal(await allowed(names.active),false);assert.equal(await allowed(names.candidate),false);
  const args={recoveryId,previousOid,candidateOid,systemIdentifier:cluster,signal:new AbortController().signal,assertProtected:async()=>true};
  // Force an interruption between renames; the transaction must restore both names.
  let count=0;
  await assert.rejects(switchDisposableCloudDatabase(admin,{...args,direction:'candidate',assertProtected:async()=>++count<3}),/protection/);
  assert.equal(await oid(names.active),previousOid);assert.equal(await oid(names.candidate),candidateOid);
  const selected=await switchDisposableCloudDatabase(admin,{...args,direction:'candidate'});
  assert.equal(selected.startupAllowed,false);assert.equal(await oid(names.active),candidateOid);assert.equal(await oid(names.previous),previousOid);
  await allow(names.active,true);assert.equal(await get(names.active),'recovered');
  await assert.rejects(switchDisposableCloudDatabase(admin,{...args,direction:'previous'}),/reject connections/);
  await allow(names.active,false);
  assert.equal((await switchDisposableCloudDatabase(admin,{...args,direction:'previous'})).selection,'previous');
  assert.equal(await oid(names.active),previousOid);assert.equal(await oid(names.candidate),candidateOid);
  await allow(names.active,true);assert.equal(await get(names.active),'original');
  await allow(names.active,false);
  const state=await mkdtemp(join(tmpdir(),'ars-cloud-combined-ci-'));
  try{
   const runtime=join(state,'runtime'),destination=join(state,'cloud-recovery-rollback',randomUUID());
   const live=join(runtime,'uploads'),staged=join(destination,'candidate-uploads');
   await mkdir(live,{recursive:true});await mkdir(staged,{recursive:true});
   await writeFile(join(live,'item.txt'),'original');await writeFile(join(staged,'item.txt'),'recovered');
   const receipt={kind:'cloud-recovery-protected-rollback-observation',sharedProtectionScopeObserved:true,operationalRecoveryAuthorized:false,finalRollbackBackupVerified:false,continuousExclusionVerified:false,originalUploads:await fingerprintRecoveryUploads(live),stagedUploads:{inventory:await fingerprintRecoveryUploads(staged),stagedFilesMatched:true,operationalUploadsChanged:false}};
   const control=join(state,'desktop-control');await mkdir(control);
   const binding=join(control,'database-binding.json'),registration=join(state,'runtime-registration.json'),installation=join(state,'installation-identity.json');
   const raw=x=>Buffer.from(JSON.stringify(x)+'\n'),digest=x=>createHash('sha256').update(x).digest('hex');
   const project='C:/ARS-Fixture',desktopSid='S-1-5-21-123';
   const installationRaw=raw({schema:1,kind:'windows-installation-identity-observation',installation:project,desktopSid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false});
   const bindingRaw=raw({schema:1,activationAllowed:false,database:'hardware_pos_ars',databaseOid:previousOid,systemIdentifier:cluster,volume:'ars-windows-pilot_pilot_pgdata',port:5433,project:'ars-windows-pilot',context:'desktop-linux',endpoint:'npipe:////./pipe/dockerDesktopLinuxEngine'});
   const registrationRaw=raw({schema:1,kind:'windows-fresh-runtime-registration',project,runtime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest:digest(bindingRaw),installationIdentityDigest:digest(installationRaw)});
   const pair=prepareWindowsCloudRegistrationPair({bindingRaw,registrationRaw,installationRaw,previousOid,candidateOid});
   await writeFile(binding,bindingRaw);await writeFile(registration,registrationRaw);await writeFile(installation,installationRaw);
   const bindingSelection=async()=>classifyWindowsCloudRegistration({bindingRaw:await readFile(binding),registrationRaw:await readFile(registration),installationRaw:await readFile(installation),pair});
   const bindingDigest=createHash('sha256').update(JSON.stringify({recoveryId,previousOid,candidateOid,receipt})).digest('hex');
   const selected=direction=>direction==='candidate'?candidateOid:previousOid;
   const expected=direction=>direction==='candidate'?'recovered':'original';
   await admin.query('SELECT pg_advisory_lock(194972731,1)');
   const assertProtected=async()=> (await admin.query("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND classid=194972731 AND objid=1 AND objsubid=2 AND granted) AS held")).rows[0].held;
   const signal=new AbortController().signal;
   const verifySelection=async direction=>{
    if(await oid(names.active)!==selected(direction)||await bindingSelection()!==direction||await readFile(join(live,'item.txt'),'utf8')!==expected(direction))return false;
    await allow(names.active,true);
    try{return await get(names.active)===expected(direction);}finally{await allow(names.active,false);}
   };
   const stages={directory:destination,bindingDigest,signal,assertProtected,
    switchDatabase:direction=>switchDisposableCloudDatabase(admin,{...args,direction,signal,assertProtected}),
    switchUploads:direction=>switchCloudRecoveryUploads({state,runtime,destination,receipt,signal,assertProtected,direction}),
    switchBinding:direction=>switchDisposableWindowsCloudRegistration({directory:state,pair,direction,signal,assertProtected}),verifySelection};
   const outcome=await executeCloudCutoverRehearsal({...stages,verifySelection:async direction=>{
    const verified=await verifySelection(direction);
    return direction==='candidate'?false:verified;
   }});
   assert.equal(outcome.phase,'previous-verified');
   assert.equal(await verifySelection('previous'),true);
   assert.equal(await oid(names.candidate),candidateOid);
   assert.equal(await readFile(join(staged,'item.txt'),'utf8'),'recovered');
   assert.equal((await executeCloudCutoverRehearsal(stages)).phase,'previous-verified');
   // Simulate loss of protection after committing the database switch but
   // before journaling that stage. Resume only under newly verified protection.
   const interrupted=join(destination,'interrupted-journal');await mkdir(interrupted);
   let protectedNow=true;
   await assert.rejects(executeCloudCutoverRehearsal({...stages,directory:interrupted,
    assertProtected:async()=>protectedNow&&await assertProtected(),
    switchDatabase:async direction=>{const result=await stages.switchDatabase(direction);protectedNow=false;return result;}
   }),/protection lost/);
   assert.equal(await oid(names.active),candidateOid);
   assert.equal(await readFile(join(live,'item.txt'),'utf8'),'original');
   assert.equal(await bindingSelection(),'previous');
   protectedNow=true;
   assert.equal((await executeCloudCutoverRehearsal({...stages,directory:interrupted})).phase,'previous-verified');
   assert.equal(await verifySelection('previous'),true);
   // Separate journal for a successful attempt using the same verified pair.
   const journal=join(destination,'success-journal');await mkdir(journal);
   const success=await executeCloudCutoverRehearsal({...stages,directory:journal});
   assert.equal(success.phase,'candidate-verified');
   assert.equal(success.startupAllowed,false);
   assert.equal(await verifySelection('candidate'),true);
   assert.equal(await oid(names.previous),previousOid);
   // A later protected startup failure can still roll back a completed
   // selection. It must not proceed while a database session survives.
   const rollbackArgs={...stages,directory:journal,rollbackVerifiedCandidate:true};
   await assert.rejects(executeCloudCutoverRehearsal({...rollbackArgs,assertProtected:async()=>false}),/protection lost/);
   assert.equal(await oid(names.active),candidateOid);
   await allow(names.active,true);
   const child=new pg.Client({...options,database:names.active});await child.connect();
   try{
    await assert.rejects(withDisposableCloudClusterFence(admin,{...fenceArgs,work:async()=>assert.fail('Surviving readiness child blocks rollback')}),/Existing database sessions/);
   }finally{await child.end();await allow(names.active,false);}
   // Reacquire the actual cluster fence. Never open database connections
   // for selection verification inside this protected rollback transaction.
   await withDisposableCloudClusterFence(admin,{...fenceArgs,work:async scope=>{
    const protectedStages={...rollbackArgs,signal:scope.signal,assertProtected:scope.assertActive,
     switchDatabase:direction=>switchDisposableCloudDatabase(admin,{...args,direction,signal:scope.signal,assertProtected:scope.assertActive,assertRenameBoundary:scope.assertRenameBoundary}),
     switchUploads:direction=>switchCloudRecoveryUploads({state,runtime,destination,receipt,signal:scope.signal,assertProtected:scope.assertActive,direction}),
     switchBinding:direction=>switchDisposableWindowsCloudRegistration({directory:state,pair,direction,signal:scope.signal,assertProtected:scope.assertActive}),
     verifySelection:async direction=>await oid(names.active)===selected(direction)&&await bindingSelection()===direction&&await readFile(join(live,'item.txt'),'utf8')===expected(direction)&&await scope.assertActive()};
    const rolledBack=await executeCloudCutoverRehearsal(protectedStages);
    assert.equal(rolledBack.phase,'previous-verified');
    assert.equal(rolledBack.startupAllowed,false);
    assert.equal((await executeCloudCutoverRehearsal(protectedStages)).phase,'previous-verified');
   }});
   assert.equal(await allowed(names.active),false);assert.equal(await allowed(names.candidate),false);
   assert.equal(await oid(names.active),previousOid);assert.equal(await oid(names.candidate),candidateOid);
   assert.equal(await verifySelection('previous'),true);
   await withDisposableCloudClusterFence(admin,{...fenceArgs,work:async scope=>{
    let stopped=true;
    const verifyStopped=async()=>stopped;
    await assert.rejects(scope.withReadinessAdmission({direction:'candidate',verifyStopped,work:async()=>assert.fail('Wrong selected database admitted')}),/selected readiness database/i);
    const result=await scope.withReadinessAdmission({direction:'previous',verifyStopped,work:async admission=>{
     assert.equal(admission.databaseOid,previousOid);
     assert.equal(admission.businessTrafficAllowed,false);
     assert.equal(await admission.assertActive(),true);
     assert.equal(await allowed(names.active),true);
     assert.equal(await allowed(names.candidate),false);
     const contender=new pg.Client({...options,database:names.candidate});
     try{await assert.rejects(contender.connect(),e=>e.code==='55000');}finally{await contender.end().catch(()=>{});}
     await assert.rejects(scope.assertActive(),/connection fence/);
     const reader=new pg.Client({...options,database:names.active});
     try{await reader.connect();stopped=false;assert.equal((await reader.query('SELECT value FROM recovery_fixture')).rows[0].value,'original');}
     finally{await reader.end();stopped=true;}
     await admission.assertActive();return 'verified';
    }});
    assert.equal(result.value,'verified');assert.equal(result.connectionsDisabled,true);assert.equal(result.startupAllowed,false);
    await scope.assertActive();
    await assert.rejects(scope.withReadinessAdmission({direction:'previous',verifyStopped,work:async admission=>{await admission.assertActive();throw Error('simulated protected readiness failure');}}),/simulated protected readiness failure/);
    assert.equal(await allowed(names.active),false);assert.equal(await allowed(names.candidate),false);
    await scope.assertActive();
   }});

   assert.equal(await readFile(join(staged,'item.txt'),'utf8'),'recovered');
   const empty=join(destination,'empty-rollback');await mkdir(empty);
   await assert.rejects(executeCloudCutoverRehearsal({...rollbackArgs,directory:empty}),/No verified candidate/);
  }finally{await rm(state,{recursive:true,force:true});}
 }finally{await admin.end();}
});

test('combined installed cutover and registration replacement cannot execute without trusted installed scope',async()=>{
 const client={query(){assert.fail('SQL must not execute');}};
 await assert.rejects(executeInstalledCloudCutover(client),/Protected installed Windows cutover/);
 await assert.rejects(switchInstalledWindowsCloudRegistration(client),/Protected installed Windows registration switch/);
});
