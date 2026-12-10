// Explicit staging-only orchestration. A single guarded Windows background
// cycle owns execution; no timer, SMTP fallback, provisioning or live activation.
export function createCustomerEmailRuntimeStage({allowed,shops,openContext,recover,syncRevocations,run}){
 if([allowed,shops,openContext,recover,syncRevocations,run].some(x=>typeof x!=='function'))throw Error('Protected customer runtime dependencies required.');
 let busy=false,index=0,identity=null;const recovered=new Set();
 return async()=>{
  if(busy||!allowed())return 'paused';
  busy=true;
  try{
   const context=await openContext();
   if(!allowed()||!context||typeof context.identity!=='string'||!context.identity||typeof context.current!=='function'||!context.binding?.ownerId||typeof context.guard?.pendingRevocations!=='function'||typeof context.guard?.authorizeConsent!=='function'||typeof context.guard?.reserve!=='function')return 'paused';
   const current=async()=>allowed()&&await context.current()===true&&allowed();
   if(!await current())return 'paused';
   if(context.identity!==identity){identity=context.identity;recovered.clear();}
   const profiles=await shops();
   if(!Array.isArray(profiles)||!await current())return 'paused';
   const list=[...new Map(profiles.filter(s=>typeof s?.id==='string'&&s.id&&typeof s.name==='string'&&s.name.trim()).map(s=>[s.id,s])).values()].sort((a,b)=>a.id.localeCompare(b.id));
   if(!list.length)return 'idle';
   const shop=list[index%list.length];index=(index+1)%list.length;
   // Do not let a failed or interrupted recovery count as successful.
   if(!recovered.has(shop.id)){
    await recover(shop.id);
    if(!await current())return 'paused';
    recovered.add(shop.id);
   }
   // One bounded synchronization pass. An unresolved withdrawal pauses all
   // sending under this owner, including for other customers.
   const state=await syncRevocations(context,allowed);
   if(!['idle','synchronized'].includes(state)||!await current())return 'deferred';
   const noPending=async()=>await current()&&(await context.guard.pendingRevocations(context.binding.ownerId,1)).length===0&&await current();
   if(!await noPending())return 'deferred';
   const guard={
    authorizeConsent:async j=>await noPending()&&await context.guard.authorizeConsent(j)===true&&await noPending(),
    reserve:async j=>await noPending()&&await context.guard.reserve(j)===true
   };
   return await run({context,shop,guard,allowed});
  }catch{return 'deferred';}finally{busy=false;}
 };
}
