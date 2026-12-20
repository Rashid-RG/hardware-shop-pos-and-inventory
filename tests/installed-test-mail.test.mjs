import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {installedTestMail} from '../scripts/installed-test-mail.mjs';

const hash=x=>createHash('sha256').update(x).digest('hex');
const origin='https://fixture.invalid';
const moduleURL=new URL('../scripts/installed-test-mail.mjs',import.meta.url);
const source=readFileSync(moduleURL,'utf8');
// Substitute the public profile digest in memory only. Never contact a service.
const fixtureScript=source.replace(/const approved='[a-f0-9]{64}'/,"const approved='"+hash(origin)+"'")
 .replace('./windows-desktop-session-checkpoint.mjs',new URL('./windows-desktop-session-checkpoint.mjs',moduleURL).href);
const fixtureMail=(await import('data:text/javascript;base64,'+Buffer.from(fixtureScript).toString('base64'))).installedTestMail;
function fixture(t){
 const home=realpathSync(mkdtempSync(join(tmpdir(),'installed-mail-')));
 t.after(()=>rmSync(home,{recursive:true,force:true}));
 const root=join(home,'runtime'),profile=join(home,'Downloads','ARS-Dell-TEST-Mail.txt');
 const control=join(home,'desktop-control'),binding=join(control,'database-binding.json');
 for(const dir of [root,control,join(home,'Downloads')])mkdirSync(dir);
 writeFileSync(binding,'binding');
 writeFileSync(join(home,'runtime-registration.json'),JSON.stringify({schema:1,kind:'windows-fresh-runtime-registration',runtime:root,activationAllowed:false,databaseBindingDigest:hash('binding')}));
 writeFileSync(profile,origin);
 return {home,root,profile,binding,file:join(root,'managed-test-mail-v1.json')};
}
test('real selector refuses arbitrary origins, without modifying the runtime',t=>{
 const {root,home,file}=fixture(t),env={},mail=installedTestMail(root,home,env);
 assert(!mail.available());assert.throws(()=>mail.prepare());assert.throws(()=>readFileSync(file));assert.deepEqual(env,{});
});
test('prepare once, keep a stable ID across restart and leave delivery off',t=>{
 const {root,home,file}=fixture(t),env={},mail=fixtureMail(root,home,env);
 assert(mail.available());mail.prepare();const first=readFileSync(file,'utf8');
 assert.deepEqual(Object.keys(JSON.parse(first)).sort(),['binding','id','origin','schema']);
 assert.match(mail.id(),/^[0-9a-f-]{36}$/);assert(!mail.available());assert.throws(()=>mail.prepare());
 const other={},again=fixtureMail(root,home,other);again.load();assert.equal(again.id(),mail.id());
 assert.deepEqual(other,env);assert.equal(env.ARS_MANAGED_MAIL_STAGING_ENROLLMENT,'true');
 for(const k of ['DELIVERY','CUSTOMER_VERIFICATION','RENEWAL','RECOVERY'])assert.equal(env['ARS_MANAGED_MAIL_STAGING_'+k],'false');
 assert.equal(first,readFileSync(file,'utf8'));
});
for(const key of ['profile','smtp','existing','binding','origin','torn'])test('no changes on '+key,t=>{
 const f=fixture(t),env={},mail=fixtureMail(f.root,f.home,env);
 if(key==='profile')writeFileSync(f.profile,'http://bad.invalid');
 else if(key==='smtp')writeFileSync(join(f.root,'ars-email-recovery.enc'),'held');
 else if(key==='existing')env.ARS_MANAGED_MAIL_STAGING='false';
 else{
  fixtureMail(f.root,f.home,{}).prepare();
  if(key==='binding')writeFileSync(f.binding,'different');
  if(key==='origin')writeFileSync(f.file,readFileSync(f.file,'utf8').replace('fixture','other'));
  if(key==='torn')writeFileSync(f.file,'{');
  assert.throws(()=>mail.load());
 }
 assert(!mail.available());assert.throws(()=>mail.prepare());assert.equal(env.ARS_MANAGED_MAIL_BOOTSTRAP_ID,undefined);
});
test('setup requires administrator password, fresh database and consent before provisioning',()=>{
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const route=server.slice(server.indexOf("app.post('/api/admin/business-email/prepare-test'"),server.indexOf("app.get('/api/admin/business-email'"));
 for(const token of ["requireRole(['Super Admin'])",'requireBusinessEmailOwner','recoveryLimiter','requireLocalSetup','consent!==true','bcrypt.compare','NOT EXISTS(SELECT 1 FROM ars_business_email_owner)','!canPrepareTestMail(req)'])assert.ok(route.includes(token)&&route.indexOf(token)<route.indexOf('testMailSetup.prepare()'));
 assert.doesNotMatch(route,/INSERT INTO|sendMail|process\.env|req.body.origin/);
});

const panel=readFileSync(new URL('../src/components/BusinessEmailPanel.tsx',import.meta.url),'utf8');
const handler=panel.slice(panel.indexOf('async function operate('),panel.indexOf(' return <section')).replace(/operate\(action:[^)]+\)/,'operate(action)');
for(const variant of ['approved','uncertain','no-consent','held','cancelled','error'])test('one-click enrollment '+variant,async()=>{
 const calls=[],noop=()=>{},active={current:new AbortController()},running={current:false};
 const args={busy:false,consent:variant!=='no-consent',password:'fixture',active,running,invitationInput:{current:{value:'fixture'}},
  status:{managedStaging:true,managedEnrollmentAvailable:true},setBusy:noop,setConsent:noop,setPassword:noop,setMessage:noop,setResume:noop,setChallenge:noop,setCode:noop,
  async request(route,body,managed){
   calls.push(route);
   assert.equal(body.consent,true);assert.equal(managed,true);
   if(route==='/enroll'){
    if(variant==='cancelled')active.current.abort();
    return {state:variant==='held'?'held-for-review':'enrolled-staging'};
   }
   if(variant==='error')throw Error('offline');
   return {state:variant==='uncertain'?'uncertain':'accepted',challengeId:'fixture'};
  }};
 const operate=Function(...Object.keys(args),handler+'; return operate;')(...Object.values(args));
 await Promise.all([operate('enroll'),operate('enroll')]);
 assert.deepEqual(calls,variant==='no-consent'?[]:['held','cancelled'].includes(variant)?['/enroll']:['/enroll','/request']);
});
test('pinned signup works without a Downloads file and survives a restart',t=>{
 const f=fixture(t);rmSync(f.profile);
 const env={},mail=installedTestMail(f.root,f.home,env);
 assert.equal(mail.signupAvailable(),true);
 mail.prepare(true);
 assert.ok(mail.signup());
 assert.equal(env.ARS_MANAGED_MAIL_STAGING_DELIVERY,'false');
 assert.equal(env.ARS_MANAGED_MAIL_STAGING_RECOVERY,'false');
 const again=installedTestMail(f.root,f.home,{});
 again.load();assert.equal(again.id(),mail.id());assert.ok(again.signup());
 assert.throws(()=>again.prepare(true));
});
