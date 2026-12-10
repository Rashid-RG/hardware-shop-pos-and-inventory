import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('customer email editor uses scoped API, role limits, consent and explicit unavailable delivery state',()=>{
 const ui=read('src/components/CustomerEmailPreferencesEditor.tsx'),view=read('src/components/CustomerEmployeeView.tsx'),server=read('server.ts');
 for(const kind of ['registration','invoice','quotation','payment-receipt','cheque-status','upcoming-reminder','due-reminder','overdue-reminder','settled-account','monthly-statement','sales-return'])assert.ok(ui.includes("['"+kind+"'"));
 assert.ok(ui.includes("'X-Shop-Id':shopId"));
 assert.ok(ui.includes('expectedRevision:status.revision'));
 assert.ok(ui.includes('Automatic delivery unavailable'));
 assert.ok(ui.includes('Mailbox ownership not independently verified'));
 assert.ok(ui.includes('useWorkspaceBlocker(()=>dirty||lock.current||busy)'));
 assert.ok(ui.includes('UnsavedEditorDialog'));
 assert.ok(view.includes("canEdit={currentRole==='Super Admin'}"));
 assert.ok(view.includes("selectedCustomer.id!=='cust-walkin'"));
 assert.ok(server.includes("app.put('/api/customers/:id/email-preferences',requireRole(['Super Admin'])"));
});

test('hosted consent review is explicitly read-only, owner-scoped and not an approval command',()=>{
 const ui=read('src/components/CustomerEmailPreferencesEditor.tsx'),server=read('server.ts');
 assert.ok(ui.includes('/email-verification/status'));assert.ok(ui.includes('Copy private review handoff'));assert.ok(ui.includes('reviewRequest.reviewed===false'));assert.ok(ui.includes('Automatic delivery unavailable'));assert.ok(server.includes("requireRole(['Super Admin']),requireBusinessEmailOwner"));assert.ok(server.includes('inspectCustomerConsentReview({db:pool,shopId:scope.shopId'));
});

test('customer consent editor retains keyed identity boundary without passing key as business props',()=>{
 const view=read('src/components/CustomerEmployeeView.tsx');
 assert.ok(view.includes('<React.Fragment key={JSON.stringify([collectionAuthToken,collectionShopId,selectedCustomer.id,currentRole])}><CustomerEmailPreferencesEditor customerId='));
 assert.ok(view.includes('onClose={()=>setEmailPreferencesId(null)}/></React.Fragment>'));
});
