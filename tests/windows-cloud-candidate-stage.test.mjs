import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {windowsCloudCandidateNames,validateWindowsCandidateContainer,stageWindowsCloudCandidate} from '../scripts/windows-cloud-candidate-stage.mjs';
const recoveryId='12345678-1234-4123-8123-123456789abc';
const binding={project:'ars-windows-pilot',volume:'ars-windows-pilot_pilot_pgdata'};
const fixture=()=>({Name:'/ars-windows-pilot-postgres',Id:'a'.repeat(64),State:{Running:true,StartedAt:'2026-12-09T00:00:00Z'},Config:{Labels:{'com.docker.compose.project':binding.project,'com.docker.compose.service':'postgres'}},HostConfig:{Privileged:false,PortBindings:{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'5433'}]}},Mounts:[{Destination:'/var/lib/postgresql/data',Type:'volume',Name:binding.volume,RW:true}]});
test('candidate names are unique managed identifiers, never the active database',()=>{
 const names=windowsCloudCandidateNames(recoveryId);
 assert.equal(names.active,'hardware_pos_ars');
 assert.equal(names.candidate,'ars_cloud_candidate_12345678123441238123123456789abc');
 assert.equal(names.previous,'ars_cloud_previous_12345678123441238123123456789abc');
 assert.equal(names.archive,'/tmp/ars-cloud-12345678123441238123123456789abc.dump');
 assert.ok(names.candidate.length<=63&&names.previous.length<=63);
 for(const invalid of ['hardware_pos_ars','../archive',recoveryId+'x',recoveryId.toUpperCase()])assert.throws(()=>windowsCloudCandidateNames(invalid));
});
test('candidate staging rejects changed container, volume, port and service',()=>{
 assert.deepEqual(validateWindowsCandidateContainer(fixture(),binding),{containerId:'a'.repeat(64),startedAt:'2026-12-09T00:00:00Z'});
 for(const mutate of [
  c=>c.Id='not-an-id',c=>c.State.Running=false,c=>c.HostConfig.Privileged=true,
  c=>c.HostConfig.PortBindings['5432/tcp'][0].HostIp='0.0.0.0',c=>c.Mounts[0].Name='another-volume',
  c=>c.Config.Labels['com.docker.compose.service']='app',c=>c.Mounts[0].RW=false
 ]){const c=fixture();mutate(c);assert.throws(()=>validateWindowsCandidateContainer(c,binding));}
});
test('candidate staging is not a callable unprotected restore or activation',async()=>{
 await assert.rejects(stageWindowsCloudCandidate(),/Protected installed Windows staging required/);
 const s=await readFile(new URL('../scripts/windows-cloud-candidate-stage.mjs',import.meta.url),'utf8');
 assert.ok(s.indexOf("retain('cloud-candidate-intent.json'")<s.indexOf("admin.query('CREATE DATABASE"));
 assert.ok(s.indexOf("admin.query('ALTER DATABASE")<s.indexOf('observation=await observeRestoredCandidate'));
 assert.ok(s.indexOf('await assertCandidateFence();',s.indexOf('observation=await observeRestoredCandidate'))<s.indexOf('await candidate.end()'));
 assert.match(s,/--single-transaction','--exit-on-error','--no-owner','--no-acl/);
 assert.doesNotMatch(s,/admin\.query\(['"]DROP DATABASE|pg_terminate_backend|admin\.query\(['"]ALTER DATABASE.*RENAME TO/);
 assert.match(s,/connectionsDisabled:true,operationalRecoveryAuthorized:false,startupAllowed:false/);
});
