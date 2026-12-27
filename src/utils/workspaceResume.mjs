// An encrypted bookmark only. Never use it as a request, permission, or receipt.
import {workSnapshot} from './workRecovery.mjs';
const excluded=new Set(['db-admin','software-update','backup-recovery']);
export function resumeTarget(item,allowed){
 const tab=item?.fields?.tab;
 if(!item||!Number.isSafeInteger(item.at)||item.at<=0||item.at>Date.now()+60000||item.fields?.schema!==1||
    typeof tab!=='string'||excluded.has(tab)||!allowed.includes(tab))return null;
 const focus=item.fields.focus;
 return {tab,form:item.fields.form??null,...(typeof focus==='string'&&focus.startsWith('edit-')?{focus}:{})};
}
export function createResumeJournal(vault,failed){
 let focused,latest=null;
 let closed=false,last,currentTab,editing=false,revision=0,storageFailed=false;
 const slot='foreground',pending=new Set();
 function failure(){storageFailed=true;failed();return false;}
 function track(operation){
  let task;
  try{task=Promise.resolve(operation()).then(()=>true,()=>failure());}
  catch{return Promise.resolve(failure());}
  pending.add(task);
  void task.then(()=>pending.delete(task),()=>pending.delete(task));
  return task;
 }
 function clear(){
  last=undefined;editing=false;
  return track(()=>vault.remove(slot));
 }
 return {
  busy:()=>pending.size>0,
  async settled(){
   while(pending.size)await Promise.all([...pending]);
   return !storageFailed;
  },
  async retry(){
   await this.settled();
   storageFailed=false;last=undefined;
   return closed||!currentTab?clear():this.save(currentTab,latest);
  },
  async read(allowed){return resumeTarget((await vault.list()).find(r=>r.slot===slot),allowed);},
  stop(){closed=true;revision++;return clear();},
  enter(tab){if(currentTab!==tab)void this.save(tab);},
  invalidate(){revision++;focused=undefined;latest=null;return clear();},
  focus(tab,id){
   if(closed||!id)return;
   if(currentTab!==tab){void this.invalidate();currentTab=tab;}
   focused=id;
   return this.save(tab,latest);
  },
  retire(id){
   if(!id||focused!==id)return Promise.resolve(true);
   const removed=this.invalidate();
   const saved=!closed&&currentTab?this.save(currentTab):Promise.resolve(true);
   return Promise.all([removed,saved]).then(results=>results.every(Boolean));
  },
  save(tab,form=null){
   if(closed)return Promise.resolve(true);
   const switching=tab!==currentTab;currentTab=tab;
   if(excluded.has(tab)){revision++;return clear();}
   if(switching)focused=undefined;
   latest=form;
   const data={schema:1,tab,form,...(focused?{focus:focused}:{})};
   let raw;
   try{raw=workSnapshot(data);}catch{revision++;void clear();return Promise.resolve(failure());}
   if(last===raw)return this.settled();
   // Invalidation starts immediately. Hold the close guard until the strict
   // deletion and latest encrypted revision complete, not merely read back.
   const version=++revision;
   const clearing=(switching||!editing||(!form&&!focused))?clear():null;
   editing=!!form||!!focused;
   last=raw;
   const task=(async()=>{
    if(clearing&&!(await clearing)){if(version===revision)last=undefined;return false;}
    if(version!==revision||closed)return true;
    try{
     const stored=await vault.put(slot,'Workspace',JSON.parse(raw));
     if(version===revision){
      if(!stored){last=undefined;return failure();}
      storageFailed=false;
     }
     return true;
    }catch{
     if(version===revision){last=undefined;return failure();}
     return true;
    }
   })();
   pending.add(task);void task.then(()=>pending.delete(task),()=>pending.delete(task));
   return task;
  }
 };
}
export function isWorkspaceRefresh(event){
 return !event.defaultPrevented&&!event.altKey&&!event.shiftKey&&!event.isComposing&&
   ((event.key==='F5'&&!event.ctrlKey&&!event.metaKey)||(!!(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='r'));
}
export function canResumeInvoice(bookmark,invoice,options){
 return !!invoice && !!bookmark && typeof bookmark.revision==='string' && !!bookmark.revision && bookmark.revision===invoice.revision &&
   !options.pending && !options.touched && !options.conflict && !options.busy;
}

