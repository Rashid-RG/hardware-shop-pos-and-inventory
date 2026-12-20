import {join,basename} from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';

export const driveScope='drive.file';
export function checkBackupFolders(dirs,recoveryOnly){
 const matches=dirs.split(/\r?\n/).filter(n=>n.trim().replace(/\/$/,'').toLowerCase()==='ars-backups');
 if(matches.length!==(recoveryOnly?1:0))throw Error('Existing backup folder requires the original account, Google client and keys.');
}
export function clientFields(drive){
 const id=drive?.client_id, secret=drive?.client_secret;
 if(typeof id!=='string'||!/^\d{1,24}-[A-Za-z0-9_-]{8,150}\.apps\.googleusercontent\.com$/.test(id)||
    typeof secret!=='string'||!/^[A-Za-z0-9_-]{16,200}$/.test(secret))throw Error('Google Desktop client required.');
 return 'client_id = '+id+'\nclient_secret = '+secret+'\n';
}
export async function checkClient(run,project,stage,signal){
 const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 await run(ps,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(project,'scripts','windows-drive-oauth.ps1'),
  '-Action',...(stage?['Stage','-StageName',basename(stage)]:['Check'])],undefined,30000,signal);
}
// Work only inside the protected temporary directory. Never pass OAuth credentials on the command line.
export async function authorizeClient(run,exe,file,scope,signal,original){
 if(scope!==driveScope)throw Error('Invalid access scope.');
 const header='[ars-drive]\ntype = drive\n';
 if(original)await writeFile(file,header+clientFields(original),{flag:'wx',mode:0o600});
 const seed=await readFile(file,'utf8');
 const match=/^\[ars-drive\]\ntype = drive\nclient_id = ([^\n]+)\nclient_secret = ([^\n]+)\n$/.exec(seed);
 if(!match||seed!==header+clientFields({client_id:match[1],client_secret:match[2]}))throw Error('Invalid client configuration.');
 await run(exe,['--config',file,'config','update','ars-drive','scope',scope,'config_is_local','true','config_change_team_drive','false','--no-output'],undefined,300000,signal);
 const data=JSON.parse(await run(exe,['--config',file,'config','dump'],undefined,30000,signal));
 const drive=data?.['ars-drive'];
 if(drive?.type!=='drive'||drive.scope!==scope||header+clientFields(drive)!==seed)throw Error('Google Desktop client changed.');
 let token;
 try{token=JSON.parse(drive.token);}catch{throw Error('Google authorization incomplete.');}
 if(!token?.access_token||!token.refresh_token)throw Error('Google authorization incomplete.');
 return data;
}
