// Only repeated transport/watchdog reports of the same already-retained
// idle incident can be coalesced. Commit and startup failures are distinct.
export function idleWriterLossOrigin(origin){
 return origin==='transport'||origin==='heartbeat';
}
export function isDuplicateIdleWriterLoss({origin,incident,client,epoch,healthy,interrupted,assertCurrent}){
 if(!idleWriterLossOrigin(origin)||healthy!==false||interrupted!==true||!incident||incident.primary!==client||incident.epoch!==epoch||typeof assertCurrent!=='function')return false;
 try{return assertCurrent(incident)===true;}catch{return false;}
}
