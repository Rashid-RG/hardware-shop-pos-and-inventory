import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const sidebar = readFileSync(new URL('../src/components/Sidebar.tsx', import.meta.url), 'utf8');
const brand = readFileSync(new URL('../src/components/ARSBrand.tsx', import.meta.url), 'utf8');

test('anonymous branch lookup does not disclose configured business details', () => {
  const publicHandler = server.match(/app\.get\('\/api\/public\/shops',[^\n]*\n[\s\S]*?\n\}\);/)?.[0] || '';
  assert.ok(publicHandler, 'Public branch handler must exist');
  assert.match(publicHandler, /status\(401\)/);
  assert.doesNotMatch(publicHandler, /db\.settings|db\.users|shop\.address|shop\.phone|shop\.name/);
});

test('login never fetches or lists registered shops before authentication', () => {
  assert.doesNotMatch(app, /fetch\(`?\/api\/public\/shops/);
  assert.doesNotMatch(app, /loginShops|loginShopId|resetShopId/);
  assert.match(app, /Only branches assigned to your account are available/);
});

test('login uses the publisher brand; authenticated sidebar selects the current business only', () => {
  assert.match(sidebar, /<BusinessBrand shop=\{currentShop\}/);
  assert.match(app, /<ProductBrand featured/);
  assert.doesNotMatch(app, /<ARSBrand|Welcome to ARS Distributors/);
  assert.match(brand, /ARS Distributor/);
  assert.match(brand, /ARS <span/);
  assert.match(sidebar, /RS Nextward/);
});

test('ARS UI supports collapsing the sidebar and omits AI controls', () => {
  assert.match(app, /aria-label=\{isSidebarCollapsed \? 'Show sidebar' : 'Hide sidebar'\}/);
  assert.match(app, /ars_sidebar_collapsed/);
  assert.match(app, /PanelLeftOpen/);
  assert.doesNotMatch(app, /AIRecommendationsView|isChatOpen|handleSendChatMessage|ai-insights/);
  assert.doesNotMatch(sidebar, /AI Insights|ai-insights/);
});

test('sidebar groups stay compact and customer and staff modules are distinct', () => {
  const customerView = readFileSync(new URL('../src/components/CustomerEmployeeView.tsx', import.meta.url), 'utf8');
  assert.match(sidebar, /aria-expanded=\{expanded\}/);
  assert.match(sidebar, /pinnedItems/);
  assert.match(sidebar, /id: 'customers', label: 'Customers'/);
  assert.match(sidebar, /id: 'staff', label: 'Staff'/);
  assert.doesNotMatch(sidebar, /Customers & Staff', icon/);
  assert.match(app, /viewMode=\{activeTab === 'customers' \? 'customers' : 'employees'\}/);
  assert.match(customerView, /viewMode: 'customers' \| 'employees'/);
});

test('signed-out, ARS and other business identities stay separate',async()=>{
 const {tsImport}=await import('tsx/esm/api');
 const {createElement}=await import('react');
 const {renderToStaticMarkup}=await import('react-dom/server');
 const {BusinessBrand}=await tsImport('../src/components/BusinessBrand.tsx',import.meta.url);
 const render=shop=>renderToStaticMarkup(createElement(BusinessBrand,{shop}));
 assert.match(render(undefined),/RS Nextward ERP/);
 assert.doesNotMatch(render(undefined),/ARS official|ARS Distributors/);
 assert.match(render({id:'one',name:'ARS Distributors'}),/ARS official logo/);
 const other=render({id:'two',name:'Hill & Co',logoUrl:'/uploads/hill.png'});
 assert.match(other,/Hill &amp; Co/);
 assert.match(other,/uploads\/hill.png/);
 assert.doesNotMatch(other,/ARS official|ARS Distributors/);
 assert.doesNotMatch(render({id:'three',name:'ARS Bakery',logoUrl:'javascript:alert(1)'}),/javascript:|ARS official/);
});
test('report exports do not inherit another shop logo or contact details',async()=>{
 const {tsImport}=await import('tsx/esm/api');
 const {reportBrand}=await tsImport('../src/utils/businessReport.ts',import.meta.url);
 const settings={activeShopId:'new',storeName:'ARS Distributors',address:'Original',phone:'111',logoUrl:'/uploads/original.png',shopProfiles:[{id:'new',name:'ARS Bakery'}]};
 assert.deepEqual(reportBrand(settings),{name:'ARS Bakery',address:'',phone:'',logo:''});
 assert.deepEqual(reportBrand({...settings,activeShopId:'unknown'}),{name:'Business',address:'',phone:'',logo:''});
});
