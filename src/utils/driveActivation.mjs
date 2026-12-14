// Only called after explicit owner consent. No retries on ambiguous writes.
export async function activateDaily(token,request){
 if(!token)throw Error('Sign in first');
 async function call(route,body){
  const response=await request('/api/backup/'+route,{cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
  if(!response.ok)throw Error('Drive request failed');
  const data=await response.json();
  if(body&&data.success!==true)throw Error('Unconfirmed operation');
  return data;
 }
 async function check(scheduled,verified){
  const s=await call('cloud-readiness');
  if(s.checked!==true||s.installed!==true||s.ready!==true||s.configured!==true||s.recoveryOnly!==false||s.scheduleAvailable!==true||s.schedulePolicy!=='rolling-daily'||s.scheduled!==scheduled||(verified&&s.firstVerified!==true))throw Error('Drive setup not verified');
 }
 await check(false,false);
 await call('cloud-run',{});
 await check(false,true);
 await call('cloud-schedule',{confirmation:'ENABLE DAILY BACKUP'});
 await check(true,true);
}
