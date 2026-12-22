import broker,{handleEdgeRequest} from '../account-broker/worker.mjs';
import {bound,configured,unavailable} from './boundary.mjs';

const role='account-recovery';
export default {
 async fetch(request,env){
  if(!configured(env,role))return unavailable();
  return handleEdgeRequest(request,env,()=>bound(env,role));
 },
 async scheduled(event,env){
  if(!await bound(env,role))return;
  return broker.scheduled(event,env);
 }
};
