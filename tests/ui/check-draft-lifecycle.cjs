// Real local encryption and React lifecycle with synthetic, independent editors.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {runRecoveryBrowser}=require('./run-recovery-browser.cjs');
const dir=fs.mkdtempSync(path.resolve('.ars-life-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const {WorkRecovery,useDraftParent,useWorkCopy}=require('./src/components/WorkRecovery.tsx');
 const {openVault}=require('./src/utils/workRecovery.mjs');
 const {createResumeJournal}=require('./src/utils/workspaceResume.mjs');
 const secret='bc'.repeat(32),allowed=['dashboard','finance'];
 const vault=await openVault(secret,localStorage);
 const journal=createResumeJournal(await openVault(secret,localStorage,true),()=>{throw Error('Storage failure');});
 const wait=async(label,check)=>{
  for(let n=0;n<240;n++){
   if(await check())return;
   await new Promise(resolve=>setTimeout(resolve,16));
  }
  throw Error(label);
 };
 let writes=0;
 window.fetch=async(url,options={})=>{
  if(url!=='/api/work-recovery/key'||(options.method||'GET')!=='GET'){writes++;throw Error('Unexpected write');}
  return Response.json({key:secret});
 };
 const h=React.createElement,api={};
 function Editor({name}){
  const [value,set]=React.useState('');
  const saved=useWorkCopy(name,true,{value,id:'one'},d=>{
   if(d.id!=='one')return false;
   set(d.value);
  });
  api[name]={set,saved,value};
  return h('input',{id:name,value,onChange:e=>set(e.target.value)});
 }
 function Parent(){
  const [nested,open]=React.useState(false);
  api.open=open;
  useDraftParent('nested',fields=>{
   if(fields.id!=='one')return false;
   open(true);return true;
  });
  return h('div',null,h(Editor,{name:'first'}),nested&&h(Editor,{name:'nested'}));
 }
 function Shell({start}){
  const [tab,select]=React.useState(start);
  return h(WorkRecovery,{shop:'fixture',token:'fixture',navigation:{enabled:true,tab,select,allowed}},
   tab==='finance'?h(Parent):h('div',null,'Dashboard'));
 }
 function launch(start){
  const root=createRoot(document.querySelector('main'));root.render(h(Shell,{start}));return root;
 }
 const visible=name=>document.querySelector('#'+name);
 const has=async(name,value)=>(await vault.list()).some(row=>row.title===name&&row.fields.value===value);
 let root=launch('finance');
 await wait('open editor',()=>visible('first'));
 api.first.set('first revision');api.open(true);
 await wait('create draft',async()=>visible('nested')&&await has('first','first revision'));
 const late=api.first.saved;
 api.first.set('second revision');
 await wait('second revision',()=>has('first','second revision'));
 late();
 api.nested.set('unsaved note');
 await wait('nested editor focus',async()=>(await vault.list()).find(row=>row.title==='nested')?.slot===(await journal.read(allowed))?.focus&&await has('nested','unsaved note'));
 if(!(await has('first','second revision')))throw Error('Late response erased a newer revision');
 api.first.saved();
 await wait('only matching copy removed',async()=>(await vault.list()).length===1&&await has('nested','unsaved note'));
 root.unmount();sessionStorage.clear();
 root=launch('dashboard');
 await wait('nested editor auto restore',()=>visible('nested')?.value==='unsaved note');
 if((await vault.list()).length!==1)throw Error('Duplicate draft on resume');
 window.dispatchEvent(new Event('ars:before-write'));
 await wait('lost response disarmed',async()=>!(await journal.read(allowed))?.focus);
 if(!(await has('nested','unsaved note')))throw Error('Failed write erased draft');
 api.nested.set('new edit');
 await wait('rearm after fresh edit',async()=>!!(await journal.read(allowed))?.focus&&await has('nested','new edit'));
 api.nested.saved();
 await wait('confirmed saved',async()=>!(await vault.list()).length&&!document.body.innerText.includes('Unfinished entries'));
 root.unmount();
 root=launch('dashboard');
 await wait('return without opening saved form',()=>visible('first'));
 if(visible('nested')||writes||(await vault.list()).length)throw Error('Saved form reopened or replayed');
 root.unmount();
 document.body.dataset.result='passed';
}
async function run(){
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 await runRecoveryBrowser(code,dir);
 console.log('Draft isolation, interrupted saves and nested restart passed.');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
