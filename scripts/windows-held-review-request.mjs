// Separate TEST routes for the original Dell case and the installed 1.1.20
// owner workflow. Public inspection actions remain read-only.
import {fileURLToPath} from 'node:url';
import {getWindowsProcessSid} from './windows-maintenance-current-identity.mjs';
import {createOwner112Backup} from './writer-loss-final-backup.mjs';
import {createHash,createPublicKey} from 'node:crypto';
import {loadDellCase,staging,readOriginalOwner} from './dell-owner-case.mjs';
import {createAccountBrokerClient} from './account-broker-client.mjs';
import {startDellDecision,startOwner112Decision} from './dell-owner-decision.mjs';
import {createReadStream,readdirSync,mkdirSync,openSync,writeFileSync,fsyncSync,closeSync,renameSync} from 'node:fs';
import {lstat,realpath} from 'node:fs/promises';
import {join,basename} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import pg from 'pg';
import dotenv from 'dotenv';
import {checkpointName,hasRetainedDesktopCommitIntent,readDesktopEvidence,parseDesktopEvidence,verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
import {compareHeldDesktopBinding} from './windows-managed-desktop-session-binding.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {readWindowsInstalledSelection} from './installed-release-selection.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
import {retainedPackedReceipt,needsOwnerBackup} from './writer-loss-packed-review.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from './desktop-exclusive-review.mjs';
import {fingerprintRecoveryCatalog,fingerprintRecoveryUploads} from './uninstall-table-fingerprints.mjs';
import {inspectProtectedStructuralCounts} from './writer-loss-business-reconciliation.mjs';
import {supportRecoveryKeyFingerprint,supportRecoveryPublicKey} from './writer-loss-support-trust.mjs';
import {dellOwnerLogin} from './dell-owner-login.mjs';
import {globalRecoveryPolicy,verifyOfflineRecoveryOperator,verifyDellOperator,verifyOwner112Login} from './writer-loss-offline-auth.mjs';
import {backupInventory} from './writer-loss-authenticated-handoff.mjs';
import {readTimeoutEvidence,checkHeldRecords} from './windows-held-timeout-review.mjs';
import {probeHeldWriter} from './windows-held-writer-probe.mjs';
import {prepareHeldSupport,checkHeldSupport,compareOwnerRequest,compareOwner112} from './windows-held-support.mjs';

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
  const evidence = readTimeoutEvidence(loc, incident, selected.project,selected.version);
  const b = evidence.binding;
  ensure(b.releaseDigest === selected.digest && b.serverDigest === selected.serverDigest && isDeepStrictEqual(b.database, db.expected), "BINDING");
  await compareHeldDesktopBinding(loc, b, () => native.assertMutex());
  const receipt = await retainedPackedReceipt(loc.runtime, incident);
  ensure(Date.parse(receipt.recordedAt) >= Date.parse(evidence.drainedAt), "BACKUP-TIME");
  const uploads = await fingerprintRecoveryUploads(join(loc.runtime, "uploads"));
  const zipDigest = await fileDigest(join(loc.runtime, "backups", receipt.archive.slice(0, -5) + "-uploads.zip"));
  const publisher = keyDigest(readDesktopEvidence(join(loc.state, "release-signing-public.pem")).raw);
  ensure(publisher === publisherPin && publisher !== supportRecoveryKeyFingerprint && keyDigest(supportRecoveryPublicKey) === supportRecoveryKeyFingerprint, "RECOVERY-TRUST");
  ensure(isDeepStrictEqual(evidence, readTimeoutEvidence(loc, incident, selected.project,selected.version)) && await db.assertConfiguration() === true, "CHANGED");
  return { evidence, receipt, uploads, zipDigest, publisher };
}
export async function prepareHeldReference(options) {
  return inspectReference(options);
}
// Returns the same blocked comparison as prepareHeldReference. No restart
// authority or authenticated operator is derived from this query alone.
export async function compareHeldOwnerReference(options,operatorId,email){
  ensure(typeof operatorId==='string'&&operatorId.length>0&&typeof email==='string'&&!!email.trim(),'OWNER');
  return inspectReference(options,args=>matchOwner(args,operatorId,email));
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
    const reference = digest(["ARS Dell TEST held review v1", incident.incidentDigest, initial, checks.checks, catalog, route, delivery, supportRecoveryKeyFingerprint]);
    const prepared=Object.freeze({ schema: 1, kind: "held-timeout-review-reference", reference, route, ...blocked });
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
// The caller supplies credentials in memory. No command-line credentials,
// file exports, network requests to support, or changes to the incident.
export async function inspectInstalledHeldReview(input,stage=()=>{}) {
  return installedReview(input,stage);
}
// No caller-supplied broker, device, request, release, path or decision.
// The original inspection API cannot select this operation.
export async function reviewDellOwner(ui,stage=()=>{}){
 const local=await loadDellCase();
 return installedReview({action:'compare-owner',request:local.request},stage,{local,ui});
}
// No caller-supplied identity, paths, target version or authority.
export async function reviewInstalledOwner112(ui,stage=()=>{}){
 ensure(process.platform==='win32'&&process.arch==='x64'&&!process.env.ARS_RUNTIME_ROOT,'WINDOWS');
 return installedReview({action:'compare-owner'},stage,{ui,builtIn:true});
}
async function installedReview(input,stage,dell){
  const builtIn=dell?.builtIn===true;
  const version=builtIn?'1.1.20':'1.1.10';
  const action=input?.action;
  ensure(['prepare-reference','request-review','check-response','probe-writer','compare-owner'].includes(action),'ACTION');
  const reference=input.reference;
  const probing=action==='probe-writer';
  const request=structuredClone(input.request),approval=structuredClone(input.approval);
  const reviewing=action!=='prepare-reference';
  if(reviewing&&!dell)ensure(typeof reference==='string'&&/^[a-f0-9]{64}$/.test(reference),'REFERENCE');
  ensure(process.platform === "win32" && process.arch === "x64" && !process.env.ARS_RUNTIME_ROOT, "WINDOWS");
  const loc = installedStartupLocations(), project = join(loc.state, "prepared-releases", version);
  const selected = await readWindowsInstalledSelection(loc);
  ensure(selected.version === version && selected.project === project, "VERSION");
  if(builtIn)ensure((await realpath(fileURLToPath(new URL('../',import.meta.url)))).toLowerCase()===project.toLowerCase(),'TOOLKIT');
  const incident = await inspectWriterLoss(loc.runtime);
  ensure(incident.state === "reconciliation-required", "INCIDENT");
  if(builtIn)stage('INCIDENT');
  const saved = readTimeoutEvidence(loc, incident, project,version);
  const reg = readRecord(join(loc.state, "runtime-registration.json"));
  ensure(reg.runtime === loc.runtime && reg.desktopSid === (builtIn?await getWindowsProcessSid():process.env.ARS_REVIEW_SID), "ACCOUNT");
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
    if(builtIn){
      stage('HELD-RELEASE');
      ensure(saved.binding.releaseDigest===selected.digest&&saved.binding.serverDigest===selected.serverDigest&&
        isDeepStrictEqual(saved.binding.database,db.expected)&&
        await compareHeldDesktopBinding(loc,saved.binding,()=>native.assertMutex())===true,'HELD-RELEASE');
      stage('DEVICE');
      const at=Math.floor(Date.parse(incident.recordedAt)/1000);
      ensure(Number.isSafeInteger(at)&&at>0&&at<Math.floor(Date.now()/1000)&&Date.now()/1000<at+604800,'INCIDENT-TIME');
      dell.local=await readOriginalOwner(project,at);
    }
    const authenticate=async(credential=input.credential)=>{
      if(dell)stage('ADMIN-CHECK');
      ensure(await stopped() && await db.assertConfiguration()===true,'SESSION');
      const client=db.createClient();
      client.on('error',()=>{});
      try {
        await client.connect();
        const auth=builtIn?await verifyOwner112Login(client,db.expected,config,credential):
          dell?await verifyDellOperator(client,db.expected,config,credential,request):
          await verifyOfflineRecoveryOperator(client,db.expected,config,credential);
        ensure(auth.state==='single-admin-credential-verified'&&auth.credentialsVerified===true,'OPERATOR');
        return auth;
      } finally {await client.end();}
    };
    const login=dell?await dellOwnerLogin(dell.local.email,dell.ui,authenticate):null;
    const auth=dell?login.auth:reviewing?await authenticate():null;
    const ownerBroker=dell?createAccountBrokerClient({origin:staging,store:dell.local.store}):null;
    if(builtIn){
      ensure(auth.credentialsVerified===true&&await stopped()&&await db.assertConfiguration()===true,'SESSION');
      stage('OWNER-SERVICE');
      await ownerBroker.checkOwner112({deviceId:dell.local.deviceId,expectedEmail:dell.local.email});
      stage('VERIFY-BACKUP');
      if(await needsOwnerBackup(loc.runtime,incident)){
        ensure(await dell.ui.confirmBackup()===true,'CANCELLED');
        ensure(await stopped()&&await db.verifyDatabase()===true&&
          isDeepStrictEqual(saved,readTimeoutEvidence(loc,incident,project,version))&&
          await needsOwnerBackup(loc.runtime,incident),'CHANGED');
        stage('CREATE-BACKUP');
        await createOwner112Backup(loc.runtime,db.expected,'CREATE VERIFIED INCIDENT BACKUP',signed);
      }
      ensure(await stopped()&&await db.assertConfiguration()===true,'SESSION');
    }
    const before=reviewing?await snapshot():null;
    const inventory=reviewing?await backupInventory(loc.runtime,before.receipt):null;
    stage("CHECKPOINT-BACKUP");
    const options={client:db.createClient(),expected:db.expected,incident,snapshot,assertStopped:stopped,config,stage};
    if(dell){
      const {local,ui}=dell;
      ensure(local.incidentAt===Math.floor(Date.parse(incident.recordedAt)/1000)&&
       (builtIn||request.incidentDigest===incident.incidentDigest)&&local.email===login.credential.email.trim().toLowerCase(),'CASE');
      const compare=async args=>{
       const prepared=await matchOwner(args,auth.operator.id,local.email);
       ensure(isDeepStrictEqual(args.initial,before),'CHANGED');
       const context={prepared,reference:prepared.reference,incident,
        receipt:before.receipt,release:signed,inventory,database:db.expected,auth};
       let proof;
       if(builtIn){
        const accounts=await args.client.query(`SELECT id,updated_at<$1::timestamptz AS unchanged
          FROM public.users WHERE role='Super Admin' LIMIT 2`,[incident.recordedAt]);
        ensure(accounts.rows.length===1&&accounts.rows[0].id===auth.operator.id&&accounts.rows[0].unchanged===true,'ACCOUNT-SCOPE');
        const bound=compareOwner112(context,local.request);
        proof=bound.proof;
        local.request=bound.request;
        local.requestDigest=proof.requestDigest;
        local.caseAt=Math.floor(Date.parse(before.receipt.recordedAt)/1000);
        ensure(local.caseAt>local.incidentAt,'BACKUP-TIME');
       }else proof=compareOwnerRequest(context,request);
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
      const begin=builtIn?startOwner112Decision:startDellDecision;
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
    if(probing){
      let matched;
      const observation=await inspectReference(options,async ({prepared,initial,...args})=>{
        ensure(isDeepStrictEqual(initial,before),'CHANGED');
        const context={prepared,reference,incident,receipt:before.receipt,release:signed,inventory,database:db.expected,auth};
        const reviewed=()=>{
          const proof=checkHeldSupport(context,request,approval);
          ensure(proof.state==='held-independent-review-matched','INDEPENDENT-REVIEW');
          return proof;
        };
        const current=async()=>await stopped()&&await db.assertConfiguration()===true&&
          isDeepStrictEqual(reviewed(),matched);
        matched=reviewed();
        ensure(isDeepStrictEqual(inventory,await backupInventory(loc.runtime,before.receipt)),'CHANGED');
        stage('WRITER-PROBE');
        const result=await probeHeldWriter({...args,createClient:db.createClient,assertCurrent:current});
        ensure(await current(),'FINAL-CHECK');
        return {prepared,result};
      });
      ensure(await stopped()&&await db.verifyDatabase()===true&&isDeepStrictEqual(auth,await authenticate()),'OPERATOR');
      verifyReviewTools(project);
      const release=await native.reviewNativeRelease(project,"1.1.10","candidate");
      ensure(isDeepStrictEqual(release,signed)&&isDeepStrictEqual(selected,await readWindowsInstalledSelection(loc)),'SIGNED-BUILD');
      ensure(isDeepStrictEqual(before,await snapshot())&&
        isDeepStrictEqual(inventory,await backupInventory(loc.runtime,before.receipt)),'CHANGED');
      const final={prepared:observation.prepared,reference,incident,receipt:before.receipt,release,inventory,database:db.expected,auth};
      ensure(await stopped()&&isDeepStrictEqual(matched,checkHeldSupport(final,request,approval)),'FINAL-CHECK');
      return observation.result;
    }
    // Read the verified owner inside the same fenced snapshot. Neither an
    // email supplied by a caller nor a newly created account is sufficient.
    const ownerOnly=action==='compare-owner';
    if(ownerOnly)ensure(!approval&&!!request,'ACTION');
    const result = !ownerOnly?await prepareHeldReference(options):
      await compareHeldOwnerReference(options,auth.operator.id,input.credential.email);
    ensure(await db.verifyDatabase() === true && await stopped(), "FINAL-CHECK");
    if(!reviewing)return result;
    ensure(result.reference===reference&&result.route==='SUPPORT-REVIEW','REFERENCE');
    ensure(isDeepStrictEqual(auth,await authenticate()),'OPERATOR');
    ensure(isDeepStrictEqual(before,await snapshot())&&
      isDeepStrictEqual(inventory,await backupInventory(loc.runtime,before.receipt)),'CHANGED');
    ensure(await stopped() && await db.assertConfiguration()===true,'FINAL-CHECK');
    const context={prepared:result,reference,incident,receipt:before.receipt,release:signed,
                   inventory,database:db.expected,auth};
    if(ownerOnly)return Object.freeze({...compareOwnerRequest(context,request),
      incidentAt:Math.floor(Date.parse(incident.recordedAt)/1000)});
    return action==='request-review'?prepareHeldSupport(context):checkHeldSupport(context,request,approval);
  });
}


// Private to the installed coordinator. Archive the original busy session
// unchanged. The loss marker is the last atomic rename, so a failed step
// always leaves a real startup blocker. No SQL writes or replay.
function ownerArchive(loc,initial,requestDigest,reference){
 const {binding,digests}=initial.evidence;
 const instance=join(loc.control,'instance.json');
 const {pipe}=parseDesktopEvidence(readDesktopEvidence(instance));
 const checkpoint=checkpointName(pipe);
 const builtIn=binding.version==='1.1.20';
 const dir=join(loc.runtime,(builtIn?'windows-owner-review-':'dell-owner-review-')+digests[0]);
 const entries=[
  [loc.runtime,'.ars-writer-loss.json'],
  [loc.runtime,'writer-loss-observation-'+digests[0]+'.json'],
  [loc.runtime,'.ars-writer-drain.json'],
  [loc.control,'instance.json'],
  [loc.control,checkpoint],
  [loc.control,checkpoint+'.reserve'],
  [loc.control,'session-diagnostic-'+pipe.slice(8)+'-writer-cause.json']
 ];
 const paths=entries.map(([root,name])=>join(root,name));
 const moved=new Set();
 const verify=()=>{
  ensure(!hasRetainedDesktopCommitIntent(loc.control),'INTENT');
  ensure(!readdirSync(loc.runtime).some(n=>/^\.ars-(writer-|support-review|recovery-request|reconciliation-evidence|authenticated-review|recovery-review-decision)/i.test(n)&&
   !entries.slice(0,3).some(([,name])=>name===n)),'MIXED');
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
  // Save all seven originals before moving any active record. Keep the
  // observations and diagnostics in place for subsequent investigation.
  for(const [i,p] of paths.entries())retain('original-'+i+'.json',readDesktopEvidence(p).raw);
  const record=Buffer.from(JSON.stringify({schema:1,kind:builtIn?'windows-test-owner-review-112':'dell-test-owner-review',requestDigest,reference,
   digests,release:binding.releaseDigest,tableSet:initial.receipt.tableSetDigest,
   time:new Date().toISOString(),action:builtIn?'reconcile-windows-test-112':'reconcile-dell-test-credit-v1',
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
  return Object.freeze({state:builtIn?'windows-owner-112-archived':'dell-test-review-archived',automaticReplayAllowed:false,operationalReady:false});
 };
}
