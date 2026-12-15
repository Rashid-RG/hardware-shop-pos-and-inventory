import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const sidebar=read('src/components/Sidebar.tsx');
const dashboard=read('src/components/DashboardView.tsx');
const app=read('src/App.tsx');
test('module search only considers role-permitted destinations and resets on scope change',()=>{
 assert.match(sidebar,/availableItems=\[\.\.\.pinnedItems,\.\.\.groups\.flatMap\(group=>group\.items\)\]\.filter\(item=>item\.roles\.includes\(currentRole\)\)/);
 assert.ok(sidebar.includes("item.id!=='backup-recovery'||canBackup"));
 assert.match(sidebar,/matchingItems=availableItems\.filter/);
 assert.match(sidebar,/if\(!availableItems\.some\(item=>item\.id===tab\)\)return/);
 assert.match(sidebar,/useEffect\(\(\)=>setModuleSearch\(''\),\[currentRole,activeShopId\]\)/);
 assert.match(sidebar,/aria-label="Find a module"/);
 assert.match(sidebar,/matchingItems\.map\(renderItem\)/);
 assert.match(sidebar,/No accessible modules match your search/);
 assert.match(sidebar,/currentRole==='Cashier'\?'Sales Representative':currentRole/);
});
test('dashboard actions use existing role permissions and valid destinations',()=>{
 assert.match(app,/allowedTabs=\{permittedTabs\(currentRole,authUser\)\}/);
 assert.match(app,/if\(permittedTabs\(currentRole,authUser\)\.includes\(tab as AppTab\)\)navigateToTab\(tab as AppTab\)/);
 assert.match(app,/if\(!authUser\|\|tab===activeTab\|\|!permittedTabs\(authUser.role,authUser\).includes\(tab\)\)return/);
 assert.match(app,/requestNavigation\(\(\)=>setActiveTab\(tab\)\)/);
 assert.match(dashboard,/allowedTabs\.includes\(tab\)/);
 assert.match(dashboard,/\.filter\(action=>canNavigate\(action\.tab\)\)/);
 assert.match(dashboard,/aria-label="Daily work shortcuts"/);
 for(const tab of ['inventory','pos','purchases','staff']){
  assert.ok(dashboard.includes("canNavigate('"+tab+"')&&<button"),tab);
  assert.ok(dashboard.includes("onNavigateToTab('"+tab+"')"),tab);
 }
 assert.doesNotMatch(dashboard,/onNavigateToTab\('relationships'\)/);
});
