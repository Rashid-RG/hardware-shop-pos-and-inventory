import test from 'node:test';
import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
const {reportBrand,safeReportLogo}=await tsImport('../src/utils/businessReport.ts',import.meta.url);
const {documentLogo,prepareBusinessLogo}=await tsImport('../src/utils/businessLogo.ts',import.meta.url);
const {buildGrnHtml}=await tsImport('../src/utils/grnDocument.ts',import.meta.url);
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
test('same-name branches never share an uploaded logo or contact by accident',()=>{
 const settings={storeName:'Hill Trading',logoUrl:png,phone:'123',shopProfiles:[{id:'a',name:'Hill Trading',logoUrl:png},{id:'b',name:'Hill Trading'}]};
 assert.equal(safeReportLogo(reportBrand({...settings,activeShopId:'a'}).logo),png);
 assert.deepEqual(reportBrand({...settings,activeShopId:'b'}),{name:'Hill Trading',phone:'',address:'',logo:''});
 assert.equal(reportBrand({...settings,activeShopId:'unknown'}).logo,'');
 assert.equal(documentLogo('ARS Distributors',png),png);
 assert.equal(documentLogo('Hill Trading','/uploads/shops/logo.png'),'/uploads/shops/logo.png');
 for(const source of ['https://example.invalid/logo.png','javascript:alert(1)','/uploads/shops/../file','data:image/svg+xml;base64,AA=='])assert.equal(documentLogo('Hill Trading',source),'');
});
test('receiving document uses custom artwork in its header',()=>{
 const g={shopId:'a',id:'batch',company:{name:'Hill Trading',logoUrl:png},recorded_count:1,items:[{quantity:1,productName:'Bolt'}],created_at:'2026-12-01'};
 assert.ok(buildGrnHtml(g,'a','batch').includes('src="'+png+'"'));
});
test('invalid and oversized logos are rejected before browser decoding',async()=>{
 for(const file of [{type:'image/svg+xml',size:100},{type:'image/png',size:0},{type:'image/jpeg',size:5242881}])await assert.rejects(prepareBusinessLogo(file),/5 MB/);
});
