// Read-only graphical recovery closure status.
import {inspectWriterLossClosure,inspectInterruptedWriterRestart} from './writer-loss-closure.mjs';
if(process.argv.length!==3){console.error('Expected registered runtime.');process.exitCode=1;}
else {
 const restart=inspectInterruptedWriterRestart(process.argv[2]);
 console.log(JSON.stringify(restart.state==='no-restart-pending'?inspectWriterLossClosure(process.argv[2]):restart));
}
