import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesktopCloseBridge} from '../src/utils/desktopCloseBridge.mjs';

const key='ars:invoice-draft:v1:owner:shop';
const storage=keys=>({length:keys.length,key:i=>keys[i]});

test('open editor blocks both native close and navigation even outside billing',()=>{
 let open=true;
 const b=createDesktopCloseBridge(storage([]),()=>open);
 assert.equal(b.inspect(),'busy');
 assert.equal(b.inspectNavigation(),'busy');
 assert.equal(b.prepareNavigation(),false);
 assert.equal(b.begin('discard','native'),'rejected');
 open=false;
 assert.equal(b.inspect(),'clean');
 assert.equal(b.prepareNavigation(),true);
});
test('navigation shares the native operation lock and only leaves verified clean work',async()=>{
 const b=createDesktopCloseBridge(storage([key]));let state='dirty',finish,leaves=0;
 b.register({key,inspect:()=>state,resolve:()=>new Promise(r=>{finish=r;}),leave:()=>{leaves++;return true;}});
 assert.equal(b.prepareNavigation(),false);
 const pending=b.resolveNavigation('save');
 assert.equal(b.inspect(),'busy');
 assert.equal(b.begin('discard','native'),'rejected');
 assert.equal(await b.resolveNavigation('discard'),false);
 finish(true);
 assert.equal(await pending,true);
 // Even a successful callback cannot bypass the post-save inspection.
 assert.equal(b.prepareNavigation(),false);
 state='clean';
 assert.equal(b.prepareNavigation(),true);
 assert.equal(leaves,1);
});
test('pending checkout cannot be resolved or discarded by navigation',async()=>{
 const b=createDesktopCloseBridge(storage([key]));
 b.register({key,inspect:()=> 'unconfirmed',resolve:()=>{throw Error('must not resolve');}});
 assert.equal(await b.resolveNavigation('save'),false);
 assert.equal(await b.resolveNavigation('discard'),false);
 assert.equal(b.prepareNavigation(),false);
});
test('changed editor identity rejects an outstanding navigation result',async()=>{
 const b=createDesktopCloseBridge(storage([]));let finish;
 b.register({key,inspect:()=> 'dirty',resolve:()=>new Promise(r=>{finish=r;})});
 const p=b.resolveNavigation('save');
 b.register({key:key+'2',inspect:()=> 'clean'});
 finish(true);
 assert.equal(await p,false);
});
test('offscreen work remains protected for native close and is never inspected or deleted by navigation',()=>{
 const b=createDesktopCloseBridge(storage([key]));
 assert.equal(b.inspect(),'offscreen');
 assert.equal(b.inspectNavigation(),'clean');
 assert.equal(b.prepareNavigation(),true);
 assert.equal(b.inspect(),'offscreen');
});
test('failed save and failed leave never certify navigation',async()=>{
 const b=createDesktopCloseBridge(storage([]));let state='dirty';
 b.register({key,inspect:()=>state,resolve:()=>false,leave:()=>false});
 assert.equal(await b.resolveNavigation('save'),false);
 assert.equal(b.prepareNavigation(),false);
 state='clean';
 assert.equal(b.prepareNavigation(),false);
});
