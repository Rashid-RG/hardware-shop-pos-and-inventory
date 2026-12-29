// Child process only. The Windows TEST job owns this disposable cluster.
// No ARS UI, real installation, business credentials or external services.
import assert from 'node:assert/strict';
import {realpathSync} from 'node:fs';
import {dirname,basename} from 'node:path';
import {once} from 'node:events';
import pg from 'pg';
import {withMaintenanceSession} from '../scripts/database-maintenance-session.mjs';
import {withMaintenanceTableFence} from '../scripts/database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from '../scripts/desktop-exclusive-review.mjs';
import {probeHeldWriter} from '../scripts/windows-held-writer-probe.mjs';
import {HANDOFF_CLASS,WRITER_ID,TRANSACTION_FENCE_ID} from '../scripts/database-handoff-gate.mjs';
import {inspectWriterLoss} from '../scripts/writer-loss-inspection.mjs';
import {compareHeldOwnerReference} from '../scripts/windows-held-review-request.mjs';

const url='postgresql://postgres@127.0.0.1:55438/hardware_pos_ci';
assert.equal(process.platform,'win32');
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.GITHUB_REF,'refs/heads/codex/ars-1112-single-owner-recovery-test');
assert.equal(process.env.ARS_WAKE_ISOLATED_PG,'1');
assert.equal(process.env.DATABASE_URL,url);
assert.ok(process.send);
const [{phase,expected,root,incident,receipt}]=await once(process,'message');
assert.equal(expected.database,'hardware_pos_ci');
assert.match(basename(realpathSync(root)),/^ars-packed-[a-zA-Z0-9]+$/);
const retained=await inspectWriterLoss(root);
assert.equal(retained.state,'reconciliation-required');
assert.equal(retained.incidentDigest,incident.incidentDigest);
assert.equal(retained.startupAllowed,false);
assert.equal(retained.recoveryAllowed,false);
const connect=()=>new pg.Client({connectionString:url,connectionTimeoutMillis:5000});
const guard=connect();
await guard.connect();
try{
 const {rows:[r]}=await guard.query(`SELECT current_setting('data_directory') AS dir,
 system_identifier::text AS id FROM pg_control_system()`);
 const data=realpathSync(r.dir);
 assert.equal(data.toLowerCase(),realpathSync(process.env.ARS_CI_PG_DATA).toLowerCase());
 assert.equal(dirname(data).toLowerCase(),realpathSync(process.env.RUNNER_TEMP).toLowerCase());
 assert.match(basename(data),/^wake-[a-f0-9-]{36}$/i);
 assert.equal(r.id,expected.systemIdentifier);
}finally{await guard.end();}
const client=connect();
if(phase==='reopen'){
 const evidence=await compareHeldOwnerReference({client,expected,incident,snapshot:async()=>({receipt}),
  assertStopped:async()=>true,config:{}},'owner-a','operator@example.invalid');
 process.send({phase,evidence},()=>process.disconnect());
}else{
 assert.ok(['partial','both'].includes(phase));
 const peer=connect();
 await withMaintenanceSession(client,expected.database,session=>withMaintenanceTableFence(client,session,
  fence=>withExclusiveDesktopReview(client,fence,scope=>probeHeldWriter({
   client,scope,expected,incident,receipt,createClient:()=>peer,async assertCurrent(){
    if(!peer.processID)return true;
    const {rows}=await client.query(`SELECT objid::integer AS id FROM pg_locks
     WHERE locktype='advisory' AND pid=$1 AND classid=$2 AND granted ORDER BY objid`,
     [peer.processID,HANDOFF_CLASS]);
    const keys=rows.map(r=>r.id);
    if(keys.length!==(phase==='partial'?1:2))return true;
    assert.deepEqual(keys,phase==='partial'?[WRITER_ID]:[WRITER_ID,TRANSACTION_FENCE_ID]);
    assert.equal((await peer.query('SHOW transaction_read_only')).rows[0].transaction_read_only,'on');
    process.send({phase,keys});
    // Block until the parent stops this child. No graceful cleanup is run.
    await once(process,'disconnect');
    throw Error('The parent exited before interrupting the review.');
   }
  }))));
 assert.fail('Expected an interruption during writer transfer');
}
