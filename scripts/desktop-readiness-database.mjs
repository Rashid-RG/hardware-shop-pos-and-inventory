// A registered desktop health poll must not open a business transaction.
// The dedicated writer's ownership query already proves a live DB session.
// Other server modes retain the existing fenced pool reachability check.
export async function verifyReadinessDatabase({registeredDesktop,verifyWriter,probePool}){
 if(typeof verifyWriter!=='function'||typeof probePool!=='function')throw Error('Invalid readiness checks.');
 if(await verifyWriter()!==true)throw Error('Writer readiness unavailable.');
 if(!registeredDesktop){
  await probePool();
  if(await verifyWriter()!==true)throw Error('Writer readiness unavailable.');
 }
}
