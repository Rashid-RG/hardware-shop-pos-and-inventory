import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {advanceTrail,backDestination} from '../src/utils/workspaceTrail.mjs';
const allowed=['dashboard','customers','pos','reports','accounting'];
const visit=(trail,tab)=>advanceTrail(trail,tab,allowed);
test('Back unwinds a module at a time without bouncing and dashboard resets',()=>{
 let trail=['dashboard','customers','pos','reports'].reduce(visit,[]);
 for(const [from,to] of [['reports','pos'],['pos','customers'],['customers','dashboard']]){
  assert.equal(backDestination(trail,from,allowed),to);
  trail=visit(trail,to);
 }
 assert.deepEqual(trail,[]);assert.equal(backDestination(trail,'dashboard',allowed),null);
});
test('restored pages, revoked permissions, new scopes and blocked actions',()=>{
 const trail=['accounting','pos'];
 assert.equal(backDestination(trail,'pos',['dashboard','pos']),'dashboard');
 assert.equal(backDestination([],'pos',allowed),'dashboard');
 assert.equal(backDestination(trail,'reports',['dashboard'] ),null);
 assert.deepEqual(visit(trail,'pos'),trail);
 assert.deepEqual(visit(trail,'unauthorized'),[]);
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 assert.match(app,/old.scope===trailScope\?old.tabs:\[\]/);
 assert.match(app,/if\(backTab\)navigateToTab\(backTab\)/);
 assert.match(app,/requestNavigation\(\(\)=>setActiveTab\(tab\)\)/);
 assert.match(app,/const trailScope=JSON.stringify\(\[hydrationScope,taxConfig.activeShopId\]\)/);
});
test('history stays bounded without recording business data',()=>{
 const t=Array.from({length:500},(_,i)=>allowed[1+i%4]).reduce(visit,[]);
 assert.equal(t.length,20);assert.ok(t.every(x=>allowed.includes(x)));
});
