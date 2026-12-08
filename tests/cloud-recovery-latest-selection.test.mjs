import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describeRecoverySets} from '../scripts/cloud-recovery-download.mjs';
const windows='ars-hardware_pos_ars-20261207-100000-000-'+ 'a'.repeat(32)+'-with-uploads';
const mint='ars-mint-20261208T100000Z-'+ 'b'.repeat(32)+'-v2-database-only';
const now=Date.parse('2026-12-09T00:00:00Z');
test('latest date is ordered across archive formats, not by filename',()=>{
 const r=describeRecoverySets([windows,mint,'ars-legacy-database-only'],now);
 assert.equal(r.latest.stem,mint);
 assert.equal(r.entries[0].includesUploads,false);
 assert.equal(r.entries[2].capturedAt,null);
});
test('ambiguous dates and unknown dates require manual selection',()=>{
 assert.equal(describeRecoverySets([windows,windows.replace('a'.repeat(32),'c'.repeat(32))],now).latest,null);
 assert.equal(describeRecoverySets(['ars-legacy-database-only'],now).latest,null);
 assert.equal(describeRecoverySets([mint],Date.parse('2026-12-07T00:00:00Z')).latest,null);
});
test('latest selection happens inside the existing locked verified download',()=>{
 const code=readFileSync(new URL('../scripts/cloud-recovery-download.mjs',import.meta.url),'utf8');
 const fn=code.split('export async function downloadEncryptedRecoverySet')[1].split('export async function verifiedDownloadedRecovery')[0];
 assert.ok(fn.indexOf('withDriveBackupLock')<fn.indexOf('describeRecoverySets(sets).latest'));
 assert.ok(fn.indexOf('describeRecoverySets(sets).latest')<fn.indexOf('await verifyBackup'));
 assert.match(fn,/restored:false/);
});
