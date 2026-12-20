import React,{createContext,useContext,useLayoutEffect,useRef} from 'react';
import {workSnapshot} from '../utils/workRecovery.mjs';
import type {createResumeJournal} from '../utils/workspaceResume.mjs';

type Journal=ReturnType<typeof createResumeJournal>;
type Form=Record<string,unknown>;
type Screen={tab:string;initial:Form|null;journal:Journal|null};
export const ResumeContext=createContext<Screen|null>(null);

// One foreground editor per screen. Never infer a resumable form from the
// historical copies list, which can include submitted and discarded entries.
export function useResumeForm<T extends Form>(fields:T|null,restore:(fields:T)=>void,busy=false){
 const screen=useContext(ResumeContext);
 const first=useRef(true);
 const previous=useRef<string|undefined>(undefined);
 useLayoutEffect(()=>{
  if(!screen?.journal)return;
  const {journal,tab,initial}=screen;
  let snapshot:string;
  try{snapshot=workSnapshot(busy?null:fields);}
  catch{journal.invalidate();return;}
  if(first.current){
   first.current=false;
   if(!busy&&initial){
    previous.current=snapshot;
    restore(initial as T);
    return;
   }
  }
  if(previous.current===snapshot)return;
  previous.current=snapshot;
  void journal.save(tab,busy?null:fields);
 });
}
export function useResumeSection<T extends string>(section:T,options:readonly T[],select:(value:T)=>void){
 useResumeForm({section},saved=>{if(options.includes(saved.section))select(saved.section);});
}
