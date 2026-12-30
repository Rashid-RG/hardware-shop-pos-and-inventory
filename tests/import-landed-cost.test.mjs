import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { estimateImportLandedCost, isEmptyImportEstimate } from '../src/utils/importLandedCost.ts';
import { createImportRateLookup } from '../backend/importExchangeRate.ts';

test('dated LKR reference quotes use fixed destinations, share requests and expire by currency', async () => {
  let now = Date.parse('2026-01-02T12:00:00Z');
  const calls = [];
  const lookup = createImportRateLookup(async (url, options) => {
    calls.push(url);
    assert.deepEqual(options.headers, {Accept:'application/json'});
    assert.equal(options.redirect, 'error');
    const base = url.includes('USD') ? 'USD' : 'CNY';
    return Response.json({base, quote:'LKR', rate:base==='USD'?300:42.1, date:'2026-01-02'});
  }, () => now);
  assert.deepEqual(await Promise.all([lookup('CNY'),lookup('CNY')]),Array(2).fill({base:'CNY',quote:'LKR',rate:42.1,date:'2026-01-02'}));
  assert.equal((await lookup('USD')).rate,300);
  await lookup('CNY');
  await assert.rejects(lookup('../bad'));
  assert.deepEqual(calls,['https://api.frankfurter.dev/v2/rate/CNY/LKR','https://api.frankfurter.dev/v2/rate/USD/LKR']);
  now+=900001;
  await lookup('USD');
  assert.equal(calls.length,3);
});

test('bad, stale or unavailable rates allow a later retry without a 1:1 fallback',async()=>{
  const good={base:'USD',quote:'LKR',rate:302.5,date:'2026-01-02'};
  const invalid=[{base:'CNY'},{quote:'USD'},{rate:0},{rate:'302'},{date:'2025-12-11'},{date:'2026-01-09'},{date:'invalid'}];
  let n=0;
  const lookup=createImportRateLookup(async()=>{
    if(++n===1)throw Error('offline');
    if(n===2)return new Response(null,{status:503});
    return Response.json({...good,...invalid[n-3]});
  },()=>Date.parse('2026-01-03T00:00:00Z'));
  for(let i=0;i<invalid.length+2;i++)await assert.rejects(lookup('USD'));
  assert.deepEqual(await lookup('USD'),good);
});

test('currency selection and blank rows alone are not unfinished import estimates', () => {
  const line = {sku:'', description:'', quantity:1, unitForeign:0};
  const blank = {currency:'LKR', exchangeRateLkr:1, freightLkr:0, dutiesLkr:0, clearanceLkr:0, otherLkr:0, lines:[line]};
  for (const currency of ['CNY','USD','LKR']) {
    assert.ok(isEmptyImportEstimate({...blank, currency, lines:[line, {...line, description:'  '}]}));
  }
  for (const key of ['exchangeRateLkr','freightLkr','dutiesLkr','clearanceLkr','otherLkr','futureCharge']) {
    assert.equal(isEmptyImportEstimate({...blank, [key]:5}), false, key);
  }
  for (const change of [{sku:'A'}, {description:'Bolt'}, {quantity:2}, {unitForeign:0.01}, {note:'Keep'}]) {
    assert.equal(isEmptyImportEstimate({...blank, lines:[line, {...line,...change}]}), false);
  }
});

test('allocates import freight, duty and clearing accurately in LKR', () => {
  const estimate = estimateImportLandedCost({
    currency: 'CNY', exchangeRateLkr: 42,
    freightLkr: 5000, dutiesLkr: 2500, clearanceLkr: 1200, otherLkr: 300,
    lines: [
      { sku: 'CN-100', description: 'Imported item A', quantity: 100, unitForeign: 2 },
      { sku: 'CN-200', description: 'Imported item B', quantity: 50, unitForeign: 4 },
    ],
  });
  assert.equal(estimate.goodsTotalLkr, 16800);
  assert.equal(estimate.chargesTotalLkr, 9000);
  assert.equal(estimate.grandTotalLkr, 25800);
  assert.equal(estimate.detail.reduce((sum, row) => sum + row.allocatedChargesLkr, 0), 9000);
  assert.equal(estimate.detail.reduce((sum, row) => sum + row.landedTotalLkr, 0), 25800);
  assert.equal(estimate.detail[0].landedUnitCostLkr, 129);
  assert.equal(estimate.detail[1].landedUnitCostLkr, 258);
});
test('does not accept negative shipping, invalid quantities or exchange rates', () => {
  const base = { currency: 'CNY', exchangeRateLkr: 40, freightLkr: 0, dutiesLkr: 0,
    clearanceLkr: 0, otherLkr: 0, lines: [{ sku: 'SKU-1', description: '', quantity: 2, unitForeign: 4 }] };
  assert.throws(() => estimateImportLandedCost({ ...base, freightLkr: -100 }));
  assert.throws(() => estimateImportLandedCost({ ...base, exchangeRateLkr: 0 }));
  assert.throws(() => estimateImportLandedCost({ ...base, lines: [{ ...base.lines[0], quantity: -1 }] }));
  assert.throws(() => estimateImportLandedCost({ ...base, lines: [] }));
});
test('invoice allocation reconciles cents without lost rounding remainders', () => {
  const estimate = estimateImportLandedCost({
    currency: 'USD', exchangeRateLkr: 300, freightLkr: 10.01, dutiesLkr: 0,
    clearanceLkr: 0, otherLkr: 0,
    lines: [1, 2, 3].map((id) => ({ sku: 'SKU-' + id, description: '', quantity: 1, unitForeign: 1 })),
  });
  const allocatedCents = estimate.detail.reduce((n, row) => n + Math.round(row.allocatedChargesLkr * 100), 0);
  assert.equal(allocatedCents, 1001);
  assert.equal(estimate.grandTotalLkr, 910.01);
});
test('wholesale import planner is exposed only to manager role in navigation', () => {
  const sidebar = readFileSync(new URL('../src/components/Sidebar.tsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(sidebar, /id: 'imports', label: 'Import Landed Costs', icon: Ship, roles: MANAGERS/);
  assert.match(sidebar, /id: 'pos', label: 'Billing & Invoices', icon: ShoppingCart, roles: SALES_ROLES/);
  assert.match(app, /<ImportCostPlanner/);
  assert.doesNotMatch(sidebar, /New Sale \/ POS/);
});

test('tiny freight allocations never produce a negative final line',()=>{
 const result=estimateImportLandedCost({currency:'LKR',exchangeRateLkr:1,freightLkr:0.03,dutiesLkr:0,clearanceLkr:0,otherLkr:0,lines:Array.from({length:6},(_,i)=>({sku:'SKU-'+i,description:'',quantity:1,unitForeign:1}))});
 assert.deepEqual(result.detail.map(r=>r.allocatedChargesLkr),[0.01,0.01,0.01,0,0,0]);
 assert.equal(result.grandTotalLkr,6.03);
});
test('zero-value merchandise receives no proportional import charge',()=>{
 const result=estimateImportLandedCost({currency:'LKR',exchangeRateLkr:1,freightLkr:0.01,dutiesLkr:0,clearanceLkr:0,otherLkr:0,lines:[{sku:'A',description:'',quantity:1,unitForeign:100},{sku:'B',description:'',quantity:1,unitForeign:0}]});
 assert.equal(result.detail[0].allocatedChargesLkr,0.01);
 assert.equal(result.detail[1].allocatedChargesLkr,0);
});
