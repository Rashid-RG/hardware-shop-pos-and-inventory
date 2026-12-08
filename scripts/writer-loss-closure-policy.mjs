import {isRegisteredLocalWindowsIdleScope} from './windows-live-idle-publication-scope.mjs';
// No environment or UI override. Enable only after native recovery acceptance.
export const writerLossClosureEnabled=false;
export const writerLossClosureBlocker='Live writer-loss closure awaits native recovery and independent authorization acceptance.';

// Separate gate: a prepared review is not permission to launch or release billing.
export const interruptedReadinessLaunchEnabled=false;

// Requires actual native acceptance and full integrity review before a release can enable it.
export const interruptedOperationalReleaseEnabled=false;

// Native same-process recovery and actual interrupted publication passed in
// focused Windows acceptance 48045678881. Only that narrow case is enabled.
export const liveIdleOperationalPublicationEnabled=true;
export function allowLiveIdleOperationalPublication(runtime){
 return liveIdleOperationalPublicationEnabled&&isRegisteredLocalWindowsIdleScope({platform:process.platform,localAppData:process.env.LOCALAPPDATA,runtime,databaseUrl:process.env.DATABASE_URL});
}

// Full outage loses the original witness. Do not reuse the enabled
// surviving-guardian policy. Native end-to-end billing acceptance required.
export const liveFullOutageWriterTransferEnabled=false;
export function allowLiveFullOutageWriterTransfer(runtime){
 return liveFullOutageWriterTransferEnabled&&allowLiveIdleOperationalPublication(runtime);
}
