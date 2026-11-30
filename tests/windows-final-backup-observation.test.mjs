import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyFinalBackupObservation as verify} from '../scripts/windows-final-backup-observation.mjs';
import {readFileSync} from 'node:fs';
const row={database:'hardware_pos_ars',system_identifier:'7654321098765432101',database_oid:'16384',activity:'CLEAR'};
test('Windows final backup accepts the exact managed database and preserves large cluster identifiers',()=>{
 assert.deepEqual(verify({database:'hardware_pos_ars'},[row]),{database:row.database,systemIdentifier:row.system_identifier,databaseOid:row.database_oid});
 assert.deepEqual(verify({database:'hardware_pos'},[{...row,database:'hardware_pos'}]).database,'hardware_pos');
});
test('Windows final backup rejects busy, unverified, prepared or mismatched databases',()=>{
 for(const activity of ['UNVERIFIED','CLIENTS_PRESENT','PREPARED_TRANSACTIONS',undefined])assert.throws(()=>verify({database:row.database},[{...row,activity}]));
 for(const rows of [[],[row,row],[{...row,database:'hardware_pos'}],[{...row,database_oid:'0'}],[{...row,system_identifier:123}]])assert.throws(()=>verify({database:row.database},rows));
});
test('Windows final backup binds host and Docker observations to the protected archive',()=>{
 const script=readFileSync(new URL('../scripts/prepare-windows-final-backup.ps1',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../scripts/windows-locked-maintenance-backup.mjs',import.meta.url),'utf8');
 assert.match(script,/Assert-ArsDockerClusterMatch \$identity \$dockerIdentity/);
 assert.match(script,/--expected-cluster \$databaseBefore\.database \$databaseBefore\.systemIdentifier \$databaseBefore\.databaseOid/);
 assert.match(script,/Assert-ArsDockerClusterMatch \$databaseBefore \$databaseAfter/);
 assert.equal((worker.match(/if\(expected\)assertMaintenanceClusterMatch\(expected,await readProtectedMaintenanceClusterIdentity\(client,scope\)\)/g)||[]).length,2);
 assert.match(script,/activationApproved=\$false/);
 assert.match(script,/externalWritersExcluded=\$false/);
});

test('protected final backup binds shutdown and config before the worker and during each protected stage',()=>{
 const script=readFileSync(new URL('../scripts/prepare-windows-final-backup.ps1',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../scripts/windows-locked-maintenance-backup.mjs',import.meta.url),'utf8');
 assert.match(script,/--expected-cluster \$databaseBefore\.database \$databaseBefore\.systemIdentifier \$databaseBefore\.databaseOid \$maintenanceDigest \$envHash/);
 assert.match(worker,/const initial=bound\?finalBinding\(\):null/);
 assert.match(worker,/if\(bound\)finalBinding\(\)/);
 assert.match(worker,/protected-final-backup\.json/);
 assert.match(worker,/locksObserved:true,activationAllowed:false,continuousExclusionVerified:false/);
 assert.match(script,/Protected final backup receipt mismatch/);
 assert.match(script,/protectedReceiptSha256=\$receiptHash/);
 assert.ok(script.indexOf('Protected final backup receipt mismatch')<script.indexOf('[IO.Directory]::Move($pending,$target)'));
});

test('Windows coordinator retains maintenance scope through full set verification and switch preflight checks the receipt',()=>{
 const script=readFileSync(new URL('../scripts/prepare-windows-final-backup.ps1',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../scripts/windows-locked-maintenance-backup.mjs',import.meta.url),'utf8');
 const plan=readFileSync(new URL('../scripts/plan-windows-update-switch.ps1',import.meta.url),'utf8');
 const verify=worker.indexOf('await verifyBackup(result.archive,{signal:scope.signal})');
 const receipt=worker.indexOf("openSync(join(destination,'protected-final-backup.json')");
 assert.ok(verify>worker.indexOf('await runVerifiedInstalledWindowsBackup'));
 assert.ok(receipt>verify);
 assert.ok(worker.indexOf('return result.archive;',receipt)>receipt);
 assert.match(worker,/backupSetVerified:true,locksObserved:true,activationAllowed:false,continuousExclusionVerified:false/);
 for(const source of [script,plan]){
  assert.match(source,/\$receipt\.backupSetVerified -isnot \[bool\] -or -not \$receipt\.backupSetVerified/);
  assert.match(source,/\$receipt\.continuousExclusionVerified -isnot \[bool\] -or \$receipt\.continuousExclusionVerified/);
 }
 assert.match(plan,/New protected final backup receipt required/);
 assert.match(plan,/Protected backup binding changed during preflight/);
 assert.match(plan,/activationAllowed=\$false;rollbackAllowed=\$false/);
});
