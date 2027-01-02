import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validPrice,priceWarnings,registrationPriceIssue,missingWholesale} from '../src/utils/productPricing.ts';

const rates={sellingPrice:30,wholesalePrice:26.50};
test('registration requires explicit wholesale and retail rates and accepts optional dealer prices',()=>{
  assert.equal(registrationPriceIssue(rates),null);
  assert.equal(registrationPriceIssue({...rates,dealerPrice:23}),null);
  for(const value of [0,-1,0.001,undefined,null,NaN,Infinity,1e9+1,true,'12']){
    assert.equal(validPrice(value),false);
    assert.match(registrationPriceIssue({...rates,wholesalePrice:value}),/wholesale/);
    assert.match(registrationPriceIssue({...rates,sellingPrice:value}),/retail/);
  }
  assert.match(registrationPriceIssue({...rates,dealerPrice:-2}),/dealer/);
  assert.equal(validPrice(1e9),true);
});
test('each variant and pack needs its own prices, even if the parent already has both',()=>{
  const large={name:'Large',wholesalePrice:10};
  assert.match(registrationPriceIssue({...rates,variants:[rates,large]}),/Large needs a positive retail/);
  assert.match(registrationPriceIssue({...rates,variants:[null]}),/unit/);
  const sharedStockUnits={units:[rates,{label:'Box',sellingPrice:250}]};
  const legacy={...rates,sharedStockUnits};
  assert.match(registrationPriceIssue(rates,sharedStockUnits),/Box needs a positive wholesale/);
  assert.ok(missingWholesale(legacy));
  assert.equal(legacy.sharedStockUnits.units[1].wholesalePrice,undefined);
  assert.equal(missingWholesale({variants:[rates]}),false);
});
test('show below-cost and inverted wholesale warnings without silently changing prices',()=>{
  assert.deepEqual(priceWarnings(25,['30','24','']),['Wholesale below cost']);
  assert.deepEqual(priceWarnings(25,['30','34','20']),['Dealer below cost','Wholesale is higher than retail']);
  assert.deepEqual(priceWarnings(25,['30','25','']),[]);
});
