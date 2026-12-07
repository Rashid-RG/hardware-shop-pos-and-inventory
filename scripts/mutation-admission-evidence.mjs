// Server-owned request admission evidence. Never infer safety from HTTP
// status codes, client claims or a missing response after route admission.
export function createMutationAdmissionTracker(){
 const states=new WeakMap();
 return Object.freeze({
  queued(response){
   if(states.has(response))throw Error('Duplicate mutation admission.');
   states.set(response,'queued');
  },
  admitted(response){
   if(states.get(response)!=='queued')throw Error('Mutation queue identity unavailable.');
   states.set(response,'admitted');
  },
  refused(response){
   if(states.get(response)!=='queued')throw Error('Cannot refuse an admitted mutation.');
   states.set(response,'refused');
  },
  uncertain(response){states.set(response,'uncertain');},
  neverAdmitted(response){
   const state=states.get(response);
   return state==='queued'||state==='refused';
  },
  // Only explicitly refused requests can settle a failed HTTP response.
  // A dropped queued request is safe because no handler has run.
  responseSettled(response,finished){
   const state=states.get(response);
   if(state==='uncertain')return false;
   if(finished)return state==='refused'||response.statusCode<500;
   return state==='queued'||state==='refused';
  }
 });
}
