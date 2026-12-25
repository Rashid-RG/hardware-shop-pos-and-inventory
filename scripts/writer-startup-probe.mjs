// A single bounded same-session read. Startup never gets a replacement writer
// or permission to commit without an affirmative ownership result.
export function writerCommitReadDeadlineMs(managedStartup){
 return managedStartup===true?20000:5000;
}
export function classifyWriterFailure(error){
 if(error?.message==='Wake background deadline')return 'background-settlement-expired';
 if(error?.message==='Wake background unverified')return 'background-settlement-unverified';
 if(error?.message==='Writer lock absent')return 'writer-lock-absent';
 if(error?.message==='Wake stale reply')return 'writer-reply-stale';
 if(error?.message==='Writer heartbeat ownership not verified.')return 'ownership-unverified';
 if(error?.message==='Query read timeout')return 'query-read-timeout';
 if(error?.message==='Writer ownership denied')return 'ownership-unverified';
 if(['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','ENETDOWN','ENETUNREACH','EHOSTUNREACH','57P01','57P02','57P03','08000','08003','08006'].includes(error?.code))return 'transport-or-server-unavailable';
 if(error?.message==='Dedicated writer session ended.')return 'session-ended';
 return 'unclassified';
}
