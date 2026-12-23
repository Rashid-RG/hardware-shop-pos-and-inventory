// Side-effecting background operations must not run during recovery readiness.
export function operationalBackgroundAllowed({recoveryBusinessAllowed,nativeCoordinator,shutdownRequested,databaseWriteHealthy,writerHeartbeatRetrying}){
 if(nativeCoordinator||shutdownRequested||databaseWriteHealthy!==true||writerHeartbeatRetrying||typeof recoveryBusinessAllowed!=='function')return false;
 try{return recoveryBusinessAllowed()===true;}catch{return false;}
}
export async function runOperationalStages(allowed,stages,foregroundQuiet=()=>true){
 for(const stage of stages){
  // Finish the admitted stage. Defer the next one to a later cycle if
  // checkout, backup or a writer check started during the previous await.
  if(foregroundQuiet()!==true||allowed()!==true)return false;
  await stage();
 }
 return true;
}

// Only the managed Windows desktop gets the foreground-first scheduler.
// Never cancel admitted work; this guard applies before a new cycle starts.
export const DESKTOP_BACKGROUND_INITIAL_DELAY_MS=15000;
export function desktopBackgroundCycleAllowed({registeredDesktop,pendingMutationRequests,manualBackupRunning,poolTotalCount,poolIdleCount,poolWaitingCount}){
 if(registeredDesktop!==true)return true;
 const counts=[pendingMutationRequests,poolTotalCount,poolIdleCount,poolWaitingCount];
 if(counts.some(n=>!Number.isSafeInteger(n)||n<0)||poolIdleCount>poolTotalCount)return false;
 return pendingMutationRequests===0&&manualBackupRunning===false&&poolWaitingCount===0&&poolTotalCount===poolIdleCount;
}
