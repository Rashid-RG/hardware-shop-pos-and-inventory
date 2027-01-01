import React,{createContext,useContext,useLayoutEffect,useState} from 'react';
import {ArrowUpRight} from 'lucide-react';
import {tasks,allowedTask,type Task,type TaskRequest,type TaskDetails} from '../utils/workflowTasks';

type Links={
  allowed:readonly string[];
  open:(task:Task,orderId?:string,details?:TaskDetails)=>void;
  openStock:(id:string)=>void;
  request?:TaskRequest;
  tab:string;
  filters:Map<string,unknown>;
};
export const WorkflowContext=createContext<Links|null>(null);
export function TaskLink({task,label,orderId,details}:{task:Task;label?:string;orderId?:string;details?:TaskDetails}){
  const links=useContext(WorkflowContext);
  if(!links||!allowedTask(task,links.allowed))return null;
  return <button type="button" className="ars-outline ars-task-link" onClick={()=>links.open(task,orderId,details)}>
    {label||tasks[task][1]}<ArrowUpRight size={14} aria-hidden="true"/>
  </button>;
}
export function useTask(){
  const links=useContext(WorkflowContext);
  const request=links?.request;
  return request&&tasks[request.task][0]===links?.tab&&allowedTask(request.task,links.allowed)?request:undefined;
}
// Only view preferences belong here. No editor values, records or pending
// operations. App replaces the map on every session, role or shop change.
export function useListState<T extends string|number|boolean>(key:string,initial:T){
  const links=useContext(WorkflowContext);
  const id=links?.tab+'/'+key;
  const [value,set]=useState<T>(()=>links?.filters.has(id)?links.filters.get(id) as T:initial);
  useLayoutEffect(()=>{links?.filters.set(id,value);},[id,links?.filters,value]);
  return [value,set] as const;
}
