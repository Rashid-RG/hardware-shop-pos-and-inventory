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
 let pending=0,closed=false,last,currentTab,editing=false;
 const slot='foreground';
 function clear(){
  last=undefined;editing=false;
  try{vault.remove(slot);return true;}catch{failed();return false;}
 }
 return {
  busy:()=>pending>0,
  async read(allowed){return resumeTarget((await vault.list()).find(r=>r.slot===slot),allowed);},
  stop(){closed=true;clear();},
  enter(tab){if(currentTab!==tab)void this.save(tab);},
  invalidate(){focused=undefined;latest=null;return clear();},
  focus(tab,id){
   if(closed||!id)return;
   if(currentTab!==tab){this.invalidate();currentTab=tab;}
   focused=id;
   return this.save(tab,latest);
  },
  retire(id){
   if(!id||focused!==id)return;
   this.invalidate();
   if(!closed&&currentTab)void this.save(currentTab);
  },
  async save(tab,form=null){
   if(closed)return;
   const switching=tab!==currentTab;currentTab=tab;
   if(excluded.has(tab)){clear();return;}
   if(switching)focused=undefined;
   latest=form;
   const data={schema:1,tab,form,...(focused?{focus:focused}:{})};
   let raw;
   try{raw=workSnapshot(data);}catch{clear();failed();return;}
   if(last===raw)return;
   // A closed form or a checkout must never be replaced by a late encryption.
   // Keep the previous encrypted revision until the next edit is durable.
   // Leaving the editor, switching screens and submissions invalidate now.
   if((switching||!editing||(!form&&!focused))&&!clear())return;
   editing=!!form||!!focused;
   last=raw;pending++;
   try{await vault.put(slot,'Workspace',JSON.parse(raw));}
   catch{if(last===raw){last=undefined;failed();}}
   finally{pending--;}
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
