import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../scripts/'+name,import.meta.url),'utf8');
test('offline media never selects online prerequisite fallback',()=>{
 const setup=read('setup-wizard.ps1'), prereq=read('windows-prerequisites.ps1'), stage=read('windows-setup-stage.ps1');
 assert.match(setup,/\$hasOfflineNpm -ne \$hasOfflinePostgres/);
 assert.match(setup,/\$script:arsOfflineOnly=\$offlineEdition/);
 assert.match(setup,/elseif \(\$script:arsOfflineOnly\) \{\s+throw 'Offline setup needs Microsoft WebView2/);
 assert.match(prereq,/\$script:arsOfflineOnly -and .*offlineNode.*offlineDocker/);
 assert.match(stage,/\$script:arsOfflineOnly -and \$stage -in @\('prerequisite-node','prerequisite-docker','prerequisite-webview'\)/);
 assert.match(stage,/npm\.cmd ci --include=dev --offline --no-audit --no-fund/);
 assert.match(stage,/--pull never/);
});
test('internal offline packaging includes checked standalone WebView2 media and retains local authorization',()=>{
 const packaging=read('package-windows-supervisor.ps1'), wrapper=read('package-windows-internal-offline.ps1'),webview=read('windows-offline-webview.ps1');
 assert.match(wrapper,/-InternalWebViewPayload \$WebViewPayload/);
 assert.match(packaging,/Get-ArsOfflineWebViewInstaller \$InternalWebViewPayload/);
 assert.match(packaging,/Get-ArsOfflineWebViewInstaller \$temp/);
 assert.match(packaging,/\$runtimeFiles\+=@\(.*webview2-standalone-windows-x64\.exe.*webview2-standalone-windows-x64\.sha256/);
 assert.match(webview,/Get-AuthenticodeSignature/);
 assert.match(webview,/Microsoft Corporation/);
 assert.match(webview,/Length -lt 40MB/);
 assert.match(webview,/Get-FileHash/);
 assert.match(wrapper,/ConfirmAuthorizedInternalUse/);
});
