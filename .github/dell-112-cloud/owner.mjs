// One Dell TEST interruption. The installed 6bb669c modules own all native,
// database, device, sign-in and backup operations. No new broker authority.
import {verifyRoot} from './verify.mjs';
import {readCloudEvidence,isReported,assertNoConflict} from './incident.mjs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash,createPublicKey} from 'node:crypto';
import {createReadStream,readdirSync,mkdirSync,openSync,writeFileSync,fsyncSync,closeSync,renameSync} from 'node:fs';
import {lstat,realpath,readFile,readdir} from 'node:fs/promises';
import {join,basename} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
function tell(value){process.stdout.write(JSON.stringify(value)+'\n');}
let progress='WINDOWS';
async function run(){
 if(process.argv.length!==2||process.stdin.isTTY||process.stdout.isTTY)throw Error();
 const stage=code=>{progress=code;tell({kind:'CHECK',code});};
 stage('SIGNED-BUILD');
 const env=verifyRoot();
 env.review();
 const projectRoot=env.project;
 process.chdir(projectRoot);
 const load=n=>import(pathToFileURL(join(projectRoot,'scripts',n+'.mjs')).href);
 const require=createRequire(join(projectRoot,'package.json'));
 const pg=require('pg'),dotenv=require('dotenv');
 const {getWindowsProcessSid}=await load('windows-maintenance-current-identity');
 const {createOwner112Backup}=await load('writer-loss-final-backup');
 const {staging,readOriginalOwner}=await load('dell-owner-case');
 const {createAccountBrokerClient}=await load('account-broker-client');
 const {startOwner112Decision}=await load('dell-owner-decision');
 const {checkpointName,hasRetainedDesktopCommitIntent,readDesktopEvidence,parseDesktopEvidence,verifyDesktopSessionDatabase}=await load('windows-desktop-session-checkpoint');
 const {compareHeldDesktopBinding}=await load('windows-managed-desktop-session-binding');
 const {installedStartupLocations}=await load('installed-startup-evidence');
 const {readWindowsInstalledSelection}=await load('installed-release-selection');
 const {createWindowsNativeHost}=await load('windows-installed-native-host');
 const {createInstalledDatabaseHost}=await load('installed-database-host');
 const {inspectWriterLoss,inspectReviewEntry}=await load('writer-loss-inspection');
 const {withMaintenanceSession}=await load('database-maintenance-session');
 const {withMaintenanceTableFence}=await load('database-maintenance-table-fence');
 const {withExclusiveDesktopReview}=await load('desktop-exclusive-review');
 const {fingerprintRecoveryCatalog,fingerprintRecoveryUploads}=await load('uninstall-table-fingerprints');
 const {inspectProtectedStructuralCounts}=await load('writer-loss-business-reconciliation');
 const {supportRecoveryKeyFingerprint,supportRecoveryPublicKey}=await load('writer-loss-support-trust');
 const {dellOwnerLogin}=await load('dell-owner-login');
 const {globalRecoveryPolicy,verifyOwner112Login}=await load('writer-loss-offline-auth');
 const {backupInventory}=await load('writer-loss-authenticated-handoff');
 const {checkHeldRecords}=await load('windows-held-timeout-review');
 const {probeHeldWriter}=await load('windows-held-writer-probe');
 const {verifyBackup}=await load('verify-backup');
 const {ownerChannel}=await load('windows-owner-entry');
 const {makeSupportRequest,supportBackupInventoryDigest,supportRequestDigest}=await load('writer-loss-support-approval');
const {retainedPackedReceipt,needsOwnerBackup}=(()=>{
const check=ok=>{if(!ok)throw Error('Packed credit comparison incomplete.');};
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
async function plain(path,directory=false){
 const st=await lstat(path);
 check(same(await realpath(path),path) && (directory?st.isDirectory():st.isFile()&&st.nlink===1));
 return st;
}
async function record(path){
 check((await plain(path)).size<=8192);
 const data=await readFile(path);
 check(data.length<=8192);
 return JSON.parse(data);
}
async function retainedPackedReceipt(root,incident){
 return readReceipt(root,incident,false);
}
// Only absence permits backup creation. A corrupt or duplicate receipt
// is never replaced or silently ignored.
async function needsOwnerBackup(root,incident){
 return (await readReceipt(root,incident,true))===null;
}
async function readReceipt(root,incident,allowMissing){
 await plain(root,true);
 const marker=await inspectWriterLoss(root);
 check(marker.state==='reconciliation-required' && marker.incidentDigest===incident.incidentDigest &&
       (await inspectReviewEntry(root,marker))==='new');
 const m=await record(join(root,'.ars-writer-loss.json'));
 check(isReported(marker.incidentDigest)&&m.reason==='interrupted-write' && m.pid===marker.pid);
 const d=await record(join(root,'.ars-writer-drain.json'));
 check(d.schema===1 && d.kind==='incident-session-drained' && d.incidentDigest===marker.incidentDigest &&
       d.pid===marker.pid && d.poolDrained===true && d.writerSessionClosed===true && d.ordinaryShutdownVerified===false &&
       d.startupAllowed===false && d.recoveryAllowed===false);
 const dir=join(root,'recovery-backup-tests');
 if(allowMissing){
  try{await lstat(dir);}catch(error){if(error.code==='ENOENT')return null;throw error;}
 }
 await plain(dir,true);
 const entries=await readdir(dir);
 check(entries.length<=512);
 const matches=[];
 for(const name of entries){
  if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;
  const r=await record(join(dir,name));
  if(r.incidentDigest===marker.incidentDigest && r.state==='fresh-incident-backup-verified')matches.push(r);
 }
 if(allowMissing&&matches.length===0&&entries.length<512)return null;
 check(matches.length===1);
 const r=matches[0];
 check(r.schema===1 && r.observationOnly===true && r.liveRestorePerformed===false && r.accountingVerified===false &&
       r.startupAllowed===false && r.recoveryAllowed===false && Number.isSafeInteger(r.tableCount) && r.tableCount>0 &&
       Date.parse(r.recordedAt)>=Date.parse(marker.recordedAt) && Date.parse(r.recordedAt)<=Date.now() &&
       /^[a-f0-9]{64}$/.test(r.tableSetDigest) && /^[a-f0-9]{64}$/.test(r.archiveSha256) &&
       typeof r.archive==='string' && /^ars-[A-Za-z0-9_-]+-with-uploads\.dump$/.test(r.archive));
 const folder=join(root,'backups');
 await plain(folder,true);
 const archive=join(folder,r.archive);
 await plain(archive);
 await verifyBackup(archive);
 const hash=createHash('sha256');
 for await(const chunk of createReadStream(archive))hash.update(chunk);
 check(hash.digest('hex')===r.archiveSha256);
 return r;
}
return {retainedPackedReceipt,needsOwnerBackup};
})();
const compareOwner112=(()=>{
const same=isDeepStrictEqual;
const blocked=Object.freeze({startupAllowed:false,recoveryAllowed:false,approvalGranted:false,
 automaticReplayAllowed:false,operationalReady:false,accountingVerified:false});
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const check=(ok,code)=>{if(ok!==true)throw Object.assign(Error('Held review unavailable.'),{reviewCode:code});};
const valid=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);

// Use a separate evidence purpose. Never claim an ordinary reconciliation
// snapshot exists, and never create its folder to make legacy checks pass.
function inputs({prepared,reference,incident,receipt,release,inventory,database,auth},version){
 check(prepared?.schema===1&&prepared.kind==='held-account-review-reference'&&
  prepared.route==='SUPPORT-REVIEW'&&valid(reference)&&prepared.reference===reference&&
  ['approvalGranted','startupAllowed','recoveryAllowed','automaticReplayAllowed'].every(k=>prepared[k]===false),'REFERENCE');
 check(auth?.state==='single-admin-credential-verified'&&auth.credentialsVerified===true&&
  auth.distinctAccountsVerified===false&&auth.startupAllowed===false&&auth.recoveryAllowed===false&&
  auth.independenceVerified===false,'OPERATOR');
 check(isReported(incident?.incidentDigest)&&incident?.state==='reconciliation-required'&&valid(incident.incidentDigest)&&
  receipt?.incidentDigest===incident.incidentDigest&&receipt.state==='fresh-incident-backup-verified'&&
  receipt.observationOnly===true&&receipt.liveRestorePerformed===false&&receipt.recoveryAllowed===false&&
  receipt.startupAllowed===false&&valid(receipt.archiveSha256)&&valid(receipt.tableSetDigest)&&
  typeof receipt.archive==='string'&&/^ars-[A-Za-z0-9_-]+-with-uploads\.dump$/.test(receipt.archive),'BACKUP');
 const stem=receipt.archive.slice(0,-5);
 const names=[receipt.archive,stem+'-uploads.zip',...(stem.includes('-v2-')?[stem+'.manifest.json']:[])];
 check(inventory?.[receipt.archive]===receipt.archiveSha256&&
  same(Object.keys(inventory).sort(),names.flatMap(n=>[n,n+'.sha256']).sort()),'INVENTORY');
 check(release?.version===version&&release.provenance==='signed-source-and-local-build'&&
  release.activationAllowed===false&&valid(release.digest)&&valid(release.serverDigest),'RELEASE');
 return {incidentDigest:incident.incidentDigest,archiveSha256:receipt.archiveSha256,
  evidenceDigest:digest(['ARS Dell TEST interrupted account request v1',reference,receipt.tableSetDigest,release.serverDigest]),
  releaseDigest:release.digest,backupInventoryDigest:supportBackupInventoryDigest(inventory),database,operator:auth.operator};
}

function compareOwner112(context,previous){
 const fresh=makeSupportRequest(inputs(context,'1.1.12'));
 const request=previous??fresh;
 check(same(request,{...fresh,requestId:request.requestId,createdAt:request.createdAt})&&
  Date.parse(context.receipt.recordedAt)<=Date.parse(request.createdAt)&&Date.parse(request.createdAt)<=Date.now(),'REQUEST');
 const proof=Object.freeze({state:'held-owner-request-matched',requestDigest:supportRequestDigest(request),
  independenceVerified:false,businessTrafficAllowed:false,...blocked});
 return {request,proof};
}

return compareOwner112;
})();
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const digest = (value) => sha256(JSON.stringify(value));
const ensure = (v, code) => {
  if (v !== true) throw Object.assign(Error("Review unavailable"), { reviewCode: code });
};
const blocked = Object.freeze({ startupAllowed: false, recoveryAllowed: false, approvalGranted: false, automaticReplayAllowed: false });
const keyDigest = (key) => sha256(createPublicKey(key).export({ type: "spki", format: "der" }));
const publisherPin = "5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6";
const verifiers = {
  "windows-installed-update-native.ps1": "8c6f02f2dde6886bb994ebebca0e8f96e67736bfd09360179e6fea686331fddb",
  "windows-installed-lifecycle.ps1": "bfa71a509739c9e3ad651f8294fca47d46b93435daf9f0639863510e4354d035",
  "windows-runtime-paths.ps1": "39f3f010c4f6143253811ccd5d7e4068571e2b521fe68e02a3015b20e83c4ff1",
  "windows-fresh-permanent-runtime.ps1": "e2deb4f7a5cf9dab4797fc2e7d28d69136f4f9350df5fac3b718a7660c539c6f",
  "windows-setup-destination.ps1": "7650ec9a310a2acc4c4a115a003fa51f98714c89af8f8c2b538c30a90e2d8228",
  "review-windows-installed-release.ps1": "82af37c2a8b0ee0217de98fcd4bf4286c50a60f989f93985830efbf03ea87408",
  "windows-installed-release-review.ps1": "f8d016882d4c872864ecf3f157bb48f060c17e42e465f35b86232f251bb21ae7",
  "windows-publisher-source.ps1": "f4e69d581487fbc76f6e4f6fd501ac47af22fbca4260c4e669ceb92094ba9499",
  "windows-prepared-fingerprint.ps1": "d8d8a9ce9b9e2546f07b98f6c58eb3d10483158ead902e681564ccf4bb20e99e",
  "windows-installation-identity.ps1": "a057c70faa957117c745eedc70f65649e436fa0c406ef4d29653397432bbef90",
  "windows-detached-signature.ps1": "8bb1500783064e7146b91d8be3fa49121fd6a09342bc7aad484fe035b8315cfa",
  "verify-windows-signature.mjs": "1faea64bde81e2c1342c0aeda908613406bce01644109c4e67797e626c74b7f2",
  "expand-windows-release.ps1": "f4811d9cf83f55c2b3b6a59e40db2f534bd719753ef6d3ad81de14cad37ee58f",
  "preview-windows-docker-binding.ps1": "a8a2cb0c58d1bd483547d2361907cc87da88467ceec7df92b04211dc26ebfa3f"
};
function verifyReviewTools(project) {
  for (const [name, pin] of Object.entries(verifiers)) {
    const bytes = readDesktopEvidence(join(project, "scripts", name), 1024 * 1024).raw;
    ensure(sha256(Buffer.from(bytes.toString("binary").replace(/\r\n/g, "\n"), "binary")) === pin, "TOOLKIT");
  }
}
const readRecord = (p) => parseDesktopEvidence(readDesktopEvidence(p));
function reviewRoute(rows, config) {
  const eligible = new Set();
  for (const { email } of rows) {
    if (typeof email !== "string" || !email.trim() || !globalRecoveryPolicy(email, config) || !globalRecoveryPolicy(email, process.env)) continue;
    eligible.add(email.trim().toLowerCase());
  }
  ensure(eligible.size > 0, "ACCOUNT-SCOPE");
  return eligible.size > 1 ? "TWO-ADMIN-OPTION" : "SUPPORT-REVIEW";
}
async function fileDigest(p) {
  const s = await lstat(p);
  ensure(s.isFile() && s.nlink === 1 && s.size > 0 && p.toLowerCase() === (await realpath(p)).toLowerCase(), "ARCHIVE-PATH");
  const h = createHash("sha256");
  for await (const chunk of createReadStream(p)) h.update(chunk);
  const after = await lstat(p);
  ensure(["ino", "dev", "mtimeMs", "ctimeMs", "size"].every((k) => s[k] === after[k]), "ARCHIVE-CHANGED");
  return h.digest("hex");
}
async function readHeldRequestSnapshot(loc, incident, selected, db, native) {
  const evidence = readCloudEvidence(loc, incident, selected.project,selected.version);
  const b = evidence.binding;
  ensure(b.releaseDigest === selected.digest && b.serverDigest === selected.serverDigest && isDeepStrictEqual(b.database, db.expected), "BINDING");
  ensure(await compareHeldDesktopBinding(loc, b, () => native.assertMutex())===true,'BINDING');
  const receipt = await retainedPackedReceipt(loc.runtime, incident);
  ensure(Date.parse(receipt.recordedAt) >= Date.parse(evidence.drainedAt), "BACKUP-TIME");
  const uploads = await fingerprintRecoveryUploads(join(loc.runtime, "uploads"));
  const zipDigest = await fileDigest(join(loc.runtime, "backups", receipt.archive.slice(0, -5) + "-uploads.zip"));
  const publisher = keyDigest(readDesktopEvidence(join(loc.state, "release-signing-public.pem")).raw);
  ensure(publisher === publisherPin && publisher !== supportRecoveryKeyFingerprint && keyDigest(supportRecoveryPublicKey) === supportRecoveryKeyFingerprint, "RECOVERY-TRUST");
  ensure(isDeepStrictEqual(evidence, readCloudEvidence(loc, incident, selected.project,selected.version)) && await db.assertConfiguration() === true, "CHANGED");
  return { evidence, receipt, uploads, zipDigest, publisher };
}
async function matchOwner({client,prepared,scope,incident},operatorId,email){
    await scope.assertActive();
    const {rows}=await client.query(`SELECT o.email FROM public.ars_business_email_owner o
      JOIN public.users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email
      WHERE o.id='owner' AND o.enabled AND u.role='Super Admin' AND o.transport='managed'
      AND u.id=$1 AND o.verified_at<$2::timestamptz AND u.created_at<$2::timestamptz`,
      [operatorId,incident.recordedAt]);
    ensure(rows.length===1&&rows[0].email===email.trim().toLowerCase(),'OWNER');
    await scope.assertActive();
    return prepared;
}
async function inspectReference({ client, expected, incident, snapshot, assertStopped, config, stage = () => {
} }, probe, finish) {
  const initial = await snapshot();
  const verify = async (scope) => {
    await scope.assertActive();
    ensure(await assertStopped(), "SESSION");
    await verifyDesktopSessionDatabase(client, { database: expected });
    await scope.assertActive();
  };
  stage("EXCLUSIVE");
  const result = await withMaintenanceSession(client, expected.database, (session) => withMaintenanceTableFence(client, session, (fence) => withExclusiveDesktopReview(client, fence, async (scope) => {
    await client.query("SET LOCAL statement_timeout='15s'");
    await verify(scope);
    stage("BUSINESS");
    await client.query("SET LOCAL search_path=pg_catalog,public");
    const checks = await inspectProtectedStructuralCounts(client, scope.assertActive);
    ensure(checks.state === "structural-checks-matched", "BUSINESS-EXCEPTION");
    const { rows } = await client.query("SELECT email FROM public.users WHERE role='Super Admin' LIMIT 1001");
    ensure(rows.length <= 1e3, "ACCOUNT-SCOPE");
    const route = reviewRoute(rows, config);
    ensure(route==='SUPPORT-REVIEW'&&rows.length===1,'ACCOUNT-SCOPE');
    await client.query("SET LOCAL search_path=pg_catalog");
    stage("INVOICE-BACKUP");
    let mailIssue = "EMAIL-REVIEW";
    const delivery = await checkHeldRecords(client, incident, initial.receipt, code => { mailIssue = code; });
    ensure(delivery === "no-uncertain-send-observed", mailIssue);
    stage("CATALOG");
    const catalog = await fingerprintRecoveryCatalog(client);
    await verify(scope);
    stage("RECHECK");
    ensure(isDeepStrictEqual(initial, await snapshot()), "CHANGED");
    await verify(scope);
    const reference = digest(["ARS Dell TEST interrupted account POST v1", incident.incidentDigest, initial, checks.checks, catalog, route, delivery, supportRecoveryKeyFingerprint]);
    const prepared=Object.freeze({ schema: 1, kind: "held-account-review-reference", reference, route, ...blocked });
    if(!probe)return prepared;
    const receipt=initial.receipt;
    const observation=await probe({client,scope,expected,incident,receipt,prepared,initial});
    await verify(scope);
    ensure(isDeepStrictEqual(initial,await snapshot())&&isDeepStrictEqual(catalog,await fingerprintRecoveryCatalog(client)),'CHANGED');
    await verify(scope);
    return finish?finish({client,scope,initial,prepared,observation}):observation;
  })));
  if(!finish)ensure(await assertStopped(), "SESSION");
  return result;
}

