import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('checkout cheque remains a credit invoice and uses the existing registration transaction',()=>{
 const db=read('backend/db.ts'),server=read('server.ts'),financial=read('backend/financialAccounts.ts'),ui=read('src/components/POSView.tsx');
 assert.match(db,/registerCustomerChequeInTransaction\(client,\{\.\.\.details/);
 assert.match(db,/tx.paymentMethod!=='Credit Account'\|\|tx.paymentStatus!=='CREDIT SALE'/);
 assert.match(db,/amount:tx.total,receivedDate:receiptDay/);
 assert.match(db,/Resolve pending customer cheques before refunding/);
 assert.match(financial,/const result=await registerCustomerChequeInTransaction\(client,input\)/);
 assert.match(server,/normalizeCheckoutCheque\(req.body.checkoutCheque/);
 assert.match(ui,/checkoutCheque:directCheque\?chequeDetails:undefined/);
 assert.match(ui,/The invoice remains fully outstanding until the cheque clears/);
 assert.match(ui,/chequeSelected,chequeDetails/);
});
