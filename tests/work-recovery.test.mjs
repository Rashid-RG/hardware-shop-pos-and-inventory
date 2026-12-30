import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {workSnapshot,openVault} from '../src/utils/workRecovery.mjs';
import {isAuditedDesktopReadRequest} from '../scripts/mutation-admission-evidence.mjs';
function storage(){
 const items=new Map();
 return {items,get length(){return items.size},key:i=>[...items.keys()][i],getItem:k=>items.get(k)??null,setItem:(k,v)=>items.set(k,v),removeItem:k=>items.delete(k)};
}
const key='af'.repeat(32),other='bc'.repeat(32);
test('reopen after losing all in-memory state, exclude other scopes, remove only selected encrypted draft',async()=>{
 const disk=storage(),one=await openVault(key,disk);
 await one.put('s','Product',{name:'Confidential item',lines:[{qty:3}],notes:'தமிழ் ශ්‍රී ලංකා'});
 await one.put('p','Payment',{amount:'300'});
 assert.doesNotMatch(JSON.stringify([...disk.items]),/Confidential|Product|Payment|amount/);
 const again=await openVault(key,disk);
 assert.equal((await again.list()).find(x=>x.slot==='s').fields.lines[0].qty,3);
 assert.deepEqual(await (await openVault(other,disk)).list(),[]);
 again.remove('s');assert.deepEqual((await again.list()).map(x=>x.slot),['p']);
});
test('newest edit wins and an in-flight encryption cannot revive a deleted record',async()=>{
 const disk=storage(),v=await openVault(key,disk);
 await Promise.all(Array.from({length:20},(_,i)=>v.put('slot','Stock',{qty:i})));
 assert.equal((await v.list())[0].fields.qty,19);
 const save=v.put('slot','Stock',{qty:88});v.remove('slot');await save;
 assert.deepEqual(await v.list(),[]);
});
test('quota failure, damaged ciphertext, swapped identities and invalid key never report a confirmed save or read',async()=>{
 const disk=storage(),v=await openVault(key,disk);
 await assert.rejects(openVault('',disk));
 await v.put('s','Payment',{amount:1});const [[name,record]]=[...disk.items];
 disk.items.set(name+'moved',record);await assert.rejects(v.list());
 disk.items.clear();disk.items.set(name,record.slice(0,-3)+'!"]');await assert.rejects(v.list());
 disk.setItem=()=>{throw Error('quota');};await assert.rejects(v.put('s','Payment',{amount:2}),/quota/);
});
test('sensitive fields and replay envelopes are not serialized; no oversize payload',()=>{
 assert.equal(workSnapshot({name:'A',password:'B',token:'C',inside:{otp:'D',requestBody:'E',imageUrl:'F',secret:'G'}}),'{"name":"A","inside":{}}');
 assert.throws(()=>workSnapshot({x:'x'.repeat(270000)}));
});
test('working copies expire after seven days on next unlocked review',async t=>{
 const disk=storage(),v=await openVault(key,disk),now=Date.now();
 await v.put('a','A',{x:'entry'});
 t.mock.method(Date,'now',()=>now+8*86400000);
 assert.deepEqual(await v.list(),[]);assert.equal(disk.length,0);
});
test('key route requires current authenticated account, session, shop and non-cacheable private response',()=>{
 const s=readFileSync('server.ts','utf8'),start=s.indexOf("app.get('/api/work-recovery/key'");
 assert.ok(start>s.indexOf("app.use('/api', requireAuth)"));
 const route=s.slice(start,s.indexOf('// Editable drafts',start));
 for(const value of ['private, no-store','auth.scopedShopId','auth.fixedShopId','auth.allowedShopIds','s.revoked_at IS NULL','s.expires_at>NOW()','row.created_at.toISOString()','auth.role,shop','createHmac'])assert.ok(route.includes(value),value);
 assert.equal(isAuditedDesktopReadRequest('GET','/work-recovery/key'),true);
 assert.equal(isAuditedDesktopReadRequest('POST','/work-recovery/key'),false);
});
test('all registered work-copy categories persist and reopen without invoking any business handler',async()=>{
 const disk=storage(),v=await openVault(key,disk);
 const titles=readdirSync('src/components').filter(x=>x.endsWith('.tsx')).flatMap(f=>[...readFileSync('src/components/'+f,'utf8').matchAll(/useWorkCopy\('([^']+)'/g)].map(m=>m[1]));
 assert.equal(new Set(titles).size,60);
 assert.ok(titles.includes('Shop record')&&titles.includes('Record progress'));
 for(const [i,title] of titles.entries())await v.put(String(i),title,{sample:'A'+i});
 const restored=await (await openVault(key,disk)).list();
 assert.equal(restored.length,titles.length);
 for(const item of restored)assert.equal(item.title,titles[Number(item.slot)]);
});
test('partial review keeps unreadable evidence and shows unaffected entries',async()=>{
 const disk=storage(),v=await openVault(key,disk);
 await v.put('a','Stock',{qty:4});disk.setItem(disk.key(0),'damaged');
 await v.put('b','Account',{name:'Test'});
 const rows=await v.list(true);
 assert.equal(rows[0].fields.name,'Test');assert.match(rows[1].title,/Unreadable/);
 assert.equal(disk.getItem(disk.key(0)),'damaged');
});
