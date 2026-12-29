import {verifyRoot} from './verify.mjs';
import {execFileSync} from 'node:child_process';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
let step='DELL-CHECK';
try{
 console.log('Dell TEST | Cloud account interruption | 1.1.12');
 console.log('Keep Docker running. No update, forced shutdown, transaction replay or live restore.');
 const env=verifyRoot();
 step='SESSION';
 console.log('Checking protected shutdown. If prompted, review the ARS stop request. Do not force-close ARS.');
 env.stop();
 step='OWNER-WINDOW';
 console.log('Protected shutdown receipt found. Continue only in the owner window. Keep ARS closed.');
 const ui=join(dirname(fileURLToPath(import.meta.url)),'Review.ps1');
 execFileSync(env.ps,['-NoLogo','-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',ui],{cwd:env.project,stdio:['ignore','inherit','ignore']});
 console.log('Follow the result in the owner window. Closing the window by itself does not confirm recovery.');
}catch(e){console.log('STOP - '+(e.reviewCode||step));process.exitCode=1;}
