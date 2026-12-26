// Run the release checker in an isolated process. Never access a live URL.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const script=`
 import fs from 'node:fs/promises';
 import timers from 'node:timers/promises';
 import {syncBuiltinESMExports} from 'node:module';
 timers.setTimeout=async ms=>console.log('wait',ms);
 syncBuiltinESMExports();
 const scenario=process.argv[1];
 const counts=new Map();
 globalThis.fetch=async(url,options)=>{
  if(options.redirect!=='error')throw Error('Redirects must be refused');
  const name=new URL(url).pathname.split('/').pop();
  const count=(counts.get(name)||0)+1;
  counts.set(name,count);
  console.log('attempt',name,count);
  if(scenario==='persistent'||(scenario==='temporary'&&count<3))return new Response('',{status:503});
  if(scenario==='missing')return new Response('',{status:404});
  const bytes=await fs.readFile('public/email/'+name);
  if(scenario==='changed')bytes[30]^=1;
  return new Response(bytes,{headers:{'content-type':'image/png'}});
 };
 await import('./scripts/verify-business-email-branding.mjs');
`;
for(const [scenario,attempts,expected] of [['temporary',3,0],['persistent',3,1],['missing',1,1],['changed',1,1]]){
 test('public artwork check: '+scenario,()=>{
  const run=spawnSync(process.execPath,['--input-type=module','-e',script,scenario],{
   cwd:fileURLToPath(new URL('../',import.meta.url)),encoding:'utf8',timeout:10000});
  assert.equal(run.status,expected,run.stderr);
  for(const file of ['ars-distributors.png','rs-nextward.png']){
   assert.equal(run.stdout.split('attempt '+file+' ').length-1,attempts);
  }
  assert.equal(run.stdout.split('wait ').length-1,2*(attempts-1));
  if(scenario==='changed')assert.match(run.stderr,/differs from approved/);
  if(scenario==='temporary')assert.match(run.stdout,/Both public logos verified/);
 });
}
