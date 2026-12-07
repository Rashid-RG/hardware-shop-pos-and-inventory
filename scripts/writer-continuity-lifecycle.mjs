// The optional witness never changes the existing writer-loss decision.
 // It is acquired after ordinary startup and disposed on every managed exit.
export function createWriterContinuityLifecycle(){
 let current=null,starting=null,closing=null,stopped=false;
 const start=async(factory,eligible)=>{
  if(typeof factory!=='function'||typeof eligible!=='function')throw Error('Continuity lifecycle callbacks required.');
  if(stopped)return false;
  if(current)return true;
  if(starting)return starting;
  starting=(async()=>{
   if(!eligible())return false;
   const witness=await factory();
   if(!witness||typeof witness.assertContinuous!=='function'||typeof witness.close!=='function')throw Error('Invalid continuity witness.');
   if(stopped||!eligible()){
    await witness.close();
    return false;
   }
   current=witness;
   return true;
  })();
  try{return await starting;}finally{starting=null;}
 };
 const close=()=>{
  stopped=true;
  if(!closing)closing=(async()=>{
   try{if(starting)await starting;}catch{/* establishment closes its own session */}
   const witness=current;current=null;
   if(witness)await witness.close();
  })();
  return closing;
 };
 return Object.freeze({start,close,assertContinuous:async()=>{
  const witness=current;
  if(stopped||!witness)return false;
  try{
   return await witness.assertContinuous()===true&&!stopped&&current===witness;
  }catch{return false;}
 }});
}
