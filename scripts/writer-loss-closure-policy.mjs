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

// TEST 1.1.7. Windows run 52031547094 verified replacement of both
// sessions, retained balances, exact duplicate handling and a new sale.
// This entry still requires a matched idle baseline, protected re-read,
// exclusive replacement writer and guardian. No interrupted-write release.
export const liveFullOutageWriterTransferEnabled=true;
export function allowLiveFullOutageWriterTransfer(runtime){
 return liveFullOutageWriterTransferEnabled&&allowLiveIdleOperationalPublication(runtime);
}
