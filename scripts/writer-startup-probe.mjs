// A single bounded same-session read. Startup never gets a replacement writer
// or permission to commit without an affirmative ownership result.
export function writerCommitReadDeadlineMs(managedStartup){
 return managedStartup===true?20000:5000;
}
export function classifyWriterFailure(error){
 if(error?.message==='Query read timeout')return 'query-read-timeout';
 if(error?.message==='Writer ownership denied')return 'ownership-unverified';
 if(['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','ENETDOWN','ENETUNREACH','EHOSTUNREACH','57P01','57P02','57P03','08000','08003','08006'].includes(error?.code))return 'transport-or-server-unavailable';
 if(error?.message==='Dedicated writer session ended.')return 'session-ended';
 return 'unclassified';
}
