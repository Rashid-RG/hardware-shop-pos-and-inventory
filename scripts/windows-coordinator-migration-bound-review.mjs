// Observation adapter only; callers must independently perform original/candidate review.
import {reviewRegisteredSupport,reviewRegisteredMigrationOffer} from './windows-coordinator-support-review.mjs';
import {bindMigrationObservations} from './windows-coordinator-migration-binding.mjs';
try{
 if(process.argv.length!==4)throw Error('Exact support path and reviewed observations required.');
 const [directory,raw]=process.argv.slice(2);
 const {base,candidate}=JSON.parse(raw);
 const support=await reviewRegisteredSupport(directory);
 const offer=await reviewRegisteredMigrationOffer();
 const observation=bindMigrationObservations({base,support,candidate,offer});
 const again=await reviewRegisteredSupport(directory);
 if(JSON.stringify(again)!==JSON.stringify(support))throw Error('Support observation changed.');
 console.log(JSON.stringify(observation));
}catch(error){console.error('Migration observation blocked: '+error.message);process.exitCode=1;}
