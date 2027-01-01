import test from 'node:test';
import assert from 'node:assert/strict';
import {sellingMargin} from '../src/utils/sellingMargin.ts';
import {planSharedUnitAddition} from '../src/utils/unitConversion.ts';
import {invoiceLinePricing,sumMoney} from '../src/utils/invoiceTotals.ts';

test('margin uses the selling price, handles losses and rounds percentage ties consistently',()=>{
 assert.deepEqual(sellingMargin(100,89.65),{profit:10.35,percent:'10.35%'});
 assert.deepEqual(sellingMargin(100,110.35),{profit:-10.35,percent:'-10.35%'});
 assert.deepEqual(sellingMargin(80,79.99),{profit:0.01,percent:'0.01%'});
 assert.deepEqual(sellingMargin(80,79.98),{profit:0.02,percent:'0.03%'});
 assert.deepEqual(sellingMargin(80,80.02),{profit:-0.02,percent:'-0.03%'});
 assert.deepEqual(sellingMargin(99,99),{profit:0,percent:'0.00%'});
 assert.deepEqual(sellingMargin(2900,200*12),{profit:500,percent:'17.24%'});
 for(const [price,cost] of [[0,1],[NaN,10],[1.001,1],[2,null],[1,Infinity],[3,-1]])assert.equal(sellingMargin(price,cost),null);
});

test('unit picker and invoice agree in cents across three tiers and mixed packs with reserved stock',()=>{
 const rates={standard:[30000,350000],wholesale:[27525,320075],dealer:[25010,290099]};
 let cases=0;
 for(const factor of [2,6,12,24,48]){
  const config={baseUnit:'Piece',units:['Piece','Box'].map((label,i)=>({
   id:label,label,baseUnits:i?factor:1,sellingPrice:rates.standard[i]/100,
   wholesalePrice:rates.wholesale[i]/100,dealerPrice:rates.dealer[i]/100
  }))};
  for(const [tier,[piece,box]] of Object.entries(rates)){
   for(let boxes=0;boxes<=12;boxes++)for(let pieces=0;pieces<=25;pieces++){
    if(!boxes&&!pieces)continue;
    const selected=[{unitId:'Box',quantity:String(boxes),tier,rate:''},{unitId:'Piece',quantity:String(pieces),tier,rate:''}];
    const required=boxes*factor+pieces;
    const reserve=[{unitId:'Piece',quantity:3}];
    const plan=planSharedUnitAddition(config,required+3,reserve,selected,true);
    const expected=(boxes*box+pieces*piece)/100;
    assert.equal(plan.total,expected);
    assert.equal(sumMoney(plan.lines.map(l=>invoiceLinePricing(l.rate,l.quantity).lineTotal)),expected);
    assert.equal(plan.required,required);assert.equal(plan.remaining,0);
    assert.throws(()=>planSharedUnitAddition(config,required+2,reserve,selected,true),/stock/i);
    cases++;
   }
  }
 }
 assert.equal(cases,5055);
});
