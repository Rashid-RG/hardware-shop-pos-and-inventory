import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../scripts/mint/recovery-center.py',import.meta.url),'utf8');
test('Mint graphical recovery center uses saved identity and offline diagnostic command',()=>{
 assert.match(source,/database-binding\.json/);
 assert.match(source,/writer-loss-offline-diagnostics\.mjs/);
 assert.match(source,/startupAllowed.*is not False/);
 assert.match(source,/--no-markup/);
 assert.doesNotMatch(source,/systemctl|docker compose|\.unlink\(|runIncidentRestore/);
});

test('Mint offers isolated backup verification using a graphical file chooser',()=>{
 assert.match(source,/--file-selection/);
 assert.match(source,/writer-loss-backup-test\.mjs/);
 assert.match(source,/TEST ISOLATED BACKUP/);
 assert.match(source,/report\.get\("recoveryAllowed"\) is not False/);
});

test('Mint review preparation requires settled session and actual operator findings',()=>{
 assert.match(source,/noDatabaseActivityObserved.*is True/);
 assert.match(source,/writer-loss-prepare-review\.mjs/);
 assert.match(source,/PREPARE INCIDENT REVIEW/);
 assert.match(source,/--entry/);
});

test('Mint verifies retained incident review graphically',()=>{
 assert.match(source,/writer-loss-review-workflow\.mjs/);
 assert.match(source,/VERIFY INCIDENT REVIEW/);
 assert.match(source,/evidenceIntegrityMatched.*is True/);
});

test('Mint administrator review uses password dialogs and stdin',()=>{
 assert.match(source,/--password/);
 assert.match(source,/input=payload/);
 assert.match(source,/VERIFY ADMIN REVIEW/);
});

test('Mint recovery offers protected drain without force stopping PostgreSQL',()=>{
 assert.match(source,/incident-drain\.py/);
 assert.match(source,/Stop the protected POS session for review/);
 assert.match(source,/Restart remains blocked/);
});

test('Mint offers fresh protected backup and full comparison',()=>{
 assert.match(source,/writer-loss-final-backup\.mjs/);
 assert.match(source,/CREATE VERIFIED INCIDENT BACKUP/);
});
