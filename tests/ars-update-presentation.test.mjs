import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {updateSteps,updateDownloadPercent,updateCheckInterval} from '../src/utils/updatePresentation.ts';

test('update preparation stages report actual progress without authorizing activation',()=>{
 const cases={
  idle:['waiting','waiting','waiting','locked'],
  'checking-signature':['active','waiting','waiting','locked'],
  downloading:['active','waiting','waiting','locked'],
  cancelled:['failed','waiting','waiting','locked'],
  failed:['failed','waiting','waiting','locked'],
  verified:['complete','waiting','waiting','locked'],
  staging:['complete','active','waiting','locked'],
  'stage-failed':['complete','failed','waiting','locked'],
  'source-staged':['complete','waiting','waiting','locked'],
  building:['complete','active','waiting','locked'],
  'build-failed':['complete','failed','waiting','locked'],
  'build-staged':['complete','complete','waiting','locked'],
  'backing-up':['complete','complete','active','locked'],
  'backup-failed':['complete','complete','failed','locked'],
  'backup-ready':['complete','complete','complete','locked'],
  unknown:['waiting','waiting','waiting','locked']
 };
 for(const [phase,expected] of Object.entries(cases))assert.deepEqual(updateSteps(phase).map(s=>s.state),expected,phase);
});
test('download percentage and check interval use reported values, not estimates',()=>{
 for(const [received,total,expected] of [[0,100,0],[50,100,50],[99,100,99],[110,100,100],[10,null,null],[10,0,null],[-1,100,null],[Infinity,100,null],[1,NaN,null]])assert.equal(updateDownloadPercent(received,total),expected);
 assert.equal(updateCheckInterval(21600000),'Every 6 hours');
 assert.equal(updateCheckInterval(3600000),'Every 1 hour');
 assert.equal(updateCheckInterval(90000),'Every 1.5 min');
 assert.equal(updateCheckInterval(null),'Interval not reported');
});
test('update UI preserves explicit preflight consent and protects against stale polling responses',()=>{
 const ui=readFileSync(new URL('../src/components/SoftwareUpdateView.tsx',import.meta.url),'utf8');
 assert.match(ui,/started===generation.current/);
 assert.match(ui,/lock.current\|\|polling\|\|c.signal.aborted/);
 assert.match(ui,/generation.current\+\+/);
 assert.match(ui,/if\(lock.current\|\|error\)return/);
 assert.match(ui,/CREATE PREFLIGHT BACKUP/);
 assert.match(ui,/if\(await confirmation\.ask\(\{title:'Create pre-update backup'/);
 assert.match(ui,/\)\)void downloadAction\(false,false,false,true\)/);
 assert.match(ui,/Live update activation is not enabled/);
 assert.match(ui,/A preflight backup does not replace the final stopped-database backup/);
});

test('every privileged desktop update route authenticates before checking the role',()=>{
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 for(const path of ['details','check','download','prepare-one-click','prepare','prepare-build','preflight-backup','cancel-download']){
  const verb=path==='details'?'get':'post';
  assert.ok(server.includes("app."+verb+"('/api/desktop-update/"+path+"',requireAuth,requireRole(['Super Admin']),"),path);
 }
 assert.match(server,/liveInstallationAvailable:false/);
});
