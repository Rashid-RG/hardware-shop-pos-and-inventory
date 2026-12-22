// One dedicated database per deployment. Neither TEST nor a different service
// can satisfy this check. Never initialize or repair a binding in a request.
export function serviceName(role){
 if(!['customer-invoices','account-recovery'].includes(role))throw Error('Unknown service role');
 return 'ars-'+role+'-production';
}
export function workersOrigin(role,subdomain){
 if(typeof subdomain!=='string'||!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain))
  throw Error('Expected a single Cloudflare account subdomain label');
 return 'https://'+serviceName(role)+'.'+subdomain+'.workers.dev';
}
export function configured(env,role){
 try{
  const url=new URL(env.PUBLIC_ORIGIN);
  return env.SERVICE_ROLE===role && env.PRODUCTION_ENABLED==='true' &&
   url.origin===env.PUBLIC_ORIGIN && url.protocol==='https:' && !url.port &&
   /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname) &&
   (env.WORKERS_SUBDOMAIN===undefined
    ? url.hostname!=='workers.dev'&&!url.hostname.endsWith('.workers.dev')
    : url.origin===workersOrigin(role,env.WORKERS_SUBDOMAIN)) &&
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
