// A managed 1.1.10 commit probe timed out. The old client cannot prove
// which task was running. Keep the busy checkpoint and every startup hold.
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {readDesktopEvidence,parseDesktopEvidence,checkpointName,hasRetainedDesktopCommitIntent,verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
import {compareHeldDesktopBinding} from './windows-managed-desktop-session-binding.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {readWindowsInstalledSelection} from './installed-release-selection.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
import {packedCreditSql,retainedPackedReceipt} from './writer-loss-packed-review.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from './desktop-exclusive-review.mjs';
import {fingerprintPublicTables} from './uninstall-table-fingerprints.mjs';

const hash=v=>createHash('sha256').update(v).digest('hex');
const requireMatch=value=>{if(value!==true)throw Error('Held timeout comparison unavailable.');};
const blocked=Object.freeze({startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false,
 operationalReady:false,accountingVerified:false,independenceVerified:false,approvalGranted:false});

export function readTimeoutEvidence(loc,incident,project){
 const digests=[];
 const read=(dir,name)=>{
  const saved=readDesktopEvidence(join(dir,name));
  digests.push(saved.digest);
  return parseDesktopEvidence(saved);
 };
 const {pid,incidentDigest,recordedAt}=incident;
 const m=read(loc.runtime,'.ars-writer-loss.json');
 requireMatch(incident.state==='reconciliation-required'&&digests[0]===incidentDigest&&m.schema===1&&
   m.pid===pid&&m.reason==='writer-lease-lost'&&m.recordedAt===recordedAt&&m.reconciliationRequired===true);
 const observation=read(loc.runtime,'writer-loss-observation-'+incidentDigest+'.json');
 requireMatch(equal(observation,{schema:1,kind:'writer-loss-activity-observation',pid,incidentDigest,
   activity:'unsettled-or-unknown',startupAllowed:false,recoveryAllowed:false}));
 const drain=read(loc.runtime,'.ars-writer-drain.json');
 requireMatch(drain.schema===1&&drain.kind==='incident-session-drained'&&drain.pid===pid&&
   drain.incidentDigest===incidentDigest&&drain.poolDrained===true&&drain.writerSessionClosed===true&&
   drain.ordinaryShutdownVerified===false&&drain.businessOperationsReconciled===false&&
   drain.otherSessionsAbsentVerified===false&&drain.startupAllowed===false&&drain.recoveryAllowed===false&&
   Date.parse(drain.recordedAt)>=Date.parse(recordedAt)&&Date.parse(drain.recordedAt)<=Date.now());
 const instance=read(loc.control,'instance.json');
 requireMatch(instance.schema===1&&instance.pid===pid&&instance.project===project&&
   typeof instance.startedUtc==='string'&&/^[1-9]\d{0,18}$/.test(instance.startedUtc));
 const name=checkpointName(instance.pipe);
 const {schema,kind,pipe,pid:owner,phase,sequence,activationAllowed,...binding}=read(loc.control,name);
 const digest=digests.at(-1);
 read(loc.control,name+'.reserve');
 requireMatch(digests.at(-1)===digest&&schema===1&&kind==='windows-desktop-session-checkpoint'&&
   owner===pid&&pipe===instance.pipe&&phase==='busy'&&activationAllowed===false&&
   Number.isSafeInteger(sequence)&&sequence>=2&&!Object.hasOwn(binding,'checkout')&&
   binding.project===project&&binding.runtime===loc.runtime&&binding.version==='1.1.10');
 const cause=read(loc.control,'session-diagnostic-'+pipe.slice(8)+'-writer-cause.json');
 const delta=Date.parse(cause.recordedAt)-Date.parse(recordedAt);
 requireMatch(cause.schema===1&&cause.kind==='windows-writer-failure-diagnostic'&&cause.pid===pid&&
   cause.pipe===pipe&&cause.checkpointDigest===digest&&cause.origin==='commit'&&
   cause.classification==='query-read-timeout'&&cause.startupGateHeld===false&&
   !Object.hasOwn(cause,'beforeLoss')&&delta>=0&&delta<=60000&&
   Date.parse(cause.recordedAt)<=Date.parse(drain.recordedAt)&&cause.startupAllowed===false&&
   cause.recoveryAllowed===false&&!hasRetainedDesktopCommitIntent(loc.control));
 return {binding,digests,drainedAt:drain.recordedAt};
}

// Do not confuse an uncertain email submission with a missing invoice.
// No queue is consumed here. An ambiguous send must be reviewed separately.
export async function checkHeldRecords(client,incident,receipt){
 const result=await client.query(packedCreditSql);
 requireMatch(result.rows.length===1&&result.rows[0].linked===true&&result.rows[0].quantities===true);
 const {rows}=await client.query(`SELECT
   NOT EXISTS(SELECT 1 FROM public.sales_transactions WHERE created_at >= $1::timestamptz-interval '10 minutes')
   AND NOT EXISTS(SELECT 1 FROM public.stock_logs WHERE created_at IS NULL OR created_at >= $1::timestamptz-interval '10 minutes')
     AS quiet,
   NOT EXISTS(SELECT 1 FROM public.ars_business_email_outbox o WHERE o.state NOT IN ('queued','accepted','blocked')
      OR NOT EXISTS(SELECT 1 FROM public.sales_transactions t WHERE t.id=o.invoice_id AND t.shop_id=o.shop_id))
   AND NOT EXISTS(SELECT 1 FROM public.ars_customer_email_outbox o WHERE o.kind='invoice'
      AND NOT EXISTS(SELECT 1 FROM public.sales_transactions t WHERE t.id=o.source_id AND t.customer_id=o.customer_id AND t.shop_id=o.shop_id))
   AND NOT EXISTS(SELECT 1 FROM public.ars_customer_email_attempts a WHERE a.state IS DISTINCT FROM 'accepted'
      OR NOT EXISTS(SELECT 1 FROM public.ars_customer_email_outbox o WHERE o.id=a.job_id AND o.shop_id=a.shop_id))
     AS delivery`,[incident.recordedAt]);
 requireMatch(rows.length===1&&rows[0].quiet===true);
 const tables=Object.entries(await fingerprintPublicTables(client)).sort(([a],[b])=>a<b?-1:a>b?1:0);
 requireMatch(tables.length===receipt.tableCount&&hash(JSON.stringify(tables))===receipt.tableSetDigest);
 return rows[0].delivery===true?'no-uncertain-send-observed':'review-delivery';
}

// SHARE locks need a normal transaction in PostgreSQL. Only SELECTs and
// transaction-local settings run inside the fence and it always rolls back.
export async function compareUnderMaintenance({client,expected,incident,snapshot,assertStopped}){
 const initial=await snapshot();
 const verify=async scope=>{
  await scope.assertActive();
  requireMatch(await assertStopped());
  await verifyDesktopSessionDatabase(client,{database:expected});
  requireMatch(equal(initial,await snapshot()));
  await scope.assertActive();
 };
 const result=await withMaintenanceSession(client,expected.database,session=>
  withMaintenanceTableFence(client,session,fence=>withExclusiveDesktopReview(client,fence,async scope=>{
   await client.query("SET LOCAL statement_timeout='15s'");
   await client.query('SET LOCAL search_path=pg_catalog');
   await verify(scope);
   const delivery=await checkHeldRecords(client,incident,initial.receipt);
   await verify(scope);
   return {state:'held-records-compared',activity:'unsettled-or-unknown',delivery,
    independentReviewRequired:true,observationOnly:true,...blocked};
  })));
 requireMatch(await assertStopped());
 return result;
}

export async function reviewInstalledTimeout(root,expected,digest){
 const loc=installedStartupLocations();
 requireMatch(process.platform==='win32'&&root===loc.runtime);
 const incident=await inspectWriterLoss(root);
 requireMatch(incident.state==='reconciliation-required'&&incident.incidentDigest===digest);
 const project=join(loc.state,'prepared-releases','1.1.10');
 const selected=await readWindowsInstalledSelection(loc);
 requireMatch(selected.version==='1.1.10'&&selected.project===project);
 const native=createWindowsNativeHost({loc,toolProject:project});
 return native.withMutex(async()=>{
  const stopped=async()=>await native.assertMutex()===true&&await native.assertIncidentStopped(incident)===true;
  requireMatch(await stopped());
  const signed=await native.reviewNativeRelease(project,'1.1.10','candidate');
  requireMatch(signed.schema===1&&signed.provenance==='signed-source-and-local-build'&&signed.activationAllowed===false&&Object.keys(selected).every(k=>signed[k]===selected[k]));
  const {default:pg}=await import('pg'),{default:dotenv}=await import('dotenv');
  const db=await createInstalledDatabaseHost({loc,native,Client:pg.Client,parseEnv:dotenv.parse});
  requireMatch(equal(db.expected,expected)&&await db.verifyDatabase()===true);
  const snapshot=async()=>{
   const evidence=readTimeoutEvidence(loc,incident,project);
   const b=evidence.binding;
   requireMatch(b.releaseDigest===signed.digest&&b.serverDigest===signed.serverDigest&&equal(b.database,expected));
   await compareHeldDesktopBinding(loc,b,()=>native.assertMutex());
   const receipt=await retainedPackedReceipt(root,incident);
   requireMatch(Date.parse(receipt.recordedAt)>=Date.parse(evidence.drainedAt)&&
     equal(evidence,readTimeoutEvidence(loc,incident,project))&&await db.assertConfiguration()===true);
   return {evidence,receipt};
  };
  return compareUnderMaintenance({client:db.createClient(),expected,incident,snapshot,assertStopped:stopped});
 });
}
