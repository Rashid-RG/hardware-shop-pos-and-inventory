import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openVault} from '../src/utils/workRecovery.mjs';
import {watchApiWrites,setDesktopWritesPaused} from '../src/utils/pendingWrites.mjs';
import {createDesktopReadinessMonitor} from '../scripts/desktop-connection-presentation.mjs';
import {createResumeJournal,resumeTarget,isWorkspaceRefresh,canResumeInvoice} from '../src/utils/workspaceResume.mjs';
const disk=()=>{
 const items=new Map();
 return {items,get length(){return items.size;},key:i=>[...items.keys()][i],
   setItem:(key,value)=>items.set(key,value),getItem:key=>items.get(key)??null,removeItem:key=>items.delete(key)};
};
const key='af'.repeat(32);
async function open(storage,secret=key){
 return createResumeJournal(await openVault(secret,storage,true),()=>assert.fail('Unexpected storage error'));
}
test('fresh window recovers encrypted foreground form for the same authenticated scope only',async()=>{
 const storage=disk(),first=await open(storage);
 await first.save('customers',{customer:{custName:'Example Shop',password:'secret',credential:'private'}});
 assert.doesNotMatch(JSON.stringify([...storage.items]),/Example Shop|secret|private|customers/);
 assert.deepEqual(await (await open(storage)).read(['customers']),{tab:'customers',form:{customer:{custName:'Example Shop'}}});
 assert.equal(await (await open(storage,'ab'.repeat(32))).read(['customers']),null);
 assert.equal(await first.read(['dashboard']),null);
 assert.deepEqual(await (await openVault(key,storage)).list(),[]);
});
test('manual copies remain after sign-out, never become the current form',async()=>{
 const storage=disk(),journal=await open(storage),history=await openVault(key,storage);
 await history.put('a','Customer',{name:'Already submitted'});
 await journal.save('customers',{name:'New input'});
 journal.stop();await journal.save('customers',{name:'late edit'});
 assert.equal(await (await open(storage)).read(['customers']),null);
 assert.equal((await history.list()).length,1);
});
test('latest edit wins and a late save cannot bring back a discarded or submitted form',async()=>{
 const storage=disk(),journal=await open(storage);
 const a=journal.save('products',{name:'old'}),b=journal.save('products',{name:'new'});
 assert.equal(journal.busy(),true);await Promise.all([a,b]);
 assert.deepEqual(await journal.read(['products']),{tab:'products',form:{name:'new'}});
 const late=journal.save('products',{name:'last keystroke'});journal.invalidate();await late;
 assert.equal(await journal.read(['products']),null);
 await journal.save('products',{name:'a'});await journal.save('products',null);
 assert.deepEqual(await journal.read(['products']),{tab:'products',form:null});
 assert.equal(journal.busy(),false);
});
test('checkout invalidates the form before dispatch even if the response is lost',async()=>{
 const storage=disk(),journal=await open(storage),target=new EventTarget();
 target.location=new URL('http://localhost:3000/');let sent=0;
 target.fetch=async()=>{sent++;assert.equal(storage.length,0);throw Error('disconnected');};
 target.addEventListener('ars:before-write',()=>journal.invalidate());
 const guard=watchApiWrites(target);
 await journal.save('pos',{revision:'current'});
 await assert.rejects(target.fetch('/api/transactions',{method:'POST'}),/disconnected/);
 assert.equal(sent,1);assert.equal(await journal.read(['pos']),null);guard.dispose();
});
test('same revision, clean editor, no pending checkout required for automatic invoice resume',()=>{
 const saved={revision:'r1'};
 assert.equal(canResumeInvoice(saved,saved,{}),true);
 for(const flag of ['pending','busy','conflict','touched'])assert.equal(canResumeInvoice(saved,saved,{[flag]:true}),false);
 assert.equal(canResumeInvoice(saved,{revision:'r2'},{}),false);
 assert.equal(canResumeInvoice(null,saved,{}),false);
 assert.equal(canResumeInvoice(saved,null,{}),false);
});
test('normal refresh keeps the form mounted, deliberate hard refresh and other shortcuts remain available',()=>{
 assert.ok(isWorkspaceRefresh({key:'F5'}));assert.ok(isWorkspaceRefresh({key:'r',ctrlKey:true}));
 for(const evt of [{key:'r'},{key:'F5',ctrlKey:true},{key:'F5',shiftKey:true},{key:'p',ctrlKey:true},{key:'F5',defaultPrevented:true}])assert.equal(isWorkspaceRefresh(evt),false);
});
test('reject stale, privileged, malformed and damaged bookmarks',async()=>{
 for(const tab of ['backup-recovery','software-update','db-admin']){
   assert.equal(resumeTarget({at:Date.now(),fields:{schema:1,tab}},[tab]),null);
 }
 assert.equal(resumeTarget({at:Date.now(),fields:{schema:2,tab:'pos'}},['pos']),null);
 const storage=disk(),journal=await open(storage);
 await journal.save('reports',{section:'sales'});storage.setItem(storage.key(0),'damaged');
 await assert.rejects(journal.read(['reports']));assert.equal(storage.length,1);
});
test('normal shortcut only signals the live main window and leaves startup and shutdown checks intact',()=>{
 const host=readFileSync('scripts/windows-desktop-host.cs','utf8');
 assert.match(host,/if \(ArsWindow.RequestForeground\(\)\) return 0;/);
 const foreground=host.slice(host.indexOf('private void CheckForeground'),host.indexOf('private readonly WebView2'));
 for(const key of ['boundServer.HasExited','closing','windowsSessionEnding','Activate()','FormWindowState.Minimized'])assert.ok(foreground.includes(key));
 assert.doesNotMatch(foreground,/Navigate|Reload|Process.Start|ExecuteScript/);
 assert.ok(host.includes('Application.Run(new ArsStartupWindow(project))'));
});
test('only retiring the focused draft clears its foreground editor, even during encryption',async()=>{
 const storage=disk(),journal=await open(storage),allowed=['customers','finance'];
 await journal.save('finance',{section:'ledger'});
 await journal.focus('finance','edit-ledger');
 journal.retire('edit-previous');
 assert.deepEqual(await journal.read(allowed),{tab:'finance',form:{section:'ledger'},focus:'edit-ledger'});
 const late=journal.save('finance',{section:'ledger',note:'last change'});
 journal.retire('edit-ledger');await late;
 await journal.save('finance');
 const after=await journal.read(allowed);
 assert.ok(!after?.focus&&!after?.form);
 await journal.focus('customers','edit-credit');
 assert.deepEqual(await journal.read(allowed),{tab:'customers',form:null,focus:'edit-credit'});
 journal.stop();
 await journal.focus('customers','edit-credit');
 assert.equal(await journal.read(allowed),null);
});


