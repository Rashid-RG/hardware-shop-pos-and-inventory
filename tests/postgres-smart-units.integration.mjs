import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {newStockConfig,openingStock} from '../src/utils/productPacks.ts';
import {renderArsInvoicePdf} from '../src/utils/arsInvoicePdf.ts';
import {SavedInvoice} from '../src/components/SavedInvoice.tsx';

const url=new URL(process.env.DATABASE_URL || 'postgresql://invalid/invalid');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/hardware_pos_ci')
  throw Error('Refusing smart unit test outside local hardware_pos_ci');
const {pool,initDbTables,loadStateFromNormalized,createProductWithIntake,checkoutTransaction,refundTransaction}=await import('../backend/db.ts');
const {reconstructNormalizedState}=await import('../backend/normalizedState.ts');
const {normalizedHydrationQueries}=await import('../scripts/normalized-hydration-queries.mjs');
const {updatePackagingPrices,initPackagingDrafts,savePackagingDraft}=await import('../backend/packagingDrafts.ts');
const {initSharedStockSchema}=await import('../backend/sharedStock.ts');
const {initFinancialAccounts}=await import('../backend/financialAccounts.ts');

test('five units share stock through checkout, retry, price changes, reload, printing and refund',async t=>{
  t.after(()=>pool.end());
  await initDbTables();
  await initSharedStockSchema(pool);
  await initPackagingDrafts(pool);
  await initFinancialAccounts(pool);
  const shopId=randomUUID(),id=randomUUID(),customerId=randomUUID();
  const packs=[['Pair',2,180],['Box',8,700],['Dozen',12,950],['Carton',96,8000]]
    .map(([label,factor,retail])=>({label,factor:String(factor),retail:String(retail),wholesale:String(retail*0.9),dealer:'',count:label==='Carton'?2:0}));
  const config=newStockConfig('Piece',100,'90','',packs);
  const stock=async()=>Number((await pool.query('SELECT quantity FROM products WHERE shop_id=$1 AND id=$2',[shopId,id])).rows[0].quantity);
  const product={id,shopId,name:'Steel bolts',sku:'BTEST',barcode:id,brand:'TEST',category:'Hardware',
    description:'Sample',warranty:'None',costPrice:50,sellingPrice:100,reorderLevel:1,
    quantity:openingStock('Piece',3,packs),sharedStockUnits:config};
  for(const [label,baseUnits] of [['Pair',3],['Dozen',10],['Box',1],['Carton',0]]){
    const invalid=structuredClone(product);
    invalid.sharedStockUnits.units.find(u=>u.label===label).baseUnits=baseUnits;
    await assert.rejects(createProductWithIntake(invalid,'Test','Store Manager','Sample'),/must contain|at least 2|positive whole/);
    await assert.rejects(savePackagingDraft(pool,shopId,id,'Test',invalid.sharedStockUnits),/must contain|at least 2|positive whole/);
    assert.equal((await pool.query('SELECT id FROM products WHERE id=$1',[id])).rowCount,0);
  }
  const missing=structuredClone(product);
  delete missing.sharedStockUnits.units[2].wholesalePrice;
  await assert.rejects(createProductWithIntake(missing,'Test','Store Manager','Sample'),/Box needs a positive wholesale price/);
  assert.equal((await pool.query('SELECT id FROM products WHERE id=$1',[id])).rowCount,0);
  await createProductWithIntake(product,'Test','Store Manager','Sample');
  assert.equal(await stock(),195);
  await pool.query("INSERT INTO customers(id,shop_id,name,loyalty_balance,purchase_count,credit_limit,credit_balance) VALUES($1,$2,'Test Buyer',0,0,0,0)",[customerId,shopId]);
  const raw={id:randomUUID(),invoiceNumber:'TEST-01',shopId,customerId,customerName:'Test Buyer',date:new Date().toISOString(),
    cashierName:'Test',paymentMethod:'Cash',paymentStatus:'PAID',status:'Completed',subtotal:9930,
    discountAmount:0,tax:0,total:9930,cashReceived:9930,changeDue:0,
    wholesaleMeta:{billingMode:'retail',lineMathVersion:1,receiptFormat:'a4'},
    items:config.units.map(u=>({productId:id,productName:product.name,variantSku:product.sku,sellingUnitId:u.id,
      sellingUnitLabel:u.label,baseUnitsPerSaleUnit:u.baseUnits,sellingPrice:u.sellingPrice,costPrice:50*u.baseUnits,discount:0,quantity:1}))};
  const checkout=tx=>checkoutTransaction(structuredClone(tx),'Cashier','Sample',undefined,undefined,{fingerprint:'sample',actor:'test'});
  await checkout(raw);
  assert.equal(await stock(),76);
  assert.equal((await checkout(raw)).replayed,true);
  assert.equal(await stock(),76);
  const repriced={...config,units:config.units.map(u=>({...u,sellingPrice:u.sellingPrice+5}))};
  await updatePackagingPrices(pool,shopId,id,'Test','Store Manager',config,repriced);
  const state=reconstructNormalizedState(await Promise.all(normalizedHydrationQueries.map(sql=>pool.query(sql))));
  const sale=state.transactions.find(t=>t.id===raw.id);
  for(const loaded of [sale,(await loadStateFromNormalized()).transactions.find(t=>t.id===raw.id)]){
    assert.deepEqual(loaded.items.map(i=>i.sellingUnitId),raw.items.map(i=>i.sellingUnitId));
    assert.equal(loaded.total,9930);
    assert.equal(loaded.wholesaleMeta.stockUnitLabels[id],'Piece');
  }
  assert.equal(state.products.find(p=>p.id===id).sellingPrice,105);
  const html=renderToStaticMarkup(createElement(SavedInvoice,{tx:sale}));
  for(const u of config.units){
    const line=sale.items.find(i=>i.sellingUnitId===u.id);
    assert.equal(line.sellingPrice,u.sellingPrice);
    assert.equal(line.sellingUnitLabel,u.label);
    assert.equal(line.baseUnitsPerSaleUnit,u.baseUnits);
    assert.equal(line.costPrice,u.baseUnits*50);
    assert.ok(html.includes(u.label));
  }
  assert.ok(html.includes('9,930.00'));
  for(const paper of ['A4','ARS-240x270'])for(const discount of [0,10]){
    const copy=structuredClone(sale);
    copy.items[0].discount=discount;
    copy.discountAmount=discount;
    copy.total-=discount;
    copy.cashReceived-=discount;
    const pdf=await renderArsInvoicePdf(copy,'ARS Distributors',{copyType:'Duplicate Copy',printSequence:2,watermarkText:'TEST'},null,undefined,undefined,paper);
    const text=execFileSync('pdftotext',['-layout','-','-'],{input:pdf,encoding:'utf8'});
    for(const u of config.units)assert.ok(text.includes(u.label),paper+' split or omitted '+u.label);
    assert.ok(text.includes(discount?'9,920.00':'9,930.00'));
  }
  await refundTransaction(raw.id,shopId,'TEST return','Test','Store Manager');
  assert.equal(await stock(),195);
  await assert.rejects(refundTransaction(raw.id,shopId,'TEST retry','Test','Store Manager'),/already been refunded/);
  assert.equal(await stock(),195);
  await assert.rejects(checkout({...raw,id:randomUUID(),invoiceNumber:'TEST-02'}),/price/i);
  assert.equal(await stock(),195);
  assert.equal((await pool.query('SELECT count(*)::int n FROM sales_transactions WHERE shop_id=$1',[shopId])).rows[0].n,1);
});
