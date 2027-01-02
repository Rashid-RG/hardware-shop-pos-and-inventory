import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const url = new URL(process.env.DATABASE_URL || 'postgresql://invalid/invalid');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/hardware_pos_ci') {
  throw new Error('Refusing product integration test outside isolated hardware_pos_ci database');
}
const { pool, initDbTables, createProductWithIntake, updateProductWithAudit } = await import('../backend/db.ts');

test('product registration saves stock and audit atomically and rolls back duplicate SKU', async () => {
  const uid = randomUUID();
  const shopId = 'ci-product-shop';
  const fixture = (id) => ({
    id, shopId, name: 'CI hardware fitting', sku: 'CI-HW-' + uid,
    barcode: 'CI-BAR-' + uid, brand: 'CI', category: 'Fittings',
    costPrice: 20, sellingPrice: 35, wholesalePrice: 30, dealerPrice: 25,
    quantity: 12, reorderLevel: 2, warranty: 'None', description: 'Isolated test fixture',
    variants: [{ id: 'v-' + uid, name: 'M6', unit: 'Piece', sku: 'CI-M6-' + uid,
      quantity: 12, costPrice: 20, sellingPrice: 35, wholesalePrice:30, reorderLevel: 2 }],
  });
  try {
    await initDbTables();
    const firstId = 'ci-product-' + uid;
    for(const variants of [undefined,[{...fixture(firstId).variants[0],wholesalePrice:0}]]){
      const missing={...fixture(firstId),variants,wholesalePrice:variants?30:0};
      await assert.rejects(createProductWithIntake(missing,'CI Manager','Store Manager','CI Shop'),/wholesale price/);
      assert.equal((await pool.query('SELECT id FROM products WHERE id=$1',[firstId])).rowCount,0);
    }
    await createProductWithIntake(fixture(firstId), 'CI Manager', 'Store Manager', 'CI Shop');
    const product = await pool.query('SELECT quantity, variants_json, shop_id FROM products WHERE id=$1', [firstId]);
    assert.equal(Number(product.rows[0].quantity), 12);
    assert.equal(product.rows[0].variants_json[0].quantity, 12);
    assert.equal(product.rows[0].shop_id, shopId);
    const ledger = await pool.query("SELECT quantity FROM stock_logs WHERE product_id=$1 AND type='Stock In'", [firstId]);
    assert.equal(ledger.rows.length, 1);
    assert.equal(Number(ledger.rows[0].quantity), 12);
    const audit = await pool.query("SELECT action FROM activity_logs WHERE id=$1", ['product-created-' + firstId]);
    assert.equal(audit.rows[0].action, 'Added Product');

    const edited = fixture(firstId);
    edited.quantity = 9;
    edited.variants[0].quantity = 9;
    edited.sellingPrice = 39;
    await updateProductWithAudit(edited, 12, 'CI Manager', 'Store Manager',
      'CI Shop', 'Physical inventory count');
    const saved = await pool.query('SELECT quantity, selling_price, variants_json FROM products WHERE id=$1', [firstId]);
    assert.equal(Number(saved.rows[0].quantity), 9);
    assert.equal(Number(saved.rows[0].selling_price), 39);
    assert.equal(Number(saved.rows[0].variants_json[0].quantity), 9);
    const adjustments = await pool.query(
      "SELECT quantity, reason FROM stock_logs WHERE product_id=$1 AND type='Stock Adjust'", [firstId]
    );
    assert.equal(adjustments.rows.length, 1);
    assert.equal(Number(adjustments.rows[0].quantity), -3);
    assert.equal(adjustments.rows[0].reason, 'Physical inventory count');

    await assert.rejects(
      () => updateProductWithAudit({...edited, quantity: 8, variants: [{...edited.variants[0], quantity: 8}]},
        12, 'CI Manager', 'Store Manager', 'CI Shop', 'Stale edit'),
      /Product stock changed since/
    );
    await assert.rejects(
      () => updateProductWithAudit({...edited, variants: [{...edited.variants[0], id: 'replaced'}]},
        9, 'CI Manager', 'Store Manager', 'CI Shop', 'Variant replacement'),
      /Cannot remove or replace/
    );
    await assert.rejects(()=>updateProductWithAudit(edited,9,'CI Manager','Store Manager','CI Shop','Stale variant snapshot',[{id:edited.variants[0].id,quantity:12}]),/variant stock changed/);
    const afterRejections = await pool.query('SELECT quantity FROM products WHERE id=$1', [firstId]);
    assert.equal(Number(afterRejections.rows[0].quantity), 9);

    const rejectedId = 'ci-product-rejected-' + uid;
    await assert.rejects(
      () => createProductWithIntake(fixture(rejectedId), 'CI Manager', 'Store Manager', 'CI Shop'),
      /Product code already used|duplicate key/
    );
    const rejectedProduct = await pool.query('SELECT id FROM products WHERE id=$1', [rejectedId]);
    const rejectedLogs = await pool.query('SELECT id FROM stock_logs WHERE product_id=$1', [rejectedId]);
    const rejectedAudit = await pool.query('SELECT id FROM activity_logs WHERE id=$1', ['product-created-' + rejectedId]);
    assert.equal(rejectedProduct.rowCount, 0);
    assert.equal(rejectedLogs.rowCount, 0);
    assert.equal(rejectedAudit.rowCount, 0);

    const sharedId='ci-shared-new-'+uid;
    const shared={...fixture(sharedId),sku:'CI-SHARED-'+uid,barcode:'CI-SHARED-'+uid,variants:undefined,
      wholesalePrice:0,dealerPrice:0,quantity:120,sharedStockUnits:{baseUnit:'Piece',units:[
        {id:'piece',label:'Piece',baseUnits:1,sellingPrice:35,wholesalePrice:30,dealerPrice:25},{id:'box',label:'Box',baseUnits:12,sellingPrice:400,wholesalePrice:350}]}};
    await assert.rejects(()=>createProductWithIntake(shared,'CI Staff','Inventory Staff','CI Shop'),/Manager authorization/);
    assert.equal((await pool.query('SELECT id FROM products WHERE id=$1',[sharedId])).rowCount,0);
    await createProductWithIntake(shared,'CI Manager','Store Manager','CI Shop');
    const sharedRow=(await pool.query('SELECT quantity,shared_stock_units,wholesale_price,dealer_price FROM products WHERE id=$1',[sharedId])).rows[0];
    assert.equal(Number(sharedRow.quantity),120);
    assert.deepEqual(sharedRow.shared_stock_units,shared.sharedStockUnits);
    assert.equal(Number(sharedRow.wholesale_price),30);
    assert.equal(Number(sharedRow.dealer_price),25);
    const activeShared={...shared,wholesalePrice:30,dealerPrice:25};
    await assert.rejects(()=>updateProductWithAudit({...activeShared,sellingPrice:36},120,'CI Manager','Store Manager','CI Shop','Wrong price editor',[]),/Edit selling unit prices/);
    await updateProductWithAudit({...activeShared,name:'Updated shared fitting'},120,'CI Manager','Store Manager','CI Shop','Metadata only',[]);
    const sharedEdited=(await pool.query('SELECT name,quantity,selling_price,shared_stock_units FROM products WHERE id=$1',[sharedId])).rows[0];
    assert.equal(sharedEdited.name,'Updated shared fitting');assert.equal(Number(sharedEdited.quantity),120);
    assert.equal(Number(sharedEdited.selling_price),35);assert.deepEqual(sharedEdited.shared_stock_units,shared.sharedStockUnits);
    assert.equal(Number((await pool.query("SELECT quantity FROM stock_logs WHERE product_id=$1 AND type='Stock In'",[sharedId])).rows[0].quantity),120);
    assert.equal((await pool.query('SELECT id FROM activity_logs WHERE id=$1',['product-created-'+sharedId])).rowCount,1);
  } finally {
    await pool.end();
  }
});
