import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=n=>readFileSync(new URL('../scripts/'+n,import.meta.url),'utf8');
test('original-anchored alternate coordinator is restricted to diagnostic review',()=>{
 const s=source('installed-coordinator-entry.mjs');
 assert.match(s,/return runCoordinator\(options\)/);
 assert.match(s,/return runCoordinator\(\{candidateVersion,onProgress,reviewOnly:true\},true\)/);
 assert.match(s,/originalAnchoredReview&&\(loc.platform!=='win32'\|\|!reviewOnly\|\|recovering\)/);
 assert.match(s,/const toolProject=initialOriginal\?\.originalProject\?\?executingProject/);
 assert.match(s,/createWindowsNativeHost\(\{loc,toolProject\}\)/);
 assert.match(s,/roots.registrationDigest!==initialOriginal.registrationDigest/);
 assert.match(s,/latest.registrationDigest!==roots.registrationDigest/);
 assert.match(s,/if\(!reviewOnly&&!installedActivationEnabled\)/);
 const d=source('windows-original-anchored-preflight.mjs');
 assert.match(d,/runOriginalAnchoredPreflight\(\{candidateVersion,onProgress/);
 assert.doesNotMatch(d,/executeActivationCommand\(|orchestrateInstalledUpdate\(|--install|--recover/);
});
test('support diagnostic verifies signed protected toolkit and original before fixed entry invocation',()=>{
 const s=source('review-windows-original-anchored-update.ps1');
 const review=s.indexOf('review-windows-protected-toolkit.ps1'),original=s.indexOf('Review-ArsInstallationIdentity $original $state'),launch=s.indexOf('& $node $entry $CandidateVersion');
 assert.ok(review>=0&&original>review&&launch>original);
 assert.match(s,/Assert-ArsNonElevatedToolkitCaller/);
 assert.match(s,/Get-ArsRegisteredPermanentRuntime \$original \$state/);
 assert.match(s,/Get-ArsProtectedToolkitAncestorObservation \$root/);
 assert.match(s,/NODE_OPTIONS','NODE_PATH','ARS_RUNTIME_ROOT/);
 assert.doesNotMatch(s,/Remove-Item|Move-Item|Stop-Process|Set-Content/);
});
