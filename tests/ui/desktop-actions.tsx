import React from 'react';
import {createRoot} from 'react-dom/client';
import BusinessEmailPanel from '../../src/components/BusinessEmailPanel';
import {CloudAccountPanel} from '../../src/components/CloudAccountPanel';

declare const ARS_FIXTURE:{scenario:string;token:string;deviceId:string;recoveryCode:string};
const {scenario,token,deviceId,recoveryCode}=ARS_FIXTURE;
const root=createRoot(document.querySelector('main')!);
let step='mount';
const text=(part:string)=>document.body.textContent?.includes(part);
const button=(label:string)=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.trim().startsWith(label));
const input=(selector:string)=>document.querySelector<HTMLInputElement>(selector)!;
const password='input[autocomplete="current-password"]';
const check=(ok:unknown)=>{if(!ok)throw Error(step);};
const pause=()=>new Promise(r=>setTimeout(r,20));
async function wait(label:string,ready:()=>unknown){
 step=label;
 for(let i=0;i<250;i++){if(ready())return;await pause();}
 throw Error(step);
}
async function fill(selector:string,value:string){
 const el=input(selector);
 check(el&&!el.disabled);
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(el,value);
 el.dispatchEvent(new Event('input',{bubbles:true}));
 await pause();
}
async function click(label:string,twice=false){
 await wait(label,()=>button(label)&&!button(label)!.disabled);
 const b=button(label)!;
 b.click();if(twice)b.click();
 await pause();
}
async function consent(){
 await fill(password,'fixture-password');
 const box=input('input[type=checkbox]');
 check(!box.checked);box.click();await pause();
}
const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
async function invoice(){
 root.render(<BusinessEmailPanel authToken={token} initiallyOpen/>);
 await wait('invoice setup',()=>text('Automatic customer invoices'));
 await pause(); // Let the mount effect clear credentials before interacting.
 await fill(password,'fixture-password');
 check(button('Send owner verification code')?.disabled);
 input('input[type=checkbox]').click();
 await click('Send owner verification code',true);
 await wait('mailbox challenge',()=>input('[autocomplete=one-time-code]')&&!input(password).value);
 const {code}=await (await fetch('/fixture/mailbox',{headers})).json();
 await fill('[autocomplete=one-time-code]',code);
 await consent();await click('Verify email');
 await wait('owner verified',()=>text('Owner email verified'));
 await consent();await click('Request independent approval');
 await wait('waiting for review',()=>text('Waiting for independent approval'));
 check(!button('Enable automatic invoice PDFs'));
 await consent();await click('Check approval');
 await wait('no approval yet',()=>!input(password).value&&(text('Enrollment unconfirmed')||text('Waiting for independent approval')));
 check(!button('Enable automatic invoice PDFs'));
 await fetch('/fixture/operator',{method:'POST',headers});
 await consent();await click('Check approval');
 await wait('device approved',()=>text('Device approved.'));
 check(button('Enable automatic invoice PDFs')?.disabled);
 await consent();await click('Enable automatic invoice PDFs',true);
 await wait('lost enrollment acknowledgement',()=>text('Check current enrollment before retrying'));
 check(!input(password).value&&!button('Enable automatic invoice PDFs'));
 await fill(password,'fixture-password');await click('Check current enrollment');
 await wait('reconcile enrollment',()=>text('Enrollment confirmed.'));
 check(!input(password).value&&!button('Enable automatic invoice PDFs'));
}
async function recovery(){
 let connected=0;
 async function mount(key:string){
  root.render(<div key={key}><CloudAccountPanel authToken={token} onRecoveryConnected={()=>connected++}/></div>);
  await pause();await click('Business account & device authorization');
  await wait('stored device',()=>button('Verify device authorization'));
 }
 await mount('replacement');
 await click('Connect a replacement computer');
 const code='input[type=password][maxlength="43"].font-mono';
 await fill(code,'X'.repeat(43));await consent();await click('Connect original Drive read-only');
 await wait('wrong code rejected',()=>text('Recovery denied'));
 check(!connected&&!input(code).value&&!input(password).value&&!button('Verify and prepare'));
 await fill(code,recoveryCode);await consent();await click('Connect original Drive read-only');
 await wait('reject unexpected restore authority',()=>text('Recovery connection unavailable'));
 check(!connected&&!button('Verify and prepare'));
 await fill(code,recoveryCode);await consent();await click('Connect original Drive read-only');
 await wait('candidate discovered',()=>button('Verify and prepare'));
 check(connected===1&&button('Verify and prepare')!.disabled);
 await consent();await click('Verify and prepare',true);
 await wait('stale candidate rejected',()=>text('Selection expired'));
 check(!button('Verify and prepare'));
 await fetch('/fixture/original',{method:'POST',headers});
 await mount('original');
 await click('Protect existing backup keys');
 await fill(password,'fixture-password');await click('Retry previously saved record');
 await wait('reject incomplete read-back',()=>text('Encrypted recovery publication unavailable'));
 check(!text('record verified'));
 await fill(password,'fixture-password');await click('Retry previously saved record');
 await wait('verified read-back',()=>text('Encrypted recovery record verified'));
 await fill(password,'fixture-password');await click('List other approved devices');
 await click(deviceId);
 check(button('Revoke recovery access')?.disabled);
 await consent();await click('Revoke recovery access',true);
 await wait('device revoked',()=>text('Recovery access revoked'));
 check(!input(password).value&&!document.querySelector('input:checked'));
 await fill(password,'fixture-password');await click('List other approved devices');
 await wait('empty device list',()=>text('No other active devices found'));
}
async function finish(ok:boolean){
 await fetch('/done',{method:'POST',headers,body:JSON.stringify({ok,step:step===deviceId?'select device':step})});
}
(scenario==='invoice'?invoice():recovery()).then(()=>finish(true),()=>finish(false));
