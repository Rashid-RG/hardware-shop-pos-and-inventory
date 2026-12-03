import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=n=>readFileSync(new URL('../scripts/'+n,import.meta.url),'utf8');
test('native desktop close uses the bound server identity and authenticated shutdown helper',()=>{
 const host=read('windows-desktop-host.cs'),window=read('windows-desktop-window.ps1'),start=read('start-local.ps1'),stop=read('stop-local.ps1');
 assert.match(start,/Open-ArsDesktopWindow \$owner\.Id \$existing\.startedUtc/);
 assert.match(start,/Open-ArsDesktopWindow \$process\.Id \$record\.startedUtc/);
 assert.match(window,/-ArgumentList @\(\[string\]\$ServerPid,\$StartedUtc\)/);
 const native=read('windows-native-desktop-shutdown.cs');
 assert.match(host,/ArsNativeShutdown\.Close\(project, local, serverPid, startedTicks\)/);
 assert.match(native,/GetNamedPipeServerProcessId\(pipe.SafePipeHandle,out pipePid\)/);
 assert.match(native,/process.StartTime.ToUniversalTime\(\).Ticks!=expectedTicks/);
 assert.match(native,/Field\(record,"startedUtc"\)!=expectedTicks/);
 assert.match(native,/ProtectedData.Unprotect\(cipher,null,DataProtectionScope.CurrentUser\)/);
 assert.ok(native.indexOf('process.Handle==IntPtr.Zero')<native.indexOf('pipe.Connect(3000)'));
 assert.match(native,/reply.Result!="SHUTDOWN_REQUESTED"/);
 assert.ok(native.indexOf('process.WaitForExit(120000)||process.ExitCode!=0')<native.indexOf('File.Move(recordPath'));
 assert.ok(native.indexOf('AssertNoListener();')<native.indexOf('File.Move(recordPath'));
 assert.doesNotMatch(native,/Process.Start|\.Kill\(|File.Delete/);
 assert.doesNotMatch(host,/stop-local\.ps1|powershell\.exe/);
 assert.match(host,/CloseReason\.WindowsShutDown/);
 assert.match(host,/if \(popup \|\| shutdownComplete \|\| e\.Cancel\) return/);
 assert.match(host,/if \(!owns\) return 0/);
 assert.match(stop,/\$record\.pid -ne \$ExpectedPid -or \$record\.startedUtc -cne \$ExpectedStartedUtc/);
 assert.match(stop,/NamedPipeClientStream/);
 assert.match(stop,/SHUTDOWN_REQUESTED/);
 assert.ok(stop.indexOf('if ($process.ExitCode -ne 0)')<stop.indexOf('[IO.File]::Move($recordPath,$archive)'));
 assert.match(start,/Previous desktop control record exists/);
 assert.doesNotMatch(host,/\.Kill\(/);
});

test('shutdown retains a live Windows process handle before requesting exit',()=>{
 const stop=read('stop-local.ps1');
 assert.match(stop,/\$process\.Handle -eq \[IntPtr\]::Zero -or \$process\.HasExited/);
 assert.ok(stop.indexOf('$process.Handle')<stop.indexOf('$pipe.Connect(3000)'));
 assert.ok(stop.indexOf('$process.WaitForExit(120000)')<stop.indexOf('if ($process.ExitCode -ne 0)'));
});
