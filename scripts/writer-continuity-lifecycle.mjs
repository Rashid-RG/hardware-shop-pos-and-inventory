// The optional witness never changes the existing writer-loss decision.
 // It is acquired after ordinary startup and disposed on every managed exit.
export function createWriterContinuityLifecycle(){
 let current=null,starting=null,closing=null,observing=null,stopped=false;
 const start=async(factory,eligible)=>{
  if(typeof factory!=='function'||typeof eligible!=='function')throw Error('Continuity lifecycle callbacks required.');
  if(stopped)return false;
  if(starting)return starting;
  if(!eligible())return false;
  // Replace only a witness that has reported definite loss. Never replace
  // a healthy witness, or establish new continuity during candidate review.
  if(current&&current.isLost?.()!==true)return true;
  if(observing)return false;
  starting=(async()=>{
   if(!eligible()||stopped)return false;
   if(current){
    const previous=current;
    if(previous.isLost?.()!==true||observing)return false;
    await previous.close();
    if(current===previous)current=null;
    if(stopped||!eligible()||observing)return false;
   }
   const witness=await factory();
   let published=false;
   try{
    if(!witness||typeof witness.assertContinuous!=='function'||typeof witness.close!=='function')throw Error('Invalid continuity witness.');
    if(stopped||!eligible())return false;
    current=witness;
    published=true;
    return true;
   }finally{
    // Even an exception in the post-connect eligibility check must not
    // leave a shared maintenance gate held by an unpublished connection.
    if(!published&&typeof witness?.close==='function')await witness.close();
   }
  })();
  try{return await starting;}finally{starting=null;}
 };
 const close=()=>{
  stopped=true;
  if(!closing)closing=(async()=>{
   try{if(starting)await starting;}catch{/* establishment closes its own session */}
   try{if(observing)await observing;}catch{/* candidate closes its own session */}
   const witness=current;current=null;
   if(witness)await witness.close();
  })();
  return closing;
 };
 // A candidate operation is single-flight and tied to this exact witness.
 // Shutdown marks the scope unavailable before waiting for its cleanup.
 const observeCandidate=async work=>{
  const witness=current;
  if(stopped||!witness||observing||typeof work!=='function')return null;
  const assertContinuous=async()=>!stopped&&current===witness&&await witness.assertContinuous()===true&&!stopped&&current===witness;
  observing=(async()=>{
   if(!await assertContinuous())return null;
   const result=await work(Object.freeze({guardian:witness.owner,previous:witness.previous,assertContinuous}));
   return await assertContinuous()?result:null;
  })();
  try{return await observing;}finally{observing=null;}
 };
 return Object.freeze({start,close,observeCandidate,assertContinuous:async()=>{
  const witness=current;
  if(stopped||!witness)return false;
  try{
   return await witness.assertContinuous()===true&&!stopped&&current===witness;
  }catch{return false;}
 }});
}
