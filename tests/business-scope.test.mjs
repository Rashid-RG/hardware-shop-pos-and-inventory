import test from 'node:test';
import assert from 'node:assert/strict';
import {canManageInstallation,canAccessBackup,visibleSettings} from '../src/utils/businessScope.ts';

const owner={role:'Super Admin'};
const settings={activeShopId:'a',storeName:'A',address:'Private',phone:'123',logoUrl:'A.png',taxRate:10,invoicePrefix:'A',shopProfiles:[{id:'a',name:'A'},{id:'b',name:'B'}]};
test('only local unrestricted administrators can back up all branches',()=>{
  for(const address of ['127.0.0.1','::1','::ffff:127.0.0.1'])assert.equal(canAccessBackup(owner,address),true);
  for(const address of [undefined,'192.168.1.2','127.0.0.10'])assert.equal(canAccessBackup(owner,address),false);
  for(const user of [undefined,{role:'Store Manager'},{...owner,scopedShopId:'a'},{...owner,fixedShopId:'a'},{...owner,allowedShopIds:['a','b']}]){
    assert.equal(canManageInstallation(user),false);
    assert.equal(canAccessBackup(user,'::1'),false);
  }
});
test('branch settings omit other profiles and never inherit default contact details',()=>{
  const original=structuredClone(settings);
  for(const scope of [{scopedShopId:'b'},{fixedShopId:'b'},{allowedShopIds:['b']}]){
    const projected=visibleSettings(settings,'b',{...owner,...scope});
    assert.deepEqual(projected,{activeShopId:'b',storeName:'B',address:'',phone:'',logoUrl:'',taxRate:0,invoicePrefix:'',shopProfiles:[settings.shopProfiles[1]]});
    assert.throws(()=>visibleSettings(settings,'a',{...owner,...scope}),/unavailable/);
  }
  assert.deepEqual(visibleSettings(settings,'b',owner).shopProfiles,settings.shopProfiles);
  assert.deepEqual(settings,original);
});
test('missing or conflicting assignments do not fall back to another branch',()=>{
  assert.throws(()=>visibleSettings(settings,'missing',owner),/unavailable/);
  assert.throws(()=>visibleSettings(settings,'b',{...owner,allowedShopIds:['a'],scopedShopId:'b'}),/unavailable/);
});
