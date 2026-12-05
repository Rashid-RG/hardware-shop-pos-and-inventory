import {inspectDesktopStartupIncident} from './desktop-startup-incident.mjs';
try{
 if(process.platform!=='win32'||process.argv.length!==4)throw Error('Windows desktop only.');
 const r=await inspectDesktopStartupIncident(process.argv[2],Number(process.argv[3]));
 if(!r)throw Error('No matching incident.');
 console.log(JSON.stringify(r));
}catch{process.exitCode=1;}
