import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {reviewPackage,exportReview} from '../scripts/prepare-desktop-service-review.mjs';
import {desktopRecoveryProfile} from '../scripts/desktop-recovery-profile.mjs';
import {desktopInvoiceProfile} from '../backend/services/desktopInvoiceProfile.mjs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const pkg=JSON.parse(read('package.json'));
const server=read('server.ts');
const staging=Function('buildPackage','process',server.slice(server.indexOf('const testServiceBuild='),server.indexOf('const managedMailActivationAllowed='))+';return managedMailStagingSelected()');
test('review build rejects even valid production opt-ins and inherited TEST mail settings',()=>{
 const build=reviewPackage(pkg,'fixture');
 const env={ARS_LISTEN_HOST:'127.0.0.1',ARS_PRODUCTION_INVOICES_ENABLED:'true',ARS_ACCOUNT_BROKER_ENABLED:'true',
  ARS_INVOICE_SETUP_ID:randomUUID(),ARS_INVOICE_OWNER_REVISION:randomUUID(),ARS_INVOICE_ACTIVATED_AT:String(Date.now()-100)};
 assert.equal(build.arsWindowsAutomaticUpdateProtocol,undefined);
 assert.equal(build.arsWindowsTestMailProtocol,undefined);
 assert.equal(desktopRecoveryProfile(build,env),null);
 assert.equal(desktopInvoiceProfile(build,env),null);
 const {arsWindowsServiceReview,...enabledFixture}=build;
 assert.equal(arsWindowsServiceReview,'disabled-v1');
 assert.equal(desktopRecoveryProfile(enabledFixture,env).origin,'https://ars-account-recovery-production.fixture.workers.dev');
 assert.equal(desktopInvoiceProfile(enabledFixture,env).origin,'https://ars-customer-invoices-production.fixture.workers.dev');
 const inherited={env:{...env,ARS_MANAGED_MAIL_STAGING:'true'}};
 assert.equal(staging(pkg,inherited),true);
 for(const mixed of [build,enabledFixture,{...build,...pkg},{...enabledFixture,...pkg}])assert.equal(staging(mixed,inherited),false);
 assert.throws(()=>reviewPackage(build,'fixture'));
 assert.throws(()=>reviewPackage(pkg,'test.example'));
});

test('offline export uses TEST commit only, leaves checkout intact and refuses reuse',t=>{
 const tmp=mkdtempSync(join(tmpdir(),'ars-export-'));
 t.after(()=>rmSync(tmp,{recursive:true,force:true}));
 const root=join(tmp,'source'),dest=join(tmp,'review');
 mkdirSync(join(root,'scripts'),{recursive:true});
 const git=(...args)=>execFileSync('git',args,{cwd:root,stdio:'pipe',env:{...process.env,GIT_INDEX_FILE:join(tmp,'test-index')}});
 git('init','-b','codex/windows-erp-resume-test');
 for(const name of ['package.json','scripts/prepare-desktop-service-review.mjs'])writeFileSync(join(root,name),read(name));
 writeFileSync(join(root,'package-lock.json'),JSON.stringify({version:pkg.version,packages:{'':{version:pkg.version}}}));
 git('add','.');
 git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-m','fixture');
 writeFileSync(join(root,'.env'),'TEST_ONLY=true');
 writeFileSync(join(root,'scratch.txt'),'uncommitted');
 git('add','scratch.txt');
 assert.equal(exportReview(root,dest,'fixture').services,'disabled');
 assert.deepEqual(JSON.parse(readFileSync(join(dest,'package.json'),'utf8')),reviewPackage(pkg,'fixture'));
 for(const name of ['.env','scratch.txt','.git'])assert.equal(existsSync(join(dest,name)),false);
 assert.equal(readFileSync(join(root,'package.json'),'utf8'),read('package.json'));
 assert.throws(()=>exportReview(root,dest,'fixture'),{code:'EEXIST'});
 assert.throws(()=>exportReview(root,join(root,'nested'),'fixture'),/outside/);
 git('branch','-m','other');
 assert.throws(()=>exportReview(root,join(tmp,'other'),'fixture'),/TEST branch/);
});
