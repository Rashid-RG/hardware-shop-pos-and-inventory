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

test('delivery history filters existing records without granting send, retry or approval authority',()=>{
 const ui=read('src/components/CustomerEmailPreferencesEditor.tsx');
 for(const label of ['All','Held / deferred','Provider accepted','Needs review','Cancelled'])assert.ok(ui.includes(label));
 assert.ok(ui.includes('aria-pressed={historyFilter===id}'));
 assert.ok(ui.includes('history?.filter(entry=>historyMatches(entry,historyFilter))'));
 assert.ok(ui.includes('Showing {visibleHistory.length} of {history.length} recent events'));
 assert.ok(ui.includes('Uncertain deliveries must be reviewed, not automatically resent.'));
 assert.ok(ui.includes("entry.status==='retry'&&entry.nextAttemptAt"));
 assert.ok(ui.includes('Automatic delivery unavailable'));
});

test('TEST checks invoice approval automatically after verification and keeps code requests explicit',()=>{
 const ui=read('src/components/CustomerEmailPreferencesEditor.tsx');
 assert.ok(ui.includes("await refreshConsentReview('customer-invoice')"));
 assert.ok(ui.includes("onClick={()=>void verifyMailbox('request')}"));
 assert.ok(ui.includes("status.invoiceTest&&status.kinds.includes('invoice')"));
 assert.ok(ui.includes('!status.invoiceTest&&<><button'));
 assert.ok(read('src/components/BusinessEmailPanel.tsx').includes('confirmNewMailboxChecks:true'));
});

test('saved invoice settings keep verification separate from consent changes',()=>{
 const ui=read('src/components/CustomerEmailPreferencesEditor.tsx');
 assert.ok(ui.includes('const dirty=!sameInvoiceSettings&&'));
 assert.ok(ui.includes('sameInvoiceSettings?<p'));
 assert.ok(ui.includes('Invoice preferences are already saved.'));
 assert.ok(ui.includes('If you already confirmed a code'));
 assert.ok(ui.includes('setSaved(false);setVerificationMessage'));
});
