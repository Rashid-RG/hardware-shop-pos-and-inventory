import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesktopCloseBridge} from '../src/utils/desktopCloseBridge.mjs';
const storage={length:0,key:()=>null};
test('independent workspace blockers refuse navigation and native resolution without calling invoice save',async()=>{
 const bridge=createDesktopCloseBridge(storage);
 let writes=0;
 bridge.register({key:'invoice',inspect:()=> 'dirty',resolve:()=>{writes++;return true;}});
 const release=bridge.registerBlocker(()=>true);
 assert.equal(bridge.inspect(),'busy');
 assert.equal(bridge.inspectNavigation(),'busy');
 assert.equal(bridge.prepareNavigation(),false);
 assert.equal(bridge.begin('save','a'),'rejected');
 assert.equal(await bridge.resolveNavigation('discard'),false);
 assert.equal(writes,0);
 release();assert.equal(bridge.inspect(),'dirty');
});
test('multiple blockers remain independent until each owner is clean or unregistered',()=>{
 const bridge=createDesktopCloseBridge(storage);
 let dirty=true;
 const a=bridge.registerBlocker(()=>dirty),b=bridge.registerBlocker(()=>true);
 dirty=false;assert.equal(bridge.inspectNavigation(),'busy');
 b();assert.equal(bridge.inspectNavigation(),'clean');
 dirty=true;assert.equal(bridge.inspect(),'busy');
 a();assert.equal(bridge.prepareNavigation(),true);
});
test('uncertain or failing blocker never certifies the workspace as clean',()=>{
 const bridge=createDesktopCloseBridge(storage);
 const release=bridge.registerBlocker(()=>undefined);
 assert.equal(bridge.inspect(),'busy');release();
 bridge.registerBlocker(()=>{throw Error('unavailable');});
 assert.equal(bridge.inspect(),'unavailable');
 assert.equal(bridge.prepareNavigation(),false);
});
