import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// This integration test can only run against the dedicated ephemeral CI database.
const connection = new URL(process.env.DATABASE_URL || 'postgresql://invalid/invalid');
if (!['127.0.0.1', 'localhost'].includes(connection.hostname) || connection.pathname !== '/hardware_pos_ci') {
  throw new Error('Refusing integration test outside local hardware_pos_ci database');
}

const { pool, initDbTables, checkoutTransaction, refundTransaction, previewMixedInvoiceRefund, archiveProduct, addCustomerCreditPayment } = await import('../backend/db.ts');

test('real PostgreSQL checkout commits exact variant, credit and invoice atomically', async () => {
  const suffix = randomUUID();
  const shopId = 'ci-shop';
  const productId = 'ci-product-' + suffix;
  const customerId = 'ci-customer-' + suffix;
  const variantId = 'ci-variant-' + suffix;
  try {
    await initDbTables();
    const {initFinancialAccounts}=await import('../backend/financialAccounts.ts');
    await initFinancialAccounts(pool);
    const variants = [{
      id: variantId, name: '50 mm', unit: 'Piece',
      sku: 'CI-50-' + suffix, barcode: 'ci-' + suffix,
      costPrice: 60, sellingPrice: 100, quantity: 10, reorderLevel: 2,
    }];
    await pool.query(
      `INSERT INTO products
       (id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,reorder_level,warranty,description,variants_json)
       VALUES ($1,$2,'CI pipe',$3,'CI','Pipes',60,100,10,2,'None','Integration fixture',$4::jsonb)`,
      [productId, shopId, 'CI-' + suffix, JSON.stringify(variants)]
    );
    await pool.query(
      `INSERT INTO customers (id,shop_id,name,loyalty_balance,purchase_count,credit_limit,credit_balance)
       VALUES ($1,$2,'CI Trade Customer',0,0,250,0)`,
      [customerId, shopId]
    );
    const tx = (quantity, id) => ({
      id, shopId, invoiceNumber: 'CI-INV-' + id, date: new Date().toISOString(),
      customerId, customerName: 'CI Trade Customer', cashierName: 'CI Cashier',
      items: [{
        productId, productName: 'CI pipe (50 mm)', variantId, variantName: '50 mm',
        variantUnit: 'Piece', variantSku: variants[0].sku, variantBarcode: variants[0].barcode,
        quantity, sellingPrice: 100, costPrice: 60, discount: 0,
      }],
      subtotal: quantity * 100, tax: 0, discountAmount: 0, total: quantity * 100,
      paymentMethod: 'Credit Account', paymentStatus: 'CREDIT SALE',
    });

    // Rejected credit must leave invoice, stock and debt unchanged, even for legacy accounts.
    const noCredit='ci-zero-'+randomUUID();
    await pool.query('UPDATE customers SET credit_limit=0 WHERE id=$1',[customerId]);
    await assert.rejects(checkoutTransaction(tx(1,noCredit),'Cashier','CI Shop'),/Credit sale blocked/);
    assert.equal((await pool.query('SELECT 1 FROM sales_transactions WHERE id=$1',[noCredit])).rowCount,0);
    assert.equal(Number((await pool.query('SELECT quantity FROM products WHERE id=$1',[productId])).rows[0].quantity),10);
    assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[customerId])).rows[0].credit_balance),0);
    await pool.query('UPDATE customers SET credit_limit=250 WHERE id=$1',[customerId]);
    const first = 'ci-tx-' + randomUUID();
    const terms={dueDate:'2099-12-31',evidence:'CI agreed payment terms',recordedBy:'CI Manager'};
    const creditRequest={actor:'CI Manager',fingerprint:'ci-credit-terms'};
    const invalidId='ci-invalid-terms-'+randomUUID();
    await assert.rejects(checkoutTransaction(tx(2,invalidId),'Cashier','CI Shop',undefined,undefined,creditRequest,terms),/Invalid agreed credit payment terms/);
    await assert.rejects(checkoutTransaction(tx(2,invalidId),'Store Manager','CI Shop',undefined,undefined,creditRequest,{...terms,dueDate:'2000-01-01'}),/Due date cannot precede/);
    assert.equal(Number((await pool.query('SELECT quantity FROM products WHERE id=$1',[productId])).rows[0].quantity),10);
    assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[customerId])).rows[0].credit_balance),0);
    assert.equal((await pool.query('SELECT id FROM sales_transactions WHERE id=$1',[invalidId])).rowCount,0);
    const {initInvoiceDraftStore,saveInvoiceDraft,readInvoiceDraft,discardInvoiceDraft}=await import('../backend/invoiceDraftStore.mjs');
    await initInvoiceDraftStore(pool);
    const scope={ownerId:'ci-draft-'+suffix,ownerCreatedAt:new Date().toISOString(),shopId};
    const editable={schema:1,lines:[{productId,variantId,quantity:2,discount:0}],customerId,discountMode:'amount',discountInput:'0',paymentMethod:'Credit Account'};
    const savedDraft=await saveInvoiceDraft(pool,scope,editable,null);
    assert.equal(savedDraft.state,'saved');
    const retire=revision=>async client=>{
      const result=await discardInvoiceDraft(client,scope,revision);
      if(result.state!=='discarded')throw Error('Saved invoice draft changed or access denied.');
    };
    const staleId='ci-stale-draft-'+randomUUID();
    const counterBefore=await pool.query('SELECT id,last_number FROM ars_invoice_counter ORDER BY id');
    await assert.rejects(checkoutTransaction(tx(2,staleId),'Store Manager','CI Shop',undefined,undefined,creditRequest,terms,undefined,undefined,undefined,retire(randomUUID())),/Saved invoice draft changed/);
    assert.equal((await pool.query('SELECT id FROM sales_transactions WHERE id=$1',[staleId])).rowCount,0);
    assert.equal(Number((await pool.query('SELECT quantity FROM products WHERE id=$1',[productId])).rows[0].quantity),10);
    assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[customerId])).rows[0].credit_balance),0);
    assert.deepEqual((await pool.query('SELECT id,last_number FROM ars_invoice_counter ORDER BY id')).rows,counterBefore.rows);
    assert.equal((await readInvoiceDraft(pool,scope)).revision,savedDraft.revision);
    const post=()=>checkoutTransaction(tx(2,first),'Store Manager','CI Shop',undefined,undefined,creditRequest,terms,undefined,undefined,undefined,retire(savedDraft.revision));
    const creditResults=await Promise.all([post(),post()]);
    assert.equal(await readInvoiceDraft(pool,scope),null,'Committed sale must retire exactly its saved draft');
    const nextDraft=await saveInvoiceDraft(pool,scope,editable,null);
    assert.equal((await post()).replayed,true);
    assert.equal((await readInvoiceDraft(pool,scope)).revision,nextDraft.revision,'Replay cannot retire a newer draft');
    assert.equal((await discardInvoiceDraft(pool,scope,nextDraft.revision)).state,'discarded');
    assert.deepEqual(creditResults.map(r=>r.replayed).sort(),[false,true]);
    const storedTerms=await pool.query('SELECT due_date::text AS day,evidence,recorded_by FROM ars_invoice_due_dates WHERE shop_id=$1 AND invoice_id=$2',[shopId,first]);
    assert.deepEqual(storedTerms.rows,[{day:terms.dueDate,evidence:terms.evidence,recorded_by:terms.recordedBy}]);
    await assert.rejects(checkoutTransaction(tx(2,first),'Store Manager','CI Shop',undefined,undefined,{...creditRequest,fingerprint:'changed'},terms),/identifier already used/);
    const stock = await pool.query('SELECT quantity, variants_json FROM products WHERE id = $1', [productId]);
    assert.equal(Number(stock.rows[0].quantity), 8);
    assert.equal(stock.rows[0].variants_json[0].quantity, 8);

    const invoice = await pool.query(
      'SELECT variant_id, variant_sku, quantity FROM sales_transaction_items WHERE transaction_id = $1', [first]
    );
    assert.equal(invoice.rows[0].variant_id, variantId);
    assert.equal(invoice.rows[0].variant_sku, variants[0].sku);
    assert.equal(Number(invoice.rows[0].quantity), 2);

    const customer = await pool.query('SELECT credit_balance,purchase_count FROM customers WHERE id = $1', [customerId]);
    assert.equal(Number(customer.rows[0].credit_balance), 200);
    assert.equal(Number(customer.rows[0].purchase_count), 1);

    const rejected = 'ci-tx-' + randomUUID();
    await assert.rejects(
      () => checkoutTransaction(tx(1, rejected), 'Cashier', 'CI Shop'),
      /Credit limit exceeded/
    );
    const count = await pool.query('SELECT COUNT(*)::int AS count FROM sales_transactions WHERE id = $1', [rejected]);
    assert.equal(count.rows[0].count, 0);
    const after = await pool.query('SELECT quantity FROM products WHERE id = $1', [productId]);
    assert.equal(Number(after.rows[0].quantity), 8, 'Failed credit sale must not decrease stock');

    // Wrong-shop refund must fail without touching stock or credit.
    await assert.rejects(
      () => refundTransaction(first, 'ci-other-shop', 'Wrong shop', 'CI Manager', 'Store Manager'),
      /Transaction not found/
    );

    // An account-level payment can make the remaining credit less than the
    // invoice. Never erase the paid portion by silently reducing credit to zero.
    await pool.query('UPDATE customers SET credit_balance = 150 WHERE id = $1', [customerId]);
    await assert.rejects(
      () => refundTransaction(first, shopId, 'Credit already paid', 'CI Manager', 'Store Manager'),
      /Credit balance is below this invoice total/
    );
    const afterFailedRefund = await pool.query('SELECT quantity FROM products WHERE id = $1', [productId]);
    assert.equal(Number(afterFailedRefund.rows[0].quantity), 8, 'Failed refund must roll back stock');

    // Once payments are reconciled, refund restores the precise variant.
    await pool.query('UPDATE customers SET credit_balance = 200 WHERE id = $1', [customerId]);
    await refundTransaction(first, shopId, 'Customer returned goods', 'CI Manager', 'Store Manager');
    const stockRestored = await pool.query('SELECT quantity, variants_json FROM products WHERE id = $1', [productId]);
    assert.equal(Number(stockRestored.rows[0].quantity), 10);
    assert.equal(stockRestored.rows[0].variants_json[0].quantity, 10);
    const refundedCustomer = await pool.query(
      'SELECT credit_balance,purchase_count,loyalty_balance FROM customers WHERE id = $1', [customerId]
    );
    assert.equal(Number(refundedCustomer.rows[0].credit_balance), 0);
    assert.equal(Number(refundedCustomer.rows[0].purchase_count), 0);
    assert.equal(Number(refundedCustomer.rows[0].loyalty_balance), 0);
    const invoiceStatus = await pool.query('SELECT status FROM sales_transactions WHERE id = $1', [first]);
    assert.equal(invoiceStatus.rows[0].status, 'Refunded');
    await assert.rejects(
      () => refundTransaction(first, shopId, 'Duplicate attempt', 'CI Manager', 'Store Manager'),
      /already been refunded/
    );
    const returnLogs = await pool.query(
      "SELECT COUNT(*)::int AS count FROM stock_logs WHERE reference_id = $1 AND type = 'Return'", [first]
    );
    assert.equal(returnLogs.rows[0].count, 1);

    const {createFinancialAccount,listFinancialAccounts,recordFinancialTransfer}=await import('../backend/financialAccounts.ts');
    await initFinancialAccounts(pool);
    const cash=randomUUID(),bank=randomUUID(),foreign=randomUUID(),day='2026-11-24';
    for(const [id,name,kind,scope] of [[cash,'Checkout cash '+suffix,'Office Cash',shopId],[bank,'Checkout bank '+suffix,'Bank',shopId],[foreign,'Other bank '+suffix,'Bank','other-shop']])await createFinancialAccount(pool,{id,shopId:scope,name,kind,recordedBy:'CI Manager'});
    const balance=async id=>(await listFinancialAccounts(pool,shopId)).find(a=>a.id===id).balance;
    const quantity=async()=>Number((await pool.query('SELECT quantity FROM products WHERE id=$1',[productId])).rows[0].quantity);
    const paid={...tx(2,'ci-paid-'+randomUUID()),paymentMethod:'Cash',paymentStatus:'PAID',cashReceived:250,changeDue:50};
    const request={actor:'CI Manager',fingerprint:'ci-exact-request'};
    const destination={destinationAccountId:cash,recordedBy:'CI Manager',effectiveDate:day};
    await assert.rejects(checkoutTransaction(paid,'Store Manager','CI Shop',undefined,{...destination,destinationAccountId:foreign},request),/matching the payment method/);
    assert.equal(await quantity(),10);
    assert.equal(await balance(cash),0);
    const results=await Promise.all([checkoutTransaction(structuredClone(paid),'Store Manager','CI Shop',undefined,destination,request),checkoutTransaction(structuredClone(paid),'Store Manager','CI Shop',undefined,destination,request)]);
    assert.deepEqual(results.map(r=>r.replayed).sort(),[false,true]);
    assert.equal(await quantity(),8);assert.equal(await balance(cash),200);
    assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[customerId])).rows[0].credit_balance),0);
    await assert.rejects(checkoutTransaction(paid,'Store Manager','CI Shop',undefined,destination,{...request,fingerprint:'changed'}),/identifier already used/);
    const transfer={requestId:randomUUID(),shopId,fromAccountId:cash,toAccountId:bank,amount:50,effectiveDate:day,recordedBy:'CI Manager'};
    await recordFinancialTransfer(pool,transfer);
    await assert.rejects(refundTransaction(paid.id,shopId,'Insufficient funds','CI Manager','Store Manager'),/Insufficient recorded funds/);
    assert.equal(await quantity(),8);assert.equal(await balance(cash),150);
    assert.equal((await pool.query('SELECT status FROM sales_transactions WHERE id=$1',[paid.id])).rows[0].status,'Completed');
    await recordFinancialTransfer(pool,{...transfer,requestId:randomUUID(),fromAccountId:bank,toAccountId:cash});
    await refundTransaction(paid.id,shopId,'Return paid goods','CI Manager','Store Manager');
    assert.equal(await quantity(),10);assert.equal(await balance(cash),0);
    await assert.rejects(refundTransaction(paid.id,shopId,'Duplicate refund','CI Manager','Store Manager'),/already been refunded/);
    const movements=await pool.query('SELECT movement_kind,amount FROM ars_financial_movements WHERE shop_id=$1 AND source_id=$2 ORDER BY movement_kind',[shopId,paid.id]);
    assert.deepEqual(movements.rows.map(r=>[r.movement_kind,Number(r.amount)]),[['Invoice Payment',200],['Invoice Refund',-200]]);
    const bankPaid={...tx(1,'ci-bank-'+randomUUID()),paymentMethod:'Bank Transfer',paymentStatus:'PAID'};
    await checkoutTransaction(bankPaid,'Store Manager','CI Shop',undefined,{...destination,destinationAccountId:bank},{...request,fingerprint:'bank-payment'});
    assert.equal(await balance(bank),100);assert.equal(await quantity(),9);
    await refundTransaction(bankPaid.id,shopId,'Bank refund','CI Manager','Store Manager');
    assert.equal(await balance(bank),0);assert.equal(await quantity(),10);

    // Historical profit must remain independent of current catalogue costs.
    const {financialProfitReport,financialCashFlow,correctHistoricalInvoiceCost}=await import('../backend/financialAccounts.ts');
    const businessDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const profitSale={...tx(2,'ci-profit-'+randomUUID()),paymentMethod:'Cash',paymentStatus:'PAID',subtotal:200,discountAmount:20,tax:18,total:198,cashReceived:198,changeDue:0};
    await checkoutTransaction(profitSale,'Store Manager','CI Shop');
    const beforeProfit=await financialProfitReport(pool,shopId,businessDay,businessDay);
    assert.equal(beforeProfit.complete,true);
    await pool.query('UPDATE products SET cost_price=999 WHERE id=$1',[productId]);
    const afterCostChange=await financialProfitReport(pool,shopId,businessDay,businessDay);
    assert.deepEqual(afterCostChange,beforeProfit);
    await pool.query('UPDATE sales_transaction_items SET cost_price=0 WHERE transaction_id=$1',[profitSale.id]);
    const incomplete=await financialProfitReport(pool,shopId,businessDay,businessDay);
    assert.equal(incomplete.complete,false);assert.equal(incomplete.grossProfit,null);assert.equal(incomplete.operatingEstimate,null);
    const line=(await pool.query('SELECT id::text AS id,cost_price FROM sales_transaction_items WHERE transaction_id=$1',[profitSale.id])).rows[0];
    const correction={id:randomUUID(),shopId,transactionId:profitSale.id,itemId:line.id,expectedCost:0,correctedCost:65,evidence:'CI supplier invoice',reason:'Verified historical unit cost',recordedBy:'CI Admin'};
    await assert.rejects(correctHistoricalInvoiceCost(pool,{...correction,shopId:'other-shop'}),/not found in this shop/);
    await assert.rejects(correctHistoricalInvoiceCost(pool,{...correction,evidence:''}),/Invalid historical cost correction/);
    await assert.rejects(correctHistoricalInvoiceCost(pool,{...correction,correctedCost:0}),/Invalid historical cost correction/);
    const duplicates=await Promise.all([correctHistoricalInvoiceCost(pool,correction),correctHistoricalInvoiceCost(pool,correction)]);
    assert.deepEqual(duplicates.map(r=>r.replayed).sort(),[false,true]);
    await assert.rejects(correctHistoricalInvoiceCost(pool,{...correction,correctedCost:70}),/identifier already used/);
    const corrected=await financialProfitReport(pool,shopId,businessDay,businessDay);
    assert.equal(corrected.complete,true);assert.equal(corrected.knownCost,beforeProfit.knownCost+10);
    const competing=await Promise.allSettled([60,62].map(correctedCost=>correctHistoricalInvoiceCost(pool,{...correction,id:randomUUID(),expectedCost:65,correctedCost})));
    assert.equal(competing.filter(r=>r.status==='fulfilled').length,1);
    const revisions=(await pool.query('SELECT original_cost,previous_cost,corrected_cost FROM ars_invoice_cost_corrections WHERE shop_id=$1 AND transaction_id=$2 AND item_id=$3 ORDER BY revision',[shopId,profitSale.id,line.id])).rows;
    assert.equal(revisions.length,2);assert.equal(Number(revisions[0].original_cost),0);assert.equal(Number(revisions[0].previous_cost),0);assert.equal(Number(revisions[1].previous_cost),65);
    const current=Number(revisions[1].corrected_cost);
    if(current!==60)await correctHistoricalInvoiceCost(pool,{...correction,id:randomUUID(),expectedCost:current,correctedCost:60});
    assert.equal(Number((await pool.query('SELECT cost_price FROM sales_transaction_items WHERE id=$1',[line.id])).rows[0].cost_price),0);
    assert.equal((await financialProfitReport(pool,shopId,businessDay,businessDay)).knownCost,beforeProfit.knownCost);
    // Keep the original zero snapshot and its append-only correction history for backup verification.
    await refundTransaction(profitSale.id,shopId,'Profit report fixture return','CI Manager','Store Manager');
    const afterRefund=await financialProfitReport(pool,shopId,businessDay,businessDay);
    assert.equal(afterRefund.netSales,beforeProfit.netSales-180);
    assert.equal(afterRefund.knownCost,beforeProfit.knownCost-120);
    const otherProfit=await financialProfitReport(pool,'ci-nonexistent-'+suffix,businessDay,businessDay);
    assert.equal(otherProfit.netSales,0);assert.equal(otherProfit.knownCost,0);
    const flow=await financialCashFlow(pool,shopId,'2026-01-01','2099-12-31');
    assert.equal(flow.netTransfers,0);
    assert.equal(flow.closing,flow.opening+flow.operating+flow.openingRegistrations+flow.netTransfers+flow.adjustments);
    // A separate customer isolates the cheque tests from the earlier credit fixtures.
    const chequeCustomer='ci-cheque-customer-'+suffix;
    await pool.query("INSERT INTO customers(id,shop_id,name,loyalty_balance,purchase_count,credit_limit,credit_balance) VALUES($1,$2,'CI Cheque Customer',0,0,1000,0)",[chequeCustomer,shopId]);
    const chequeTx=id=>({...tx(2,id),customerId:chequeCustomer,customerName:'CI Cheque Customer'});
    const chequeRequest={actor:'CI Manager',fingerprint:'ci-multi-cheque-'+suffix};
    const chequeRows=[{chequeNumber:'0001-'+suffix,issuingBank:'CI Bank',drawerName:'CI Trade',dueDate:'2099-12-31',amount:100},{chequeNumber:'0002-'+suffix,issuingBank:'CI Bank',drawerName:'CI Trade',dueDate:'2099-12-31',amount:50}];
    const postCheques=(invoice,rows,request=chequeRequest)=>checkoutTransaction(invoice,'Store Manager','CI Shop',undefined,undefined,request,undefined,undefined,rows);
    const multi=chequeTx('ci-cheque-tx-'+suffix);
    const saved=await Promise.all([postCheques(multi,chequeRows),postCheques(multi,chequeRows)]);
    assert.deepEqual(saved.map(r=>r.replayed).sort(),[false,true]);
    const registered=await pool.query("SELECT amount::text,status,due_date::text AS day FROM ars_customer_cheques WHERE shop_id=$1 AND invoice_id=$2 ORDER BY cheque_number",[shopId,multi.id]);
    assert.deepEqual(registered.rows,[{amount:'100.00',status:'Received',day:'2099-12-31'},{amount:'50.00',status:'Received',day:'2099-12-31'}]);
    assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[chequeCustomer])).rows[0].credit_balance),200);
    assert.equal((await pool.query('SELECT id FROM ars_financial_movements WHERE shop_id=$1 AND source_id=$2',[shopId,multi.id])).rowCount,0);
    const failed=chequeTx('ci-cheque-rejected-'+suffix);
    const firstNew={...chequeRows[0],chequeNumber:'new-'+suffix};
    const quantityBefore=Number((await pool.query('SELECT quantity FROM products WHERE id=$1',[productId])).rows[0].quantity);
    await assert.rejects(()=>postCheques(failed,[firstNew,chequeRows[1]],{...chequeRequest,fingerprint:'ci-failed-cheque'}),/Cheque already registered/);
    assert.equal((await pool.query('SELECT id FROM sales_transactions WHERE id=$1',[failed.id])).rowCount,0);
    assert.equal((await pool.query('SELECT id FROM ars_customer_cheques WHERE shop_id=$1 AND invoice_id=$2',[shopId,failed.id])).rowCount,0);
    assert.equal(Number((await pool.query('SELECT quantity FROM products WHERE id=$1',[productId])).rows[0].quantity),quantityBefore);
    assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[chequeCustomer])).rows[0].credit_balance),200);
    await assert.rejects(()=>refundTransaction(multi.id,shopId,'CI pending cheque return','CI Manager','Store Manager'),/Resolve pending customer cheques/);
    const {transitionCustomerCheque}=await import('../backend/financialAccounts.ts');
    const businessDate=(await pool.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day")).rows[0].day;
    for(const index of [0,1])await transitionCustomerCheque(pool,{shopId,chequeId:'checkout-cheque-'+multi.id+'-'+index,eventId:'ci-cancel-'+multi.id+'-'+index,nextStatus:'Cancelled',effectiveDate:businessDate,recordedBy:'CI Manager',note:'CI cancellation before refund'});
    await refundTransaction(multi.id,shopId,'CI cancelled cheques return','CI Manager','Store Manager');
    assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[chequeCustomer])).rows[0].credit_balance),0);
    // Internal mixed checkout: full sale debt, immediate linked payments and pending cheque.
    const mixedCustomer='ci-mixed-customer-'+suffix;
    await pool.query("INSERT INTO customers(id,shop_id,name,loyalty_balance,purchase_count,credit_limit,credit_balance) VALUES($1,$2,'CI Mixed Customer',0,0,150,0)",[mixedCustomer,shopId]);
    const mixedCash='ci-mixed-cash-'+suffix,mixedBank='ci-mixed-bank-'+suffix;
    await pool.query("INSERT INTO ars_financial_accounts(id,shop_id,name,kind,created_by) VALUES($1,$3,$1,'Office Cash','CI'),($2,$3,$2,'Bank','CI')",[mixedCash,mixedBank,shopId]);
    const mixed={...tx(2,'ci-mixed-'+suffix),customerId:mixedCustomer,customerName:'CI Mixed Customer'};
    const immediate=[{method:'Cash',accountId:mixedCash,amount:30},{method:'Bank Transfer',accountId:mixedBank,amount:40}];
    const pending=[{...chequeRows[0],chequeNumber:'mixed-'+suffix,amount:60,dueDate:businessDate},{...chequeRows[1],chequeNumber:'mixed-bounce-'+suffix,amount:40,dueDate:businessDate}];
    const mixRequest={actor:'CI Manager',fingerprint:'ci-mixed-'+suffix};
    const mixedPost=(invoice,payments,cheques,request=mixRequest)=>checkoutTransaction(invoice,'Store Manager','CI Shop',undefined,undefined,request,undefined,undefined,cheques,payments);
    await assert.rejects(()=>mixedPost(mixed,[...immediate.slice(0,1),{...immediate[1],accountId:'missing-account'}],pending),/active matching mixed payment account/);
    assert.equal((await pool.query('SELECT id FROM sales_transactions WHERE id=$1',[mixed.id])).rowCount,0);
    assert.equal((await pool.query('SELECT id FROM customer_credit_payments WHERE invoice_id=$1',[mixed.id])).rowCount,0);
    assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[mixedCustomer])).rows[0].credit_balance),0);
    const mixedResult=await Promise.all([mixedPost(mixed,immediate,pending),mixedPost(mixed,immediate,pending)]);
    assert.deepEqual(mixedResult.map(r=>r.replayed).sort(),[false,true]);
    assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[mixedCustomer])).rows[0].credit_balance),130);
    const mixedInvoice=(await pool.query('SELECT payment_status,wholesale_meta FROM sales_transactions WHERE id=$1',[mixed.id])).rows[0];
    assert.equal(mixedInvoice.payment_status,'PARTIALLY PAID');
    assert.deepEqual(mixedInvoice.wholesale_meta.checkoutPaymentSummary,{cash:30,bankTransfer:40,pendingCheques:100,otherCredit:30,outstandingAtIssue:130});
    assert.deepEqual((await pool.query("SELECT payment_method,amount::text FROM customer_credit_payments WHERE invoice_id=$1 ORDER BY payment_method",[mixed.id])).rows,[{payment_method:'Bank Transfer',amount:'40.00'},{payment_method:'Cash',amount:'30.00'}]);
    assert.equal(Number((await pool.query("SELECT sum(m.amount) AS total FROM ars_financial_movements m JOIN customer_credit_payments p ON p.shop_id=m.shop_id AND p.id=m.source_id WHERE p.invoice_id=$1",[mixed.id])).rows[0].total),70);
    assert.equal(Number((await pool.query("SELECT sum(amount) AS total FROM ars_customer_cheques WHERE invoice_id=$1 AND status='Received'",[mixed.id])).rows[0].total),100);
    await assert.rejects(()=>refundTransaction(mixed.id,shopId,'CI mixed payment return','CI Manager','Store Manager'),/Resolve pending customer cheques/);
    // Collections may use uncovered debt but must preserve both cheque commitments.
    const mixedBalance=async()=>Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[mixedCustomer])).rows[0].credit_balance);
    const mixedMovements=async()=>Number((await pool.query("SELECT sum(m.amount) AS total FROM ars_financial_movements m JOIN customer_credit_payments p ON p.shop_id=m.shop_id AND p.id=m.source_id WHERE p.invoice_id=$1",[mixed.id])).rows[0].total);
    const collection=(id,amount)=>({id,shopId,customerId:mixedCustomer,customerName:'CI Mixed Customer',invoiceId:mixed.id,amount,date:businessDate,paymentMethod:'Cash',createdBy:'CI Manager'});
    await assert.rejects(()=>addCustomerCreditPayment(collection('ci-conflict-'+suffix,30.01),true,mixedCash),/pending customer cheques/);
    assert.equal(await mixedBalance(),130);assert.equal(await mixedMovements(),70);
    await addCustomerCreditPayment(collection('ci-uncovered-'+suffix,30),true,mixedCash);
    assert.equal(await mixedBalance(),100);assert.equal(await mixedMovements(),100);
    const clearId='checkout-cheque-'+mixed.id+'-0',bounceId='checkout-cheque-'+mixed.id+'-1';
    const event=(chequeId,nextStatus,extra={})=>({shopId,chequeId,eventId:'ci-'+nextStatus+'-'+chequeId,nextStatus,effectiveDate:businessDate,recordedBy:'CI Manager',...extra});
    for(const id of [clearId,bounceId])await transitionCustomerCheque(pool,event(id,'Deposited',{depositAccountId:mixedBank}));
    assert.equal(await mixedBalance(),100);assert.equal(await mixedMovements(),100);
    const bounced=event(bounceId,'Bounced',{note:'CI bank returned cheque'});
    assert.equal((await transitionCustomerCheque(pool,bounced)).replayed,false);
    assert.equal((await transitionCustomerCheque(pool,bounced)).replayed,true);
    assert.equal(await mixedBalance(),100);assert.equal(await mixedMovements(),100);
    const clearance=(id,amount)=>addCustomerCreditPayment({...collection('cpay-cheque-'+id,amount),paymentMethod:'Cheque'},true,mixedBank,{chequeId:id,eventId:'ci-clear-'+id,recordedBy:'CI Manager'});
    await assert.rejects(()=>clearance(bounceId,40),/Only deposited cheques/);
    const receipts=await Promise.all([clearance(clearId,60),clearance(clearId,60)]);
    assert.deepEqual(receipts[0],receipts[1]);assert.equal(receipts[0].balanceAfter,40);
    assert.equal(await mixedBalance(),40);assert.equal(await mixedMovements(),160);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM ars_customer_cheque_events WHERE cheque_id=$1 AND next_status='Cleared'",[clearId])).rows[0].count,1);
    assert.equal((await pool.query('SELECT status FROM ars_customer_cheques WHERE id=$1',[bounceId])).rows[0].status,'Bounced');
    assert.equal((await pool.query('SELECT payment_status FROM sales_transactions WHERE id=$1',[mixed.id])).rows[0].payment_status,'PARTIALLY PAID');
    await addCustomerCreditPayment(collection('ci-after-bounce-'+suffix,40),true,mixedCash);
    assert.equal(await mixedBalance(),0);assert.equal(await mixedMovements(),200);
    const settled=(await pool.query('SELECT payment_status,wholesale_meta FROM sales_transactions WHERE id=$1',[mixed.id])).rows[0];
    assert.equal(settled.payment_status,'PAID');
    assert.deepEqual(settled.wholesale_meta.checkoutPaymentSummary,mixedInvoice.wholesale_meta.checkoutPaymentSummary);
    await assert.rejects(()=>refundTransaction(mixed.id,shopId,'CI no review','CI Manager','Store Manager',true),/review changed/);
    const clearedReview=await previewMixedInvoiceRefund(mixed.id,shopId,'CI Manager');
    assert.equal(clearedReview.refundAmount,200);assert.equal(clearedReview.debtToCancel,0);
    assert.deepEqual(clearedReview.destinations.map(d=>[d.method,d.amount,d.clearedChequeAmount]).sort(),[['Bank Transfer',100,60],['Cash',100,0]]);
    await refundTransaction(mixed.id,shopId,'CI cleared cheque and later collections refund','CI Manager','Store Manager',true,clearedReview.reviewFingerprint);
    assert.equal(await mixedBalance(),0);assert.equal(await mixedMovements(),0);
    assert.equal((await pool.query('SELECT status FROM ars_customer_cheques WHERE id=$1',[clearId])).rows[0].status,'Cleared');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM ars_customer_cheque_events WHERE cheque_id=$1',[clearId])).rows[0].n,3);
    assert.equal((await pool.query("SELECT amount::text FROM ars_financial_movements WHERE shop_id=$1 AND source_id=$2 AND movement_kind='Invoice Refund'",[shopId,'cpay-cheque-'+clearId])).rows[0].amount,'-60.00');
    await assert.rejects(()=>refundTransaction(mixed.id,shopId,'CI duplicate cheque refund','CI Manager','Store Manager',true,clearedReview.reviewFingerprint),/already been refunded/);
    // A separate original-only mixed sale can be refunded after its cheque is cancelled.
    const freshCustomer='ci-refund-customer-'+suffix;
    await pool.query("INSERT INTO customers(id,shop_id,name,loyalty_balance,purchase_count,credit_limit,credit_balance) VALUES($1,$2,'CI Refund Customer',0,0,150,0)",[freshCustomer,shopId]);
    const fresh={...tx(1,'ci-mixed-refund-'+suffix),customerId:freshCustomer,customerName:'CI Refund Customer'};
    const freshImmediate=[{method:'Cash',accountId:mixedCash,amount:20},{method:'Bank Transfer',accountId:mixedBank,amount:10}];
    const freshCheque=[{...pending[0],chequeNumber:'refund-'+suffix,amount:30}];
    const stockBeforeFresh=Number((await pool.query('SELECT quantity FROM products WHERE id=$1',[productId])).rows[0].quantity);
    await mixedPost(fresh,freshImmediate,freshCheque,{actor:'CI Manager',fingerprint:'ci-mixed-refund-'+suffix});
    await assert.rejects(()=>refundTransaction(fresh.id,shopId,'CI pending cheque','CI Manager','Store Manager',true),/Resolve pending customer cheques/);
    await transitionCustomerCheque(pool,event('checkout-cheque-'+fresh.id+'-0','Cancelled',{note:'CI cheque returned before refund'}));
    await assert.rejects(()=>refundTransaction(fresh.id,shopId,'CI no confirmation','CI Manager','Store Manager'),/Confirm/);
    const oldReview=await previewMixedInvoiceRefund(fresh.id,shopId,'CI Manager');
    assert.equal(oldReview.refundAmount,30);assert.equal(oldReview.debtToCancel,70);
    const later={...collection('ci-later-refund-'+suffix,15),customerId:freshCustomer,customerName:'CI Refund Customer',invoiceId:fresh.id};
    await addCustomerCreditPayment(later,true,mixedCash);
    await assert.rejects(()=>refundTransaction(fresh.id,shopId,'CI stale review','CI Manager','Store Manager',true,oldReview.reviewFingerprint),/review changed/);
    assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[freshCustomer])).rows[0].credit_balance),55);
    const review=await previewMixedInvoiceRefund(fresh.id,shopId,'CI Manager');
    assert.equal(review.refundAmount,45);assert.equal(review.debtToCancel,55);
    assert.deepEqual(review.destinations.map(d=>d.amount).sort((a,b)=>a-b),[10,35]);
    await refundTransaction(fresh.id,shopId,'CI confirmed original and later funds refunded','CI Manager','Store Manager',true,review.reviewFingerprint);
    assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[freshCustomer])).rows[0].credit_balance),0);
    assert.equal(Number((await pool.query('SELECT quantity FROM products WHERE id=$1',[productId])).rows[0].quantity),stockBeforeFresh);
    assert.deepEqual((await pool.query("SELECT m.amount::text FROM ars_financial_movements m JOIN customer_credit_payments p ON p.shop_id=m.shop_id AND p.id=m.source_id WHERE p.invoice_id=$1 AND m.movement_kind='Invoice Refund' ORDER BY m.amount",[fresh.id])).rows.map(r=>r.amount),['-20.00','-15.00','-10.00']);
    await assert.rejects(()=>refundTransaction(fresh.id,shopId,'CI duplicate','CI Manager','Store Manager',true),/already been refunded/);
    // Exercise protected walk-in and trade checkout against a separate SKU.
    const fixture='ci-billing-'+suffix;
    await pool.query(`INSERT INTO products
      (id,shop_id,name,sku,brand,category,cost_price,selling_price,wholesale_price,dealer_price,quantity,reorder_level,warranty,description,variants_json)
      VALUES ($1,$2,'Counter pipe',$1,'CI','Pipes',60,100,90,80,10,2,'None','Price fixture','[]')`,[fixture,shopId]);
    const counterSale=(mode,rate)=>({
      ...tx(1,'counter-'+randomUUID()),customerId:mode==='retail'?'cust-walkin':customerId,
      customerName:mode==='retail'?'Walk-in Customer':'CI Trade Customer',
      items:[{productId:fixture,productName:'Counter pipe',quantity:1,sellingPrice:rate,costPrice:60,discount:0,
        priceOverride:mode==='retail'?undefined:{standardPrice:100,tier:mode,reason:''}}],
      wholesaleMeta:{lineMathVersion:1,billingMode:mode,receiptFormat:mode==='retail'?'thermal':'a4'},
      subtotal:rate,total:rate,paymentMethod:'Cash',paymentStatus:'PAID',cashReceived:200,changeDue:200-rate
    });
    const postCounter=sale=>checkoutTransaction(sale,'Store Manager','CI Shop',undefined,destination,
      {actor:'CI Manager',fingerprint:'counter-'+sale.id});
    const counterStart=await balance(cash);
    const walkIn=counterSale('retail',100);
    assert.equal((await postCounter(walkIn)).replayed,false);
    assert.equal((await postCounter(walkIn)).replayed,true);
    const stored=(await pool.query('SELECT customer_id,wholesale_meta,cash_received,change_due FROM sales_transactions WHERE id=$1',[walkIn.id])).rows[0];
    assert.equal(stored.customer_id,null);
    assert.equal(stored.wholesale_meta.billingMode,'retail');
    assert.equal(Number(stored.change_due),100);
    assert.equal(Number(stored.cash_received),200);
    await postCounter(counterSale('wholesale',90));
    await postCounter(counterSale('dealer',80));
    await pool.query('UPDATE products SET dealer_price=85 WHERE id=$1',[fixture]);
    await assert.rejects(postCounter(counterSale('dealer',80)),/Billing prices changed/);
    assert.equal(Number((await pool.query('SELECT quantity FROM products WHERE id=$1',[fixture])).rows[0].quantity),7);
    assert.equal((await balance(cash))-counterStart,270);
    // Validate the catalog again under the inventory lock, including invoice-wide discounts.
    await pool.query('UPDATE products SET sale_rules=$2::jsonb WHERE id=$1',[fixture,JSON.stringify({minimum:95})]);
    const below=counterSale('retail',100);
    Object.assign(below,{discountAmount:6,total:94,changeDue:106});
    await assert.rejects(postCounter(below),/Below minimum price/);
    await pool.query('UPDATE products SET sale_rules=$2::jsonb WHERE id=$1',[fixture,JSON.stringify({bulkFrom:1,bulkPercent:10,minimum:90})]);
    await assert.rejects(postCounter(counterSale('retail',100)),/Billing prices changed/);
    const paper=counterSale('retail',100);
    Object.assign(paper.wholesaleMeta,{paperReference:'paper-'+suffix,paperDate:businessDay});
    Object.assign(paper,{subtotal:90,total:90,changeDue:110});
    paper.items[0].discount=10;
    await postCounter(paper);
    const duplicate={...paper,id:'repeat-'+randomUUID(),invoiceNumber:'repeat-'+randomUUID()};
    await assert.rejects(postCounter(duplicate),/paper bill is already recorded/);
    assert.equal((await balance(cash))-counterStart,360);
    const profit=await financialProfitReport(pool,shopId,businessDay,businessDay);
    if(profit.complete){
      assert.ok(profit.breakdown.some(row=>row.mode==='Retail'));
      assert.equal(Math.round(profit.breakdown.reduce((n,row)=>n+row.sales,0)*100),Math.round(profit.netSales*100));
      assert.equal(Math.round(profit.breakdown.reduce((n,row)=>n+row.cost,0)*100),Math.round(profit.knownCost*100));
    }else assert.deepEqual(profit.breakdown,[]);
    const {saveRecord}=await import('../backend/shopRegister.ts');
    const registerScope={shopId,role:'Store Manager',recordedBy:'CI Manager'};
    const stockCount={id:randomUUID(),kind:'Stock count',productId:fixture,expected:6,quantity:5,reference:'count-'+suffix,day:businessDay,note:'Physical check'};
    await assert.rejects(saveRecord(pool,{...registerScope,role:'Cashier'},stockCount),/Manager access/);
    assert.equal((await saveRecord(pool,registerScope,stockCount)).after,5);
    assert.equal((await saveRecord(pool,registerScope,stockCount)).after,5);
    await assert.rejects(saveRecord(pool,registerScope,{...stockCount,id:randomUUID(),reference:'stale-'+suffix}),/Stock changed/);
    await assert.rejects(saveRecord(pool,registerScope,{...stockCount,id:randomUUID(),expected:5,quantity:3}),/Duplicate/);
    assert.equal((await saveRecord(pool,registerScope,{...stockCount,id:randomUUID(),kind:'Damage',expected:5,quantity:1})).after,4);
    assert.equal(Number((await pool.query('SELECT quantity FROM products WHERE id=$1',[fixture])).rows[0].quantity),4);
    const warranty={id:randomUUID(),kind:'Warranty',day:businessDay,due:businessDay,invoiceId:walkIn.id,productId:fixture,serial:suffix,reference:'w-'+suffix,note:'Receipt verified'};
    await saveRecord(pool,registerScope,warranty);
    const claim={id:warranty.id,status:'Claim open',version:1,note:'Customer claim'};
    assert.equal((await saveRecord(pool,registerScope,claim)).version,2);
    await assert.rejects(saveRecord(pool,registerScope,claim),/record changed/);
    await assert.rejects(saveRecord(pool,{...registerScope,shopId:'ci-other'}, {...warranty,id:randomUUID()}),/completed invoice/);
    // Both mixed invoices were refunded, restoring their original stock for the archive check.
    // Historical invoices and returned stock must survive archiving a SKU.
    await assert.rejects(
      () => archiveProduct(productId, 'other-shop', 'CI Manager', 'Super Admin'),
      /not found in this shop/
    );
    await archiveProduct(productId, shopId, 'CI Manager', 'Super Admin');
    const archived = await pool.query('SELECT status, quantity FROM products WHERE id=$1', [productId]);
    assert.equal(archived.rows[0].status, 'Inactive');
    assert.equal(Number(archived.rows[0].quantity), 10);
    const preservedItems = await pool.query(
      'SELECT COUNT(*)::int AS count FROM sales_transaction_items WHERE transaction_id=$1', [first]
    );
    assert.equal(preservedItems.rows[0].count, 1);
    await assert.rejects(
      () => archiveProduct(productId, shopId, 'CI Manager', 'Super Admin'),
      /already archived/
    );
    await assert.rejects(
      () => checkoutTransaction(tx(1, 'ci-archived-' + randomUUID()), 'Cashier', 'CI Shop'),
      /archived and cannot be sold/
    );
  } finally {
    await pool.end();
  }
});