async function review(ui){
  const version='1.1.12';
  const dell={ui};
  const loc = installedStartupLocations(), project = join(loc.state, "prepared-releases", version);
  const selected = await readWindowsInstalledSelection(loc);
  ensure(selected.version === version && selected.project === project, "VERSION");
  ensure(project===projectRoot,'TOOLKIT');
  const incident = await inspectWriterLoss(loc.runtime);
  ensure(incident.state === "reconciliation-required", "INCIDENT");
  stage('INCIDENT');
  const saved = readCloudEvidence(loc, incident, project,version);
  const reg = readRecord(join(loc.state, "runtime-registration.json"));
  ensure(reg.runtime === loc.runtime && reg.desktopSid === (await getWindowsProcessSid()), "ACCOUNT");
  ensure(keyDigest(readDesktopEvidence(join(loc.state, "release-signing-public.pem")).raw) === publisherPin, "PUBLISHER");
  verifyReviewTools(project);
  const native = createWindowsNativeHost({ loc, toolProject: project });
  stage("WINDOWS-LOCK");
  return native.withMutex(async () => {
    const stopped = async () => await native.assertMutex() === true && await native.assertIncidentStopped(incident) === true;
    stage("SESSION");
    ensure(await stopped(), "SESSION");
    stage("SIGNED-BUILD");
    const signed = await native.reviewNativeRelease(project, version, "candidate");
    ensure(signed.schema === 1 && signed.provenance === "signed-source-and-local-build" && signed.activationAllowed === false && Object.keys(selected).every((k) => signed[k] === selected[k]), "SIGNED-BUILD");
    verifyReviewTools(project);
    stage("DOCKER");
    const db = await createInstalledDatabaseHost({ loc, native, Client: pg.Client, parseEnv: dotenv.parse });
    ensure(await db.verifyDatabase() === true, "DOCKER");
    const cfg = readDesktopEvidence(join(loc.runtime, ".env.local"));
    ensure(cfg.digest === saved.binding.configurationDigest, "CONFIG");
    const snapshot = async () => {
      const view = await readHeldRequestSnapshot(loc, incident, selected, db, native);
      ensure(isDeepStrictEqual(view.evidence, saved), "CHANGED");
      return view;
    };
    const config=dotenv.parse(cfg.raw);
    {
      stage('HELD-RELEASE');
      ensure(saved.binding.releaseDigest===selected.digest&&saved.binding.serverDigest===selected.serverDigest&&
        isDeepStrictEqual(saved.binding.database,db.expected)&&
        await compareHeldDesktopBinding(loc,saved.binding,()=>native.assertMutex())===true,'HELD-RELEASE');
      stage('DEVICE');
      const at=Math.floor(Date.parse(incident.recordedAt)/1000);
      ensure(Number.isSafeInteger(at)&&at>0&&at<Math.floor(Date.now()/1000)&&Date.now()/1000<at+604800,'INCIDENT-TIME');
      dell.local=await readOriginalOwner(project,at);
    }
    const authenticate=async(credential)=>{
      stage('ADMIN-CHECK');
      ensure(await stopped() && await db.assertConfiguration()===true,'SESSION');
      const client=db.createClient();
      client.on('error',()=>{});
      try {
        await client.connect();
        const auth=await verifyOwner112Login(client,db.expected,config,credential);
        ensure(auth.state==='single-admin-credential-verified'&&auth.credentialsVerified===true,'OPERATOR');
        return auth;
      } finally {await client.end();}
    };
    const login=await dellOwnerLogin(dell.local.email,dell.ui,authenticate);
    const auth=login.auth;
    const ownerBroker=createAccountBrokerClient({origin:staging,store:dell.local.store});
    {
      ensure(auth.credentialsVerified===true&&await stopped()&&await db.assertConfiguration()===true,'SESSION');
      stage('OWNER-SERVICE');
      const service=await ownerBroker.checkOwner112({deviceId:dell.local.deviceId,expectedEmail:dell.local.email});
      ensure(service?.available===true&&service.operationalReady===false,'SERVICE-DISABLED');
      stage('VERIFY-BACKUP');
      if(await needsOwnerBackup(loc.runtime,incident)){
        ensure(await dell.ui.confirmBackup()===true,'CANCELLED');
        ensure(await stopped()&&await db.verifyDatabase()===true&&
          isDeepStrictEqual(saved,readCloudEvidence(loc,incident,project,version))&&
          await needsOwnerBackup(loc.runtime,incident),'CHANGED');
        stage('CREATE-BACKUP');
        await createOwner112Backup(loc.runtime,db.expected,'CREATE VERIFIED INCIDENT BACKUP',signed);
      }
      ensure(await stopped()&&await db.assertConfiguration()===true,'SESSION');
    }
    const before=await snapshot();
    const inventory=await backupInventory(loc.runtime,before.receipt);
    stage("CHECKPOINT-BACKUP");
    const options={client:db.createClient(),expected:db.expected,incident,snapshot,assertStopped:stopped,config,stage};
    {
      const {local}=dell;
      ensure(local.incidentAt===Math.floor(Date.parse(incident.recordedAt)/1000)&&
       isReported(incident.incidentDigest)&&local.email===login.credential.email.trim().toLowerCase(),'CASE');
      const compare=async args=>{
       const prepared=await matchOwner(args,auth.operator.id,local.email);
       ensure(isDeepStrictEqual(args.initial,before),'CHANGED');
       const context={prepared,reference:prepared.reference,incident,
        receipt:before.receipt,release:signed,inventory,database:db.expected,auth};
       let proof;
       {
        const accounts=await args.client.query(`SELECT id,updated_at<$1::timestamptz AS unchanged
          FROM public.users WHERE role='Super Admin' LIMIT 2`,[incident.recordedAt]);
        ensure(accounts.rows.length===1&&accounts.rows[0].id===auth.operator.id&&accounts.rows[0].unchanged===true,'ACCOUNT-SCOPE');
        const bound=compareOwner112(context,local.request);
        proof=bound.proof;
        local.request=bound.request;
        local.requestDigest=proof.requestDigest;
        local.caseAt=Math.floor(Date.parse(before.receipt.recordedAt)/1000);
        ensure(local.caseAt>local.incidentAt,'BACKUP-TIME');
       }
       const {rows}=await args.client.query(`SELECT count(*)::text AS invoices,sum(total)::text AS credit,
        (SELECT total::text FROM public.sales_transactions ORDER BY created_at DESC LIMIT 1) AS latest
        FROM public.sales_transactions`);
       ensure(rows.length===1&&Object.values(rows[0]).every(n=>typeof n==='string'&&/^\d+(?:\.\d+)?$/.test(n)),'TOTALS');
       return {proof,prepared,summary:rows[0]};
      };
      const first=await inspectReference(options,compare);
      ownerArchive(loc,before,local.requestDigest,first.prepared.reference);
      stage('OWNER');
      // No SQL connection or table lock is held while the owner signs in.
      const begin=startOwner112Decision;
      const decide=await begin(ownerBroker,local,login.credential,first.proof,first.summary,ui);
      ensure(await db.verifyDatabase()===true&&isDeepStrictEqual(auth,await authenticate(login.credential)),'ADMIN-RECHECK');
      const again={...options,client:db.createClient()};
      return inspectReference(again,async args=>{
       ensure(isDeepStrictEqual(await compare(args),first),'CHANGED');
       const assertCurrent=async()=>await stopped()&&await db.assertConfiguration()===true;
       stage('WRITER-PROBE');
       const probe=await probeHeldWriter({...args,createClient:db.createClient,assertCurrent});
       ensure(probe.state==='held-writer-probe-complete'&&probe.writerReclaimed===true&&
        probe.businessTrafficAllowed===false,'WRITER-PROBE');
      },async ({client,scope,initial,prepared})=>{
       const guard=async archived=>{
        await scope.assertActive();
        ensure(await native.assertMutex()===true&&await db.assertConfiguration()===true&&
         (archived?await native.assertStopped():await stopped())===true,'SESSION');
        await verifyDesktopSessionDatabase(client,{database:db.expected});
        await scope.assertActive();
       };
       const recheck=async()=>{
        await guard(false);
        verifyReviewTools(project);
        ensure(isDeepStrictEqual(selected,await readWindowsInstalledSelection(loc))&&
         isDeepStrictEqual(inventory,await backupInventory(loc.runtime,before.receipt))&&
         isDeepStrictEqual(before,await snapshot()),'CHANGED');
        ensure(await checkHeldRecords(client,incident,before.receipt)==='no-uncertain-send-observed','CHANGED');
        await guard(false);
        return true;
       };
       const archive=ownerArchive(loc,initial,local.requestDigest,prepared.reference);
       return decide(recheck,current=>archive(current,guard));
      });
    }
  });
}
function ownerArchive(loc,initial,requestDigest,reference){
 const {binding,digests}=initial.evidence;
 const instance=join(loc.control,'instance.json');
 const {pipe}=parseDesktopEvidence(readDesktopEvidence(instance));
 const checkpoint=checkpointName(pipe);
 ensure(binding.version==='1.1.12'&&isReported(digests[0])&&digests.length===7,'INCIDENT');
 ensure(/^[0-9a-f]{64}$/.test(requestDigest)&&/^[0-9a-f]{64}$/.test(reference),'REFERENCE');
 const dir=join(loc.runtime,'windows-owner-review-'+digests[0]);
 const entries=[
  [loc.runtime,'.ars-writer-loss.json'],
  [loc.control,'installed-selected-release.json'],
  [loc.runtime,'.ars-writer-drain.json'],
  [loc.control,'instance.json'],
  [loc.control,checkpoint],
  [loc.control,checkpoint+'.reserve'],
  [loc.control,'session-diagnostic-'+pipe.slice(8)+'-activity-failed.json']
 ];
 const paths=entries.map(([root,name])=>join(root,name));
 const moved=new Set();
 const verify=()=>{
  assertNoConflict(loc,pipe.slice(8),digests[0]);
  ensure(!hasRetainedDesktopCommitIntent(loc.control),'INTENT');
  ensure(!readdirSync(loc.control).some(n=>/^(maintenance|activation|handoff-|installed-update-pending|repair-|cloud-|runtime-|switch-journal|release-selection|journal-history-)/i.test(n)),'MAINTENANCE');
  for(const [name,key] of [['database-binding.json','databaseBindingDigest'],['installed-selected-release.json','selectionDigest'],
    ['installed-operational-release.json','operationalReceiptDigest']]){
   ensure(readDesktopEvidence(join(loc.control,name)).digest===binding[key],'BINDING');
  }
  ensure(readDesktopEvidence(join(loc.runtime,'.env.local')).digest===binding.configurationDigest,'CONFIG');
  for(const [i,p] of paths.entries()){
   if(moved.has(i))ensure(!readdirSync(entries[i][0]).some(n=>n.toLowerCase()===entries[i][1].toLowerCase()),'REPLACED');
   ensure(readDesktopEvidence(moved.has(i)?join(dir,entries[i][1]):p).digest===digests[i],'CHANGED');
  }
 };
 verify();
 ensure(!readdirSync(loc.runtime).some(n=>n.toLowerCase()===basename(dir)),'ARCHIVE');
 return async (current,guard)=>{
  current();
  verify();
  mkdirSync(dir,{mode:0o700});
  const retain=(name,raw)=>{
   const path=join(dir,name);
   const fd=openSync(path,'wx',0o600);
   try{writeFileSync(fd,raw);fsyncSync(fd);}finally{closeSync(fd);}
   ensure(readDesktopEvidence(path).raw.equals(raw),'ARCHIVE');
  };
  // Save all seven originals first. Retain the checkpoints and diagnostic in place.
  for(const [i,p] of paths.entries())retain('original-'+i+'.json',readDesktopEvidence(p).raw);
  const record=Buffer.from(JSON.stringify({schema:1,kind:'windows-test-account-review-112',requestDigest,reference,
   digests,release:binding.releaseDigest,tableSet:initial.receipt.tableSetDigest,
   time:new Date().toISOString(),action:'reconcile-windows-test-112',
   automaticReplayAllowed:false,operationalReady:false})+'\n');
  retain('decision.json',record);
  for(const i of [3,2,0]){
   await guard(moved.has(3));
   verify();
   ensure(readDesktopEvidence(join(dir,'decision.json')).raw.equals(record),'ARCHIVE');
   for(const j of paths.keys())ensure(readDesktopEvidence(join(dir,'original-'+j+'.json')).digest===digests[j],'ARCHIVE');
   ensure(!readdirSync(dir).some(n=>n.toLowerCase()===entries[i][1].toLowerCase()),'ARCHIVE');
   current();
   renameSync(paths[i],join(dir,entries[i][1]));
   moved.add(i);
  }
  verify();
  return Object.freeze({state:'windows-owner-112-archived',automaticReplayAllowed:false,operationalReady:false});
 };
}

 const ui=ownerChannel(process.stdin,process.stdout,url=>execFileSync(join(process.env.SystemRoot,'System32','rundll32.exe'),
  ['url.dll,FileProtocolHandler',url],{timeout:30000,windowsHide:false,stdio:'ignore'}));
 try{
  const result=await review(ui);
  ensure(result?.state==='windows-owner-112-archived'&&result.operationalReady===false&&result.automaticReplayAllowed===false,'FINAL-CHECK');
  tell({kind:'ARCHIVED'});
 }finally{ui.close();}
}
run().catch(e=>{
 const code=e?.reviewCode??progress;
 tell({kind:'STOP',code:/^[A-Z-]{2,30}$/.test(code)?code:'WINDOWS'});
 process.exitCode=1;
});