test('delayed durable invalidation fences dispatch and refuses failed or paused work',async()=>{
 const target=new EventTarget();
 target.location=new URL('http://localhost:3000/');
 let sent=0,resolve;
 target.fetch=async()=>{sent++;return Response.json({ok:true});};
 target.addEventListener('ars:before-write',event=>event.detail.waitUntil(new Promise(r=>{resolve=r;})));
 const guard=watchApiWrites(target);
 let request=target.fetch('/api/transactions',{method:'POST'});
 assert.equal(sent,0);assert.equal(guard.busy(),true);
 resolve(true);assert.equal((await request).status,200);assert.equal(sent,1);
 request=target.fetch('/api/transactions',{method:'POST'});
 resolve(false);assert.equal((await request).status,503);assert.equal(sent,1);
 request=target.fetch('/api/transactions',{method:'POST'});
 setDesktopWritesPaused(target,true);resolve(true);
 assert.equal((await request).status,503);assert.equal(sent,1);
 guard.dispose();
});

test('a completed wake check cannot release a checkout still waiting for bookmark deletion',async t=>{
 const sent=[],states=[];
 const target=new EventTarget();
 target.location=new URL('http://localhost:3000/');
 target.fetch=async(_url,init)=>{sent.push(init.body);return Response.json({ok:true});};
 const guard=watchApiWrites(target);
 const monitor=createDesktopReadinessMonitor({
  read:async()=>Response.json({ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',businessTrafficAllowed:true,operationalReady:true}),
  onPause:()=>setDesktopWritesPaused(target,true),
  show:status=>{states.push(status);setDesktopWritesPaused(target,status!=='ready');}
 });
 t.after(()=>{monitor.dispose();guard.dispose();});
 await monitor.tick(true);
 let release;
 const deletion=new Promise(resolve=>{release=resolve;});
 const journal=createResumeJournal({remove:()=>deletion},()=>assert.fail('Storage failed'));
 target.addEventListener('ars:before-write',event=>event.detail.waitUntil(journal.invalidate()));
 const checkout=body=>target.fetch('/api/transactions',{method:'POST',body});
 const stale=checkout('before sleep');
 assert.deepEqual(sent,[]);assert.equal(guard.busy(),true);
 monitor.suspend();
 await monitor.resume();
 assert.deepEqual(states,['ready','checking','ready']);
 assert.deepEqual(sent,[]);assert.equal(guard.busy(),true);
 release();
 const reply=await stale;
 assert.equal(reply.status,503);
 assert.equal((await reply.json()).code,'DATABASE_CONNECTION_CHECKING');
 assert.deepEqual(sent,[]);assert.equal(guard.busy(),false);
 assert.equal((await checkout('new confirmation')).status,200);
 assert.deepEqual(sent,['new confirmation']);
});

test('a pause affects only unsent writes in that window and never replays an admitted request',async t=>{
 const sent=[];
 let release;
 const held=new Promise(resolve=>{release=resolve;});
 function createWindow(){
  const target=new EventTarget();
  target.location=new URL('http://localhost:3000/');
  target.fetch=async(_url,init)=>{sent.push(init.body);await held;return Response.json({ok:true});};
  const guard=watchApiWrites(target);
  t.after(()=>guard.dispose());
  return target;
 }
 const a=createWindow(),b=createWindow();
 const save=(target,body)=>target.fetch('/api/customers',{method:'POST',body});
 const admitted=save(a,'in flight');
 for(const target of [a,b])target.addEventListener('ars:before-write',event=>event.detail.waitUntil(held));
 const stale=save(a,'stale'),independent=save(b,'other window');
 assert.deepEqual(sent,['in flight']);
 setDesktopWritesPaused(a,true);setDesktopWritesPaused(a,false);
 setDesktopWritesPaused(b,false); // Ordinary healthy polls are not a pause.
 release(true);
 assert.equal((await admitted).status,200);
 assert.equal((await stale).status,503);
 assert.equal((await independent).status,200);
 assert.deepEqual(sent,['in flight','other window']);
});

test('journal waits for durable retirement, supersedes in-flight encryption and keeps guard busy',async()=>{
 const storage=disk(),real=await openVault(key,storage,true);
 let release;
 const vault={...real,remove(slot){
  real.remove(slot);return new Promise(r=>{release=r;});
 }};
 const journal=createResumeJournal(vault,()=>assert.fail('Unexpected failure'));
 const opened=journal.save('customers',{name:'draft'});release();await opened;
 const pending=journal.invalidate();
 assert.equal(journal.busy(),true);
 assert.equal(await journal.read(['customers']),null);
 let settled=false;const wait=journal.settled().then(()=>{settled=true;});
 await Promise.resolve();assert.equal(settled,false);
 release();assert.equal(await pending,true);await wait;assert.equal(journal.busy(),false);
});
