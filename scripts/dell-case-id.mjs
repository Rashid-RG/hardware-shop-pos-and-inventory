// Offline. No sign-in, requests, file writes, database connections or restart.
import {loadDellCase} from './dell-owner-case.mjs';
loadDellCase().then(({selector})=>console.log('CASE-ID '+selector)).catch(e=>{
 console.log('STOP '+(/^[A-Z-]{2,30}$/.test(e.reviewCode)?e.reviewCode:'LOCAL-CHECK'));
 process.exitCode=1;
});
