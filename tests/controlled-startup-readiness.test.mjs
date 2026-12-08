import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
test('actual POS rechecks writer ownership and maintenance evidence before binding listener',()=>{
 const startup=source.slice(source.indexOf('async function startServer()'));
 const listener=startup.indexOf('app.listen(');
 const hydrate=startup.indexOf('await loadDb()');
 for(const check of ['await assertWriterBeforeCommit()','assertOrdinaryStartupAllowed()','assertNoWriterLoss(runtimePaths.root)']){
  assert.ok(startup.indexOf(check,hydrate)>hydrate&&startup.indexOf(check,hydrate)<listener,check);
 }
});
test('readiness requires the current live writer and preserves the non-desktop pool fence',()=>{
 const start=source.indexOf("app.get('/api/ready'");
 const route=source.slice(start,source.indexOf('// One-time setup',start));
 assert.match(route,/interruptedWriteRequiresReview/);
 assert.match(route,/!singleWriterLease/);
 assert.match(route,/const lease=singleWriterLease;\s*await verifyReadinessDatabase\(\{\s*registeredDesktop:!!desktopCheckpoint,\s*verifyWriter:async\(\)=>await verifyWriterRead\(lease,registeredDesktopNeedsWriterCheck\(\)\),\s*probePool:\(\)=>pool.query\('SELECT 1'\)/);
 const after=route.slice(route.indexOf('await verifyReadinessDatabase'));
 assert.match(after,/if\(singleWriterLease!==lease\|\|!databaseWriteHealthy\|\|interruptedWriteRequiresReview\)throw Error/);
 assert.ok(after.indexOf('if(singleWriterLease!==lease')<after.indexOf('res.json('));
 const helper=readFileSync(new URL('../scripts/desktop-readiness-database.mjs',import.meta.url),'utf8');
 assert.match(helper,/if\(await verifyWriter\(\)!==true\)throw Error[^;]*;\s*if\(!registeredDesktop\)\{\s*await probePool\(\);\s*if\(await verifyWriter\(\)!==true\)throw Error/);
 assert.match(route,/if \(shutdownRequested\).*503/);
});

test('installed readiness refuses another release or process on the POS port',async()=>{
 const {createServer}=await import('node:http');
 const {verifyInstalledRelease}=await import('../scripts/verify-installed-release-readiness.mjs');
 const ready={ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',buildVersion:'1.2.3',processId:4123};
 const server=createServer((_req,res)=>res.end(JSON.stringify(ready)));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const {port}=server.address();
  await verifyInstalledRelease('1.2.3',4123,port);
  await assert.rejects(verifyInstalledRelease('1.2.4',4123,port),/does not match/);
  await assert.rejects(verifyInstalledRelease('1.2.3',4124,port),/does not match/);
  ready.database='unreachable';
  await assert.rejects(verifyInstalledRelease('1.2.3',4123,port),/does not match/);
 }finally{
  await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
 }
});


test('installed readiness bounds response size and rejects malformed or failed responses',async()=>{
 const {createServer}=await import('node:http');
 const {verifyInstalledRelease}=await import('../scripts/verify-installed-release-readiness.mjs');
 const ready={ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',buildVersion:'1.2.3',processId:4123};
 let mode='large';
 const server=createServer((_req,res)=>{
  if(mode==='large'){res.write(JSON.stringify({...ready,padding:'x'.repeat(17000)}));res.end();}
  else if(mode==='invalid')res.end('{invalid');
  else if(mode==='unready'){res.statusCode=503;res.end(JSON.stringify(ready));}
  else if(mode==='redirect'){res.statusCode=302;res.setHeader('Location','/elsewhere');res.end();}
  else res.end(JSON.stringify(ready));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const {port}=server.address();
  await assert.rejects(verifyInstalledRelease('1.2.3',4123,port),/exceeds limit/);
  mode='invalid';await assert.rejects(verifyInstalledRelease('1.2.3',4123,port),/Invalid POS readiness response/);
  mode='unready';await assert.rejects(verifyInstalledRelease('1.2.3',4123,port),/not ready/);
  mode='redirect';await assert.rejects(verifyInstalledRelease('1.2.3',4123,port));
  mode='valid';await verifyInstalledRelease('1.2.3',4123,port);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});


test('protected startup wait retries 503 but fails immediately on wrong identity',async()=>{
 const {createServer}=await import('node:http');
 const {waitForInstalledRelease}=await import('../scripts/verify-installed-release-readiness.mjs');
 let requests=0,checks=0,mode='starting';
 const server=createServer((_req,res)=>{
  requests++;
  if(mode==='starting'&&requests<3){res.statusCode=503;res.end();return;}
  res.end(JSON.stringify({ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',buildVersion:'1.2.3',processId:mode==='wrong'?99:4123}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const options={port:server.address().port,timeoutMs:3000,intervalMs:20,assertActive:async()=>{checks++;}};
  await waitForInstalledRelease('1.2.3',4123,options);
  assert.equal(requests,3);assert.ok(checks>=6);
  mode='wrong';requests=0;
  await assert.rejects(waitForInstalledRelease('1.2.3',4123,options),/does not match/);
  assert.equal(requests,1);
  await assert.rejects(waitForInstalledRelease('1.2.3',4123,{...options,assertActive:async()=>{throw Error('Protection lost');}}),/Protection lost/);
  assert.equal(requests,1);
  const controller=new AbortController();controller.abort();
  await assert.rejects(waitForInstalledRelease('1.2.3',4123,{...options,signal:controller.signal}),/cancelled/);
  assert.equal(requests,1);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});


test('protected startup wait rejects sustained unavailability and preserves cancellation',async()=>{
 const {createServer}=await import('node:http');
 const {waitForInstalledRelease}=await import('../scripts/verify-installed-release-readiness.mjs');
 const {performance}=await import('node:perf_hooks');
 let requests=0,checks=0;
 const server=createServer((_req,res)=>{requests++;res.statusCode=503;res.end();});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const options={port:server.address().port,timeoutMs:350,intervalMs:20,assertActive:async()=>{checks++;}};
  const started=performance.now();
  await assert.rejects(waitForInstalledRelease('1.2.3',4123,options),/deadline exceeded/);
  assert.ok(performance.now()-started>=300);
  assert.ok(requests>=1);
  assert.ok(checks>=2);
  const controller=new AbortController();
  const pending=waitForInstalledRelease('1.2.3',4123,{...options,timeoutMs:5000,signal:controller.signal,assertActive:async()=>{controller.abort();}});
  await assert.rejects(pending,/cancelled/);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('readiness success cannot override protection loss during final check',async()=>{
 const {createServer}=await import('node:http');
 const {waitForInstalledRelease}=await import('../scripts/verify-installed-release-readiness.mjs');
 let requests=0,checks=0;
 const server=createServer((_req,res)=>{
  requests++;
  res.end(JSON.stringify({ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',buildVersion:'1.2.3',processId:4123}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  await assert.rejects(waitForInstalledRelease('1.2.3',4123,{port:server.address().port,timeoutMs:3000,assertActive:async()=>{
   if(++checks===2)throw Error('Protection lost after readiness');
  }}),/Protection lost after readiness/);
  assert.equal(requests,1);assert.equal(checks,2);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('readiness rejects a response body that stalls after headers',async()=>{
 const {createServer}=await import('node:http');
 const {verifyInstalledRelease}=await import('../scripts/verify-installed-release-readiness.mjs');
 const server=createServer((_req,res)=>{
  res.writeHead(200,{'Content-Type':'application/json'});
  res.write('{"ok":true,');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  await assert.rejects(verifyInstalledRelease('1.2.3',4123,server.address().port,{timeoutMs:200}));
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});


test('readiness CLI distinguishes temporary unavailability from incorrect release identity',async()=>{
 const {createServer}=await import('node:http');
 const {execFile}=await import('node:child_process');
 const {promisify}=await import('node:util');
 const {fileURLToPath}=await import('node:url');
 const run=promisify(execFile);
 let mode='starting';
 const server=createServer((_req,res)=>{
  if(mode==='starting'){res.statusCode=503;res.end();return;}
  res.end(JSON.stringify({ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',buildVersion:mode==='wrong'?'9.9.9':'1.2.3',processId:4123}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const probe=()=>run(process.execPath,[fileURLToPath(new URL('../scripts/verify-installed-release-readiness.mjs',import.meta.url)),'1.2.3','4123',String(server.address().port)]);
 try{
  await assert.rejects(probe(),error=>error.code===2);
  mode='wrong';await assert.rejects(probe(),error=>error.code===1);
  mode='ready';await probe();
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('Windows launcher retries only temporary readiness and rechecks managed instance before opening',()=>{
 const launcher=readFileSync(new URL('../scripts/start-local.ps1',import.meta.url),'utf8');
 const block=launcher.slice(launcher.indexOf('$recordDigest=(Get-FileHash -LiteralPath $recordPath'));
 assert.ok(block.includes('$readinessExit -ne 2'));
 assert.ok(block.includes('$listeners[0].OwningProcess -ne $process.Id'));
 assert.ok(block.includes('.Hash -cne $recordDigest'));
 assert.ok(block.includes('$process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc'));
 assert.ok(block.indexOf('Managed POS identity changed')<block.indexOf('Open-ArsDesktopWindow'));
 assert.doesNotMatch(block,/Stop-Process|Remove-Item -LiteralPath \$recordPath/);
});

test('native protected candidate is readiness-only and never starts scheduled business services',()=>{
 const middleware=source.indexOf("if((!nativeHandoffRequested()&&recoveryBusinessAllowed())||(req.method==='GET'&&req.path==='/api/ready'))");
 assert.ok(middleware>=0&&middleware<source.indexOf('app.use(express.json'));
 assert.match(source,/if \(!nativeCoordinator && IS_PRODUCTION && listenHost === '127\.0\.0\.1'\)/);
 assert.match(source,/if\(nativeCoordinator\|\|!recoveryBusinessAllowed\(\)\|\|!backgroundAllowed\(\)\|\|reportWork\)return/);
 assert.match(source,/operationalBackgroundAllowed\(\{recoveryBusinessAllowed,nativeCoordinator,shutdownRequested,databaseWriteHealthy,writerHeartbeatRetrying\}\)/);
 assert.match(source,/runOperationalStages\(backgroundAllowed,/);
 const handoff=source.slice(source.indexOf('if(nativeHandoffRequested()){'),source.indexOf('// Inspect durable local evidence'));
 assert.match(handoff,/process.once\('disconnect',\(\)=>process.exit\(1\)\)/);
 assert.match(handoff,/await assertNativeCoordinatorGate\(client,owner\)/);
 assert.match(handoff,/catch\{process.exit\(1\);\}/);
 assert.match(handoff,/watchdog.unref\(\)/);
 const native=readFileSync(new URL('../scripts/windows-native-startup-gate-probe.mjs',import.meta.url),'utf8');
 assert.match(native,/const existingFailureScenarios=\['ipc-disconnect','database-gate-loss','candidate-readiness-mismatch'\]/);
 assert.match(native,/for\(const failure of \[\.\.\.existingFailureScenarios,'candidate-success'\]\)/);
 assert.match(native,/assert.equal\(response.status,503\)/);
 assert.match(native,/Coordinator reacquires transaction fence/);
});

test('native rollback probe preserves historical rows, recognizes an interrupted pointer, and retains all database protection',()=>{
 const probe=readFileSync(new URL('../scripts/windows-native-startup-gate-probe.mjs',import.meta.url),'utf8');
 const helper=readFileSync(new URL('../scripts/rehearse-windows-handoff-pointer.ps1',import.meta.url),'utf8');
 const smoke=readFileSync(new URL('../scripts/test-windows-native-startup-ci.ps1',import.meta.url),'utf8');
 assert.match(probe,/timeout:60000/);
 assert.match(probe,/PSModulePath:join\(psHome,'Modules'\)/);
 assert.match(probe,/signal:abort.signal/);
 assert.match(probe,/await assertCoordinatorProtection\(stage\)/);
 assert.match(probe,/nativeStage\('candidate-pointer-only','prepared',candidateDigest,'forward-pointer-replaced'\)/);
 assert.match(helper,/forward-pointer-replaced/);
 assert.match(smoke,/\$historicalBeforeUpdate=Get-HistoricalRows/);
 assert.match(smoke,/\$historical -cne \$historicalBeforeUpdate/);
});

test('native successful switch verifies operational candidate before durable completion',()=>{
 const native=readFileSync(new URL('../scripts/windows-native-startup-gate-probe.mjs',import.meta.url),'utf8');
 const helper=readFileSync(new URL('../scripts/rehearse-windows-handoff-pointer.ps1',import.meta.url),'utf8');
 const success=native.slice(native.indexOf('if(success){'));
 assert.match(success,/spawn\(process.execPath,\[candidateFile\]/);
 assert.match(success,/await waitForInstalledRelease\(version,candidate.pid/);
 assert.match(success,/Operational candidate retains writer lease/);
 assert.match(success,/nativeStage\('candidate-completed','completed',candidateDigest\)/);
 assert.match(success,/completed.sequence,3/);
 assert.match(success,/runtime-previous.json/);
 assert.ok(success.indexOf('await waitForInstalledRelease')<success.indexOf("nativeStage('candidate-completed'"));
 assert.match(helper,/candidate-completed/);
});

test('ordinary desktop readiness rejects an explicitly protected recovery listener',async()=>{
 const {createServer}=await import('node:http');
 const {verifyInstalledRelease}=await import('../scripts/verify-installed-release-readiness.mjs');
 const ready={ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',buildVersion:'1.2.3',processId:4123};
 let response={...ready,businessTrafficAllowed:false,operationalReady:false,recoveryReadinessOnly:true};
 const server=createServer((_req,res)=>res.end(JSON.stringify(response)));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const port=server.address().port;
  await verifyInstalledRelease('1.2.3',4123,port);
  await assert.rejects(verifyInstalledRelease('1.2.3',4123,port,{businessOnly:true}),/billing is locked/);
  response={...ready,businessTrafficAllowed:true,operationalReady:true};
  await verifyInstalledRelease('1.2.3',4123,port,{businessOnly:true});
  response={...ready,recoveryColdStartDigest:'a'.repeat(64)};
  await assert.rejects(verifyInstalledRelease('1.2.3',4123,port,{businessOnly:true}),/billing is locked/);
  for(const flags of [{businessTrafficAllowed:true},{operationalReady:true},{businessTrafficAllowed:'true',operationalReady:true}]) {
   response={...ready,...flags};
   await assert.rejects(verifyInstalledRelease('1.2.3',4123,port,{businessOnly:true}),/billing is locked/);
  }
  response=ready;
  await verifyInstalledRelease('1.2.3',4123,port,{businessOnly:true}); // legacy signed rollback
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 assert.match(source,/businessTrafficAllowed:operationalReady/);
});

test('strict protected readiness rejects ordinary or ambiguous operational listeners',async()=>{
 const {createServer}=await import('node:http');
 const {verifyInstalledRelease,waitForInstalledRelease}=await import('../scripts/verify-installed-release-readiness.mjs');
 const ready={ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',buildVersion:'1.2.3',processId:4123};
 let response={...ready,businessTrafficAllowed:false,operationalReady:false};
 const server=createServer((_req,res)=>res.end(JSON.stringify(response)));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const port=server.address().port;
  await verifyInstalledRelease('1.2.3',4123,port,{protectedOnly:true});
  await waitForInstalledRelease('1.2.3',4123,{port,protectedOnly:true,assertActive:async()=>true});
  for(const flags of [{},{businessTrafficAllowed:false},{operationalReady:false},{businessTrafficAllowed:true,operationalReady:true},{businessTrafficAllowed:false,operationalReady:true},{businessTrafficAllowed:'false',operationalReady:false}]){
   response={...ready,...flags};
   await assert.rejects(verifyInstalledRelease('1.2.3',4123,port,{protectedOnly:true}),/explicit billing lock/);
  }
  await assert.rejects(verifyInstalledRelease('1.2.3',4123,port,{protectedOnly:true,businessOnly:true}),/Conflicting/);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
