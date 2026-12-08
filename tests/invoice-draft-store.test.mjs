import test from 'node:test';
import assert from 'node:assert/strict';
import {parseEditableInvoiceDraft,initInvoiceDraftStore,readInvoiceDraft,saveInvoiceDraft,discardInvoiceDraft} from '../backend/invoiceDraftStore.mjs';
const scope={ownerId:'u1',ownerCreatedAt:'2026-12-08T00:00:00.000Z',shopId:'shop-a'};
const rev='12345678-1234-1234-1234-123456789abc';
const draft={schema:1,lines:[{productId:'p1',quantity:2,discount:0,sellingUnitId:'box',customUnitPrice:25}],customerId:'c1',salesRepId:'r1',discountMode:'amount',discountInput:'0',paymentMethod:'Credit Account'};
test('editable draft preserves explicit units and price without stock or transaction data',()=>{
 assert.deepEqual(parseEditableInvoiceDraft(draft),draft);
 for(const extra of [{pending:true},{requestBody:'{}'},{requestId:'x'},{invoiceNumber:'10010'},{token:'secret'}])assert.throws(()=>parseEditableInvoiceDraft({...draft,...extra}),/Unsupported/);
 assert.throws(()=>parseEditableInvoiceDraft({...draft,lines:[{...draft.lines[0],product:{id:'p1'}}]}),/Unsupported/);
 assert.throws(()=>parseEditableInvoiceDraft({...draft,lines:[{...draft.lines[0],quantity:0}]}),/Invalid/);
 assert.throws(()=>parseEditableInvoiceDraft({...draft,lines:[{...draft.lines[0],discount:101}]}),/Invalid/);
});
test('bounded draft accepts incomplete editable fields but rejects unknown nested data',()=>{
 assert.deepEqual(parseEditableInvoiceDraft({...draft,lines:[],chequeRows:[{amount:'',chequeNumber:''}]}).chequeRows,[{chequeNumber:'',amount:''}]);
 assert.throws(()=>parseEditableInvoiceDraft({...draft,chequeRows:[{token:'x'}]}),/Unsupported/);
 assert.throws(()=>parseEditableInvoiceDraft({...draft,wholesaleMeta:{arbitrary:'x'}}),/Unsupported/);
 assert.throws(()=>parseEditableInvoiceDraft({...draft,lines:Array(501).fill(draft.lines[0])}),/line count/);
});
test('invalid scope or revision never reaches the database',async()=>{
 const db={query(){throw Error('unexpected query');}};
 await assert.rejects(readInvoiceDraft(db,{...scope,ownerId:''}),/Invalid/);
 await assert.rejects(saveInvoiceDraft(db,scope,draft,undefined),/revision/);
 await assert.rejects(discardInvoiceDraft(db,scope,null),/revision/);
});
test('all queries use explicit account incarnation, shop and revision predicates',async()=>{
 const calls=[];
 const db={async query(sql,args){calls.push({sql,args});return {rows:[]};}};
 await initInvoiceDraftStore(db);
 assert.match(calls[0].sql,/PRIMARY KEY\(owner_id,owner_created_at,shop_id\)/);
 assert.equal(await readInvoiceDraft(db,scope),null);
 assert.deepEqual(await saveInvoiceDraft(db,scope,draft,null),{state:'conflict'});
 assert.deepEqual(await saveInvoiceDraft(db,scope,draft,rev),{state:'conflict'});
 assert.deepEqual(await discardInvoiceDraft(db,scope,rev),{state:'conflict'});
 for(const c of calls.slice(1))assert.deepEqual(c.args.slice(0,3),Object.values(scope));
 assert.match(calls[2].sql,/ON CONFLICT DO NOTHING/);
 assert.match(calls[3].sql,/AND revision=\$6/);
 assert.match(calls[4].sql,/AND revision=\$4/);
 assert.ok(calls.every(c=>c.sql.includes('ars_editable_invoice_drafts')));
});
test('success returns verified revision and editable payload from the database',async()=>{
 const db={async query(sql,args){return {rows:[{revision:args[3],payload:JSON.parse(args[4]),updated_at:'2026-12-08'}]};}};
 const result=await saveInvoiceDraft(db,scope,draft,null);
 assert.equal(result.state,'saved');
 assert.match(result.revision,/^[a-f0-9-]{36}$/);
 assert.deepEqual(result.draft,draft);
});
