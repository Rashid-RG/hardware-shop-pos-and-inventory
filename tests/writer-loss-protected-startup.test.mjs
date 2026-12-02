import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {matchesRecoveryStartupAttempt,captureWriterRecoveryStartupEvidence,retainWriterRecoveryStartupAttempt} from '../scripts/writer-loss-protected-startup.mjs';
const h=x=>x.repeat(64),project=resolve('project'),runtime=resolve('runtime'),database={database:'hardware_pos_ars',databaseOid:'123',systemIdentifier:'456'};
const context={authorization:{binding:{incidentDigest:h('a'),releaseDigest:h('b'),database},serverDigest:h('c'),project,version:'1.0.1'},authorizationDigest:h('d'),pendingDigest:h('e'),runtime,configuration:{databaseBindingDigest:h('f'),runtimeConfigDigest:h('1')}};
const attempt={schema:1,kind:'writer-loss-protected-startup',incidentDigest:h('a'),releaseDigest:h('b'),serverDigest:h('c'),authorizationDigest:h('d'),pendingDigest:h('e'),project,runtime,version:'1.0.1',database,owner:{pid:123,started:'fixture'},...context.configuration,createdAt:new Date().toISOString(),activationAllowed:false,businessTrafficAllowed:false};
test('private startup attempt is scoped to exact incident, release, database and no traffic',()=>{
 assert.equal(matchesRecoveryStartupAttempt(attempt,context),true);
 for(const x of [{pendingDigest:h('2')},{serverDigest:h('2')},{runtimeConfigDigest:h('2')},{businessTrafficAllowed:true},{activationAllowed:true},{owner:{pid:0,started:'fixture'}},{database:{...database,databaseOid:'999'}}])assert.equal(matchesRecoveryStartupAttempt({...attempt,...x},context),false);
});
test('live attempt creation and capture remain disabled',async()=>{
 await assert.rejects(retainWriterRecoveryStartupAttempt({},{}),/awaits native/);
 assert.throws(()=>captureWriterRecoveryStartupEvidence({},{}),/awaits native/);
});
test('incident child sends private preflight only before normal schema initialization',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const i=s.indexOf('async function startServer()'),j=s.indexOf('// Recovery initialization may already have committed',i),section=s.slice(i,j);
 assert.match(section,/if\(incidentHandoffRequested\(\)\)/);
 assert.match(section,/await assertNativeChildWriter/);
 assert.match(section,/incident-preflight-ready/);
 assert.ok(i>=0&&j>i);
 assert.match(section,/return;/);
 assert.ok(j<s.indexOf('await runRecoverySchemaStage(database=>initPostgres(database))',i));
 assert.doesNotMatch(section,/app\.listen|await loadDb/);
});
