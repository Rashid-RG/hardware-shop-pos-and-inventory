// Invoked by the native read-only recovery reviewer under its mutex.
import {reviewRegisteredSupport} from './windows-coordinator-support-review.mjs';
import {authenticateRetainedMigration} from './windows-coordinator-migration-recovery-auth.mjs';
try{
 if(process.argv.length!==4)throw Error('Exact retained recovery observations required.');
 const [directory,raw]=process.argv.slice(2),evidence=JSON.parse(raw);
 const support=await reviewRegisteredSupport(directory);
 const result=authenticateRetainedMigration({...evidence,support});
 if(JSON.stringify(await reviewRegisteredSupport(directory))!==JSON.stringify(support))throw Error('Recovery support changed.');
 console.log(JSON.stringify(result));
}catch(error){console.error('Migration recovery toolkit review blocked: '+error.message);process.exitCode=1;}
