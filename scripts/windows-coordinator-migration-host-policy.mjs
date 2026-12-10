// Pure request and argument policy. These values do not grant execution.
import {win32} from 'node:path';
export function migrationReviewWorkerArguments({original,toolkitDigest}={}){
 if(typeof original!=='string'||!/^[A-Za-z]:\\/.test(original)||win32.normalize(original)!==original||typeof toolkitDigest!=='string'||!/^[a-f0-9]{64}$/.test(toolkitDigest))throw Error('Bound migration worker arguments required.');
 return ['-MigrationReviewOnly','-RegisteredOriginalProject',original,'-MigrationToolkitDigest',toolkitDigest];
}
export function assertMigrationReviewRequest(action,args){
 if(!['assert-mutex','assert-service','database-identity','release-review','compatibility-images'].includes(action))throw Error('Migration review cannot mutate lifecycle.');
 if(action==='compatibility-images'&&args?.prepare!==false)throw Error('Migration review cannot prepare images.');
 return true;
}
