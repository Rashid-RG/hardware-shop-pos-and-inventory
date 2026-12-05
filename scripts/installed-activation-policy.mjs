// Windows acceptance candidate. Native install and recovery still perform their
// independent service, release, database and mutex checks on every invocation.
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';

function registeredWindowsHost(){
 if(process.platform !== 'win32') return false;
 const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
 try {
  return inspectWindowsPermanentRegistration(installedStartupLocations(), project).mode === 'permanent';
 } catch {
  return false;
 }
}

export const installedActivationEnabled = registeredWindowsHost();
export const installedActivationBlocker = installedActivationEnabled ? null :
 'Windows acceptance requires the registered native installation and permanent runtime.';
