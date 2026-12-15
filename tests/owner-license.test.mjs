import test from 'node:test';
import assert from 'node:assert/strict';
import {createPrivateKey,createPublicKey,randomBytes} from 'node:crypto';
import {mkdtemp,readFile,rm,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {initialize,issueTestLicense} from '../owner-tools/issue-pilot-license.mjs';
import {businessActivation} from '../backend/businessActivation.mjs';
test('offline issuer: missing grant, minimal request, encrypted key and verified installation',async t=>{
 const root=await mkdtemp(join(tmpdir(),'rsn-disposable-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const keys=join(root,'owner'),pass=randomBytes(24).toString('hex');
 await assert.rejects(initialize(keys,'short'));
 const fingerprint=await initialize(keys,pass);
 await assert.rejects(initialize(keys,pass),{code:'EEXIST'});
 const privatePem=await readFile(join(keys,'rsn-test-private.pem'),'utf8');
 assert.match(privatePem,/^-----BEGIN ENCRYPTED PRIVATE KEY-----/);
 assert.throws(()=>createPrivateKey({key:privatePem,passphrase:'wrong'}));
 const privateKey=createPrivateKey({key:privatePem,passphrase:pass});
 const publicKey=(await readFile(join(keys,'rsn-test-public.txt'),'utf8')).trim();
 assert.equal(publicKey,createPublicKey(privateKey).export({format:'der',type:'spki'}).toString('base64'));
 const id='rsn_biz_'+randomBytes(16).toString('hex'),runtime=join(root,id);
 await mkdir(runtime);
 const pilot=businessActivation(runtime,id,publicKey);
 const {request,state}=await pilot.setupStatus();
 assert.equal(state,'missing');
 assert.deepEqual(request,{schema:1,channel:'TEST',product:'RS Nextward ERP',businessId:id,issuerFingerprint:fingerprint});
 for(const bad of [{owner:'private'},{channel:'production'},{issuerFingerprint:'0'.repeat(64)},{businessId:'invalid'}])
   assert.throws(()=>issueTestLicense({...request,...bad},privateKey,5));
 for(const days of [0,366,1.5])assert.throws(()=>issueTestLicense(request,privateKey,days));
 const license=issueTestLicense(request,privateKey,7);
 assert.equal(license.grant.expiresAt-license.grant.issuedAt,7*86400000);
 assert.equal((await pilot.activate(license)).state,'verified');
 assert.deepEqual(await pilot.setupStatus(),{state:'verified',expiresAt:license.grant.expiresAt});
});

import {windowsPilotActivation} from '../backend/businessActivation.mjs';
import {writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
test('Windows fresh TEST activation and offline owner review reject swapped requests',async t=>{
 const root=await mkdtemp(join(tmpdir(),'rsn fresh-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const dir=join(root,'keys'),path=join(root,'request.json'),passphrase=randomBytes(32).toString('hex');
 await initialize(dir,passphrase);
 const key=(await readFile(join(dir,'rsn-test-public.txt'),'utf8')).trim();
 const password='a'.repeat(96),url='postgresql://ars:'+password+'@127.0.0.1:5433/hardware_pos_ars';
 const config={ARS_WINDOWS_PILOT:'1',ARS_WINDOWS_DB_PASSWORD:password,DATABASE_URL:url,RSN_WINDOWS_TEST_ID:'rsn_biz_'+'a'.repeat(32),RSN_WINDOWS_TEST_ISSUER:key};
 assert.equal(windowsPilotActivation(root,{},url,'win32'),null);
 for(const overrides of [{RSN_WINDOWS_TEST_ID:undefined},{RSN_WINDOWS_TEST_ISSUER:''},{ARS_WINDOWS_PILOT:'0'},{DATABASE_URL:url+'2'}])
  assert.throws(()=>windowsPilotActivation(root,{...config,...overrides},url,'win32'));
 assert.throws(()=>windowsPilotActivation(root,config,url,'linux'));
 const pilot=windowsPilotActivation(root,config,url,'win32');
 const {request}=await pilot.setupStatus();
 await writeFile(path,JSON.stringify(request));
 function call(options,success=true){
  const result=spawnSync(process.execPath,['owner-tools/license-bridge.mjs'],{input:JSON.stringify({dir,path,...options}),encoding:'utf8',timeout:10000});
  assert.equal(result.status,success?0:1);
  assert.ok(!(result.stdout+result.stderr).includes(passphrase));
  return JSON.parse(result.stdout);
 }
 const confirmed=call({action:'review'});
 assert.equal(confirmed.businessId,config.RSN_WINDOWS_TEST_ID);
 const issue={action:'issue',passphrase,days:30,confirmed};
 call({...issue,days:0},false);
 call({...issue,passphrase:'wrong'},false);
 await writeFile(path,JSON.stringify({...request,businessId:'rsn_biz_'+'b'.repeat(32)}));
 call(issue,false);
 await writeFile(path,JSON.stringify(request));
 const {output}=call(issue);
 const check={action:'check',file:output};
 const verified=call(check);
 const inventory=call({action:'register',folder:root});
 assert.equal(inventory.rows[0].serial,verified.serial);
 const delivery=call({action:'copy',folder:root,serial:verified.serial,destination:root});
 assert.equal(await readFile(output,'utf8'),await readFile(delivery.output,'utf8'));
 assert.equal(verified.businessId,confirmed.businessId);
 assert.equal(Date.parse(verified.expiresUtc),verified.expiresAt);
 const changed=JSON.parse(await readFile(output,'utf8'));
 changed.grant.expiresAt+=86400000;
 const tampered=join(root,'changed.json');
 await writeFile(tampered,JSON.stringify(changed));
 call({...check,file:tampered},false);
 await writeFile(path,JSON.stringify({...request,businessId:'rsn_biz_'+'c'.repeat(32)}));
 call(check,false);
 await writeFile(path,JSON.stringify(request));
 assert.equal((await pilot.activate(JSON.parse(await readFile(output,'utf8')))).state,'verified');
 assert.equal((await windowsPilotActivation(root,config,url,'win32').status()).state,'verified');
});

import {register,prepareCopy} from '../owner-tools/issue-pilot-license.mjs';
test('owner register authenticates history and exports only a current matching grant',async t=>{
 const root=await mkdtemp(join(tmpdir(),'rsn archive-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const dir=join(root,'issuer'),pass=randomBytes(24).toString('hex');
 const issuerFingerprint=await initialize(dir,pass);
 const key=createPrivateKey({key:await readFile(join(dir,'rsn-test-private.pem')),passphrase:pass});
 const request={schema:1,channel:'TEST',product:'RS Nextward ERP',issuerFingerprint,businessId:'rsn_biz_'+'1'.repeat(32)};
 const path=join(root,'request.json');
 const record=issueTestLicense(request,key,60);
 const {serial,issuedAt,expiresAt}=record.grant;
 const name='RSN-TEST-'+serial+'.json';
 await writeFile(join(root,name),JSON.stringify(record));
 await writeFile(join(root,'RSN-TEST-bad.json'),'{}');
 for(const [time,state] of [[issuedAt-1,'Future'],[issuedAt,'Current'],[expiresAt-30*86400000,'Due soon'],[expiresAt,'Expired']]){
  const result=await register(dir,root,time);
  assert.equal(result.rejected,1);
  assert.deepEqual(result.rows.map(x=>x.state),[state]);
 }
 await writeFile(path,JSON.stringify({...request,businessId:'rsn_biz_'+'2'.repeat(32)}));
 await assert.rejects(prepareCopy(dir,path,root,serial,root));
 await writeFile(path,JSON.stringify(request));
 await assert.rejects(prepareCopy(dir,path,root,serial,dir));
 const {output}=await prepareCopy(dir,path,root,serial,root);
 assert.deepEqual(JSON.parse(await readFile(output)),record);
 await assert.rejects(prepareCopy(dir,path,root,serial,root),{code:'EEXIST'});
 record.grant.expiresAt++;
 await writeFile(join(root,name),JSON.stringify(record));
 assert.equal((await register(dir,root)).rows.length,0);
});

import {exportReminders} from '../owner-tools/issue-pilot-license.mjs';
test('one reminder per business; future grants do not hide expiry and older copies cannot ship',async t=>{
 const root=await mkdtemp(join(tmpdir(),'rsn-follow-up-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const dir=join(root,'issuer'),pass=randomBytes(24).toString('hex');
 const issuerFingerprint=await initialize(dir,pass);
 const key=createPrivateKey({key:await readFile(join(dir,'rsn-test-private.pem')),passphrase:pass});
 const request={schema:1,channel:'TEST',product:'RS Nextward ERP',issuerFingerprint,businessId:'rsn_biz_'+'1'.repeat(32)};
 const path=join(root,'request.json');
 await writeFile(path,JSON.stringify(request));
 async function add(req,days){
  const record=issueTestLicense(req,key,days);
  await writeFile(join(root,'RSN-TEST-'+record.grant.serial+'.json'),JSON.stringify(record));
  return record.grant;
 }
 const old=await add(request,4);
 await new Promise(resolve=>setTimeout(resolve,10));
 const longer=await add(request,90);
 const pending=await add({...request,businessId:'rsn_biz_'+'2'.repeat(32)},14);
 const before=await register(dir,root,old.issuedAt);
 assert.equal(before.followUp,1);
 assert.equal(before.rows.find(x=>x.followUp).serial,old.serial);
 const now=await register(dir,root);
 assert.equal(now.businesses,2);
 assert.equal(now.rows.length,3);
 assert.equal(now.followUp,1);
 assert.equal(now.rows.find(x=>x.followUp).serial,pending.serial);
 assert.equal(now.rows.find(x=>x.serial===longer.serial).primary,true);
 await assert.rejects(prepareCopy(dir,path,root,old.serial,root),/latest coverage/);
 const after=await register(dir,root,longer.expiresAt);
 assert.equal(after.followUp,2);
 const report=await exportReminders(dir,root);
 assert.equal(report.count,1);
 const csv=await readFile(report.output,'utf8');
 assert.equal(csv,'Business ID,Status,Expiry UTC,TEST serial\r\n'+pending.businessId+',Due soon,'+new Date(pending.expiresAt).toISOString()+','+pending.serial+'\r\n');
 await writeFile(join(root,'RSN-TEST-corrupt.json'),'{}');
 await assert.rejects(exportReminders(dir,root),/skipped files/);
});
