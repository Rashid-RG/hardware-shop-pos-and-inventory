import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
test('account integration is opt-in, local verified owner only, with fresh password for mutations',async()=>{
 const server=await read('server.ts'),section=server.slice(server.indexOf('const accountBrokerOrigin='),server.indexOf("app.get('/api/backup/cloud-reconnect'"));
 assert.match(section,/ARS_ACCOUNT_BROKER_ENABLED==='true'/);
 assert.match(section,/requireRole\(\['Super Admin'\]\),requireBusinessEmailOwner/);
 assert.match(section,/await verifiedCloudOwner\(req\)/);
 assert.match(section,/bcrypt.compare\(password,account.passwordHash\)/);
 assert.match(section,/p.authRevision!==authRevision/);
 assert.match(section,/current.revision===owner.revision/);
 assert.match(section,/createAccountBrokerClient\(\{origin:accountBrokerOrigin,store\}\)/);
 assert.doesNotMatch(section,/req.body.*deviceVerifier|res.json\(\{.*deviceVerifier/);
 assert.match(section,/backupChangeObservationAllowed\(\)/);
});
test('recovery panel does not expose protected secrets or change normal login',async()=>{
 const ui=await read('src/components/CloudAccountPanel.tsx'),view=await read('src/components/BackupRecoveryView.tsx');
 assert.match(view,/<CloudAccountPanel authToken=\{authToken\}/);
 assert.match(ui,/autoComplete="current-password"/);
 assert.match(ui,/rel="noopener noreferrer"/);
 assert.match(ui,/setPassword\(''\);setEnrollment\(''\);setApproval\(''\)/);
 assert.doesNotMatch(ui,/deviceVerifier|localStorage|sessionStorage|recoveryCode/);
});
