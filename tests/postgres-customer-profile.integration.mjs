import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {verifyCustomerEmailQueue} from './postgres-customer-email-queue.fixture.mjs';

const url = new URL(process.env.DATABASE_URL || 'postgresql://invalid/invalid');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/hardware_pos_ci') {
  throw new Error('Refusing customer profile integration test outside isolated hardware_pos_ci');
}
const { pool, initDbTables, insertCustomer, updateCustomerContact } = await import('../backend/db.ts');

test('customer contact edits are shop-scoped and preserve financial balances and invoices', async () => {
  const key = randomUUID();
  const customerId = 'ci-customer-profile-' + key;
  const shopId = 'ci-customer-shop-' + key;
  try {
    await initDbTables();
    await insertCustomer({
      id: customerId, shopId, name: 'Original Wholesale Shop',
      phone: '0111111111', email: '', address: 'Old Lane',
      loyaltyBalance: 3, purchaseCount: 2, creditLimit: 50000, creditBalance: 1500,
    });
    await assert.rejects(
      () => updateCustomerContact(customerId, 'another-shop', {
        name: 'Wrong Tenant', phone: '', email: '', address: '',
      }, 'CI Manager', 'Store Manager'),
      /Customer not found in this shop/
    );
    await updateCustomerContact(customerId, shopId, {
      name: 'Updated Wholesale Shop', phone: '0771234567',
      email: 'shop@example.test', address: 'New Lane',
    }, 'CI Manager', 'Store Manager');
    const result = await pool.query(
      'SELECT name, phone, email, address, credit_limit, credit_balance, loyalty_balance, purchase_count FROM customers WHERE id=$1 AND shop_id=$2',
      [customerId, shopId]
    );
    assert.equal(result.rows[0].name, 'Updated Wholesale Shop');
    assert.equal(result.rows[0].phone, '0771234567');
    assert.equal(result.rows[0].email, 'shop@example.test');
    assert.equal(result.rows[0].address, 'New Lane');
    assert.equal(Number(result.rows[0].credit_limit), 50000);
    assert.equal(Number(result.rows[0].credit_balance), 1500);
    assert.equal(Number(result.rows[0].loyalty_balance), 3);
    assert.equal(Number(result.rows[0].purchase_count), 2);
    const audit = await pool.query(
      "SELECT action FROM activity_logs WHERE shop_id=$1 AND action='Updated Customer'",
      [shopId]
    );
    assert.equal(audit.rowCount, 1);

    // Validate the additive indexes and legacy link audit on the actual schema.
    const {initOperationalDatabaseIndexes,auditOperationalRelationships}=await import('../backend/operationalDatabaseAudit.ts');
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      await initOperationalDatabaseIndexes(client); // repeated initialization is safe
      const expected=['ars_sales_shop_date','ars_sales_credit_customer','ars_sales_items_transaction','ars_purchase_shop_supplier','ars_purchase_items_order','ars_customer_payment_bill','ars_customer_payment_invoice','ars_supplier_payment_order','ars_stock_history_product','ars_invoice_print_transaction'];
      const indexes=(await client.query(`SELECT c.relname AS name,i.indisvalid AS valid FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relname=ANY($1::text[])`,[expected])).rows;
      assert.deepEqual(indexes.map(x=>x.name).sort(),expected.slice().sort());
      assert.ok(indexes.every(x=>x.valid));
      const clean=await auditOperationalRelationships(client,shopId);
      assert.equal(clean.requiresReview,false);
      assert.equal(clean.checks.length,10);
      assert.equal(clean.complete,false);
      const otherShop=shopId+'-foreign';
      // A cross-shop legacy link and an orphan invoice reference must both be
      // visible without changing the real customer's shop or balance.
      await client.query("INSERT INTO customer_credit_payments(id,shop_id,customer_id,customer_name,amount,date,payment_method,invoice_id) VALUES($1,$2,$3,'CI fixture',0.01,CURRENT_DATE,'Cash',$4)",['ci-audit-'+key,otherShop,customerId,'missing-invoice-'+key]);
      const disputed=await auditOperationalRelationships(client,otherShop);
      assert.equal(disputed.requiresReview,true);
      assert.equal(disputed.checks.find(x=>x.check==='customer_payment_customer').count,'1');
      assert.equal(disputed.checks.find(x=>x.check==='customer_payment_invoice').count,'1');
      assert.equal((await auditOperationalRelationships(client,shopId)).requiresReview,false);
      await client.query('ROLLBACK');
      assert.equal((await auditOperationalRelationships(client,otherShop)).requiresReview,false);
      await client.query('BEGIN READ ONLY');
      assert.equal((await auditOperationalRelationships(client,shopId)).requiresReview,false);
      await client.query('ROLLBACK');
      // Use the same real application schema; roll back all email fixtures.
      await client.query('BEGIN');
      await verifyCustomerEmailQueue(client,shopId,customerId);
      await client.query('ROLLBACK');
    } finally {
      await client.query('ROLLBACK').catch(()=>{});
      client.release();
    }
  } finally {
    await pool.end();
  }
});
