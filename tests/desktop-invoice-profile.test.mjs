import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {desktopInvoiceProfile} from '../backend/services/desktopInvoiceProfile.mjs';
const build={arsWindowsInvoiceProtocol:'production-invoices-v1',arsProductionWorkersSubdomain:'fixture'};
const setup=randomUUID(),revision=randomUUID();
const env={ARS_PRODUCTION_INVOICES_ENABLED:'true',ARS_LISTEN_HOST:'127.0.0.1',
 ARS_INVOICE_SETUP_ID:setup,ARS_INVOICE_OWNER_REVISION:revision,ARS_INVOICE_ACTIVATED_AT:String(Date.now()-1000)};
test('the shipped TEST build cannot be switched to production by configuration',async()=>{
 const shipped=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
 assert.equal(desktopInvoiceProfile(shipped,env),null);
 assert.equal(desktopInvoiceProfile({...build,arsWindowsTestMailProtocol:'staging-owner-v1'},env),null);
 assert.equal(desktopInvoiceProfile({...build,arsProductionWorkersSubdomain:'fixture.other'},env),null);
 for(const patch of [{ARS_INVOICE_SETUP_ID:revision},{ARS_LISTEN_HOST:'0.0.0.0'},
  {ARS_INVOICE_ACTIVATED_AT:String(Date.now()+60000)},{ARS_INVOICE_ACTIVATED_AT:''},
  {ARS_MANAGED_MAIL_STAGING:'true'},{ARS_CUSTOMER_EMAIL_HELD_STAGING:'true'},
  {ARS_MANAGED_MAIL_ORIGIN:'https://test.example'},{ARS_PRODUCTION_INVOICES_ENABLED:'false'}])
  assert.equal(desktopInvoiceProfile(build,{...env,...patch}),null);
});
test('delivery requires the same owner, installation and retained consent store throughout',()=>{
 const config={...env},p=desktopInvoiceProfile(build,config);
 assert.equal(p.origin,'https://ars-customer-invoices-production.fixture.workers.dev');
 const binding={ownerId:'self_'+setup,installationId:setup,credentialId:setup,ownerRevision:revision};
 const guard={installationRevision:setup};
 assert.equal(p.matches(binding,guard),true);
 for(const k of Object.keys(binding))assert.equal(p.matches({...binding,[k]:randomUUID()},guard),false);
 assert.equal(p.matches(binding,{installationRevision:revision}),false);
 config.ARS_MANAGED_MAIL_STAGING='true';
 assert.equal(p.matches(binding,guard),false);
 delete config.ARS_MANAGED_MAIL_STAGING;
 config.ARS_INVOICE_SETUP_ID=randomUUID();
 assert.equal(p.allowed(),false);
});
