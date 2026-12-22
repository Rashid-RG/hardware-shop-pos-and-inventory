// One dedicated database per deployment. Neither TEST nor a different service
// can satisfy this check. Never initialize or repair a binding in a request.
export function configured(env,role){
 try{
  const url=new URL(env.PUBLIC_ORIGIN);
  return env.SERVICE_ROLE===role && env.PRODUCTION_ENABLED==='true' &&
   url.origin===env.PUBLIC_ORIGIN && url.protocol==='https:' && !url.port &&
   /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname) &&
   !url.hostname.endsWith('.workers.dev') &&
   /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(env.SERVICE_ID||'') &&
   !!env.DB?.prepare;
 }catch{return false;}
}
export async function bound(env,role){
 if(!configured(env,role))return false;
 try{
  const row=await env.DB.prepare('SELECT 1 AS ready FROM ars_production_binding WHERE slot=1 AND service=? AND origin=? AND service_id=? AND enabled=1')
   .bind(role,env.PUBLIC_ORIGIN,env.SERVICE_ID).first();
  return row?.ready===1;
 }catch{return false;}
}
export const unavailable=()=>Response.json({error:'Unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
