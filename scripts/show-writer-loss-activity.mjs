import {readWriterLossObservation} from './writer-loss-activity-observation.mjs';
import {isAbsolute} from 'node:path';
if(process.platform!=='win32'||process.argv.length!==3||!isAbsolute(process.argv[2]))process.exitCode=1;
else console.log(JSON.stringify(readWriterLossObservation(process.argv[2])));
