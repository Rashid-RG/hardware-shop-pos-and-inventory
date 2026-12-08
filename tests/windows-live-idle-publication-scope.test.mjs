import test from 'node:test';
import assert from 'node:assert/strict';
import {isRegisteredLocalWindowsIdleScope} from '../scripts/windows-live-idle-publication-scope.mjs';
import * as policy from '../scripts/writer-loss-closure-policy.mjs';
test('only registered local Windows pilot deployment qualifies for idle publication',()=>{
 const args={platform:'win32',localAppData:'C:\\Users\\Operator\\AppData\\Local',runtime:'C:\\Users\\Operator\\AppData\\Local\\RS Nextward\\ARS Distributor\\runtime',databaseUrl:'postgresql://ars:fixture@127.0.0.1:5433/hardware_pos_ars'};
 assert.equal(isRegisteredLocalWindowsIdleScope(args),true);
 for(const change of [{platform:'linux'},{localAppData:'relative'},{runtime:'C:\\other'},{databaseUrl:args.databaseUrl.replace('5433','55433')},{databaseUrl:args.databaseUrl.replace('127.0.0.1','remote.invalid')},{databaseUrl:args.databaseUrl.replace('hardware_pos_ars','other')},{databaseUrl:args.databaseUrl+'?host=remote.invalid'},{databaseUrl:args.databaseUrl.replace('ars:fixture','postgres:fixture')},{databaseUrl:args.databaseUrl.replace(':fixture','')}]){
  assert.equal(isRegisteredLocalWindowsIdleScope({...args,...change}),false,JSON.stringify(change));
 }
 assert.equal(policy.liveIdleOperationalPublicationEnabled,true);
 for(const flag of ['writerLossClosureEnabled','interruptedReadinessLaunchEnabled','interruptedOperationalReleaseEnabled'])assert.equal(policy[flag],false);
 assert.equal(policy.allowLiveIdleOperationalPublication('not-a-registered-runtime'),false);
});
