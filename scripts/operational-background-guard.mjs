// Side-effecting background operations must not run during recovery readiness.
export function operationalBackgroundAllowed({recoveryBusinessAllowed,nativeCoordinator,shutdownRequested,databaseWriteHealthy,writerHeartbeatRetrying}){
 if(nativeCoordinator||shutdownRequested||databaseWriteHealthy!==true||writerHeartbeatRetrying||typeof recoveryBusinessAllowed!=='function')return false;
 try{return recoveryBusinessAllowed()===true;}catch{return false;}
}
export async function runOperationalStages(allowed,stages){
 for(const stage of stages){
  if(allowed()!==true)return false;
  await stage();
 }
 return true;
}
