// One-use, same-process idle recovery evidence. This helper is deliberately
// not a release authority. The real checkpoint owns its busy/idle state.
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const seq=x=>Number.isSafeInteger(x)&&x>=2;
export function createIdleRearmTracker(){
 let ticket=null,invalidated=false;
 return Object.freeze({
  observe({digest,sequence,active,fault,phase}){
   if(invalidated||!hex(digest)||!seq(sequence)||active!==0||fault!==false||phase!=='idle')return false;
   ticket=Object.freeze({digest,sequence});return true;
  },
  invalidate({digest,sequence,active,fault,phase}){
   if(invalidated||!ticket||ticket.digest!==digest||ticket.sequence!==sequence||active!==0||fault!==false||phase!=='idle'){
    ticket=null;invalidated=true;return false;
   }
   invalidated=true;return true;
  },
  activity(){ticket=null;},
  // No asynchronous work or state reset is performed here. Call only while
  // the original process still owns the checkpoint and the recovery hold.
  consume({idleDigest,idleSequence,busyDigest,expectedBusyDigest,sequence,active,fault,phase}){
   const matched=invalidated&&ticket!==null&&ticket.digest===idleDigest&&ticket.sequence===idleSequence&&hex(busyDigest)&&busyDigest===expectedBusyDigest&&sequence===idleSequence+1&&active===0&&fault===true&&phase==='busy';
   ticket=null;
   if(!matched)throw Error('Original idle checkpoint cannot be rearmed.');
   return true;
  }
 });
}
