// Read-only graphical recovery closure status.
import {inspectWriterLossClosure} from './writer-loss-closure.mjs';
if(process.argv.length!==3){console.error('Expected registered runtime.');process.exitCode=1;}
else console.log(JSON.stringify(inspectWriterLossClosure(process.argv[2])));
