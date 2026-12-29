// Exact Dell TEST v1.1.12 (6bb669c). Use the installed Windows verifier
// before loading installed modules. No installation or feed changes.
import fs from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {createPublicKey,createHash,verify} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readCaseFile,readCloudEvidence} from './incident.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const equal=(x,y)=>typeof x==='string'&&typeof y==='string'&&x.toLowerCase()===y.toLowerCase();
const assert=(ok,reviewCode)=>{if(!ok)throw Object.assign(Error('Check stopped.'),{reviewCode});};
const json=p=>JSON.parse(readCaseFile(p).raw.toString('utf8').replace(/^\uFEFF/,''));
function directory(p){
 assert(/^[a-z]:\\/i.test(p)&&!p.slice(2).includes(':')&&equal(p,resolve(p)),'PATH');
 for(let part=p;dirname(part)!==part;part=dirname(part)){
  const s=fs.lstatSync(part);
  assert(s.isDirectory()&&!s.isSymbolicLink()&&equal(fs.realpathSync.native(part),part),'PATH');
 }
 return p;
}
const pins={
 "backup-local-postgres.ps1": "60962e9d49f7f4bcd8a797be4bac224d3b9e25f604a60e5fc41352881ddb99f9",
 "build-windows-desktop-host.ps1": "75ae29670058c2f760a2d19f17ad64731f41e46a5c4469fc459f1992c3c8ffe4",
 "build-windows-overlay.ps1": "b63a154a4dbc55569180720920e3ffde9c09ed7b40bd2d0ec3503ffccc3cb2c0",
 "cancel-windows-maintenance.ps1": "ce4465eda8ec32483d470818232d609fbd5af276119bc2d9bcc180e755db6e81",
 "collect-windows-offline-docker.ps1": "17bed1dcc9cd458951bde17206ec1ed941e85cbf97901ce19fb6dc09ce77c77f",
 "commit-windows-runtime-migration.ps1": "e24cba1cf047e228e99620828a08dbf0389673289937d49a66009c5f14946cb2",
 "configure-windows-startup.ps1": "2d2ad3e84915fb65bce87fcf637b4dccf86dcfeef09dc1a079fc16c30139fb71",
 "db-data.ps1": "f849eeff134e359780a507e8a528561052ed56cb9f509ec10c55a0f8e746f5db",
 "db-migrate-normalized.ps1": "832e950996336c98a0caa63c5e0ea015cf1c903fdccbe94b4bc6ae3b5e94c0fa",
 "db-migrate-product-image.ps1": "ffe194161fc814fcdf22a07874005bd6ae981d0b4d3c66e4eb93152e09d65aac",
 "db-shell.ps1": "3da5a8f58eb88a750c8e8d47b55aad1a6ea4fe0b46dd4aea018cddf85b138d5b",
 "db-tables.ps1": "2eec89cfd11fe9962c35754d461d094ad570473345f147f532bae95073984145",
 "expand-windows-release.ps1": "f4811d9cf83f55c2b3b6a59e40db2f534bd719753ef6d3ad81de14cad37ee58f",
 "export-windows-update-native.ps1": "1b6fdcb9d43e95a63814f4b1da25eaec8270c12356608aefed5d24551da66645",
 "inspect-windows-archive-uploads.ps1": "c32f3336d2d0af099539a8f28051e0e6c53199ce1d5d683a35947fd0b283dd95",
 "inspect-windows-backup-schedule.ps1": "a62afcf4bd702caec5f6590edf05491d5da567c4bbfd6c7c0b72e1b620cb30a4",
 "inspect-windows-release.ps1": "e5ee8c418fb10b960a59913515d3ba72a2d18ac4a527bf93e3175b3f74c76496",
 "install-backup-task.ps1": "02c19c027422e7817abb13ee6567248a4a045a4964a0a2af104f47cdbebde3b0",
 "install-drive-backup.ps1": "ce81fcb150a23200ee017fe4987e8b7753f77e451e9447181b08a4b5d7781e8b",
 "install-hosted-shortcut.ps1": "980d494b1a40cb642ffb6c1d458114359e9c8d2051175583c63df07b61b2f64a",
 "install-windows-launcher-preview-shortcut.ps1": "ab9f91a12053cc6d4c4775898fbae4719a7860a10ceadc7a01a77ba628550fb7",
 "install-windows-recovery-shortcut.ps1": "b2a233855d85b277290ace6b971106c888dd868695f4565c322be52024eda768",
 "measure-windows-prepared-integrity.ps1": "071ecdb07d95fd829db65f1fc648b6844af5ec5b82e5e420217542c1687831af",
 "observe-windows-original-running.ps1": "bbe0a0904f7d02df8c18928f7ef2a619cbd6c019d12fb50731aacfe721b9f4be",
 "open-windows-registered-maintenance.ps1": "0e56ca2ecef5480dea1534a1f0daadd17903f25778bdd84370594201999b6457",
 "package-windows-internal-offline.ps1": "85956f8eea6d1d65ce13ce3d1920e1af6f0a94220292b4693568f50fcf55c8b3",
 "package-windows-supervisor.ps1": "a673a5f4e06e573f773cad946a2d064b8d2c0caa0c0c1d24c8b7c177b28040fc",
 "plan-windows-runtime-activation.ps1": "2e682cd3877a924f1e27eb436c1daceff5496f0c7962cbedb07fd5508b8709c7",
 "plan-windows-runtime-integration.ps1": "2d0a6115223eee80174113eced21f3696a7dfdfe7d5d362b6f31d4bfcd21d065",
 "plan-windows-stable-backup-schedule.ps1": "cda712dd11fbcaefda14b4faefe404d5e7aab6a70283ac1971f4f18cf97e68b2",
 "plan-windows-stable-startup.ps1": "61ec03f7ad9f729c8d4435a801ca31f5d155f45a4372526a721fec6b1aa9bf9f",
 "plan-windows-update-switch.ps1": "4e9dea9195a84a297d5d33f44b24736f2df08f0ad8ef7cae07d19537dc6b82dd",
 "prepare-windows-backup-schedule.ps1": "37185f67b953b1521d40de77388876938f783a0db1c486a9d4a0364458253dd7",
 "prepare-windows-cloud-rollback.ps1": "3372668f05e1ffd1ca4c9cd8c2c42c0fe4c5c48c6a5d1bd384755267a29e9c01",
 "prepare-windows-final-backup.ps1": "dac8fe1b79e4873f1cb8258ae58790fb759c17f11c7fa27233a8d4deec6a72db",
 "prepare-windows-protected-transaction.ps1": "88480a3cdd70af0e5b9c0e34bfa94db6943c338a1b595e268d3697caa6192b22",
 "prepare-windows-runtime-activation.ps1": "57e4c9b142af1fa6eb0138664a1054c3b28514aeecd3b717e16612a29b870aac",
 "prepare-windows-runtime-storage.ps1": "7a3c4e16d7b313a5406ce5299a34474cd87b2d8d6da9e17da4aa3b1871968bcb",
 "prepare-windows-stable-launcher.ps1": "052efdcb4dc817d82f4b5a904df930c1e6e7e44a43d88e4b1ab9a024b24b171b",
 "prepare-windows-startup-migration.ps1": "777f56fae051b776321be9d89c6f97fda1b58db4339f98e22e9f80904f66b3f5",
 "prepare-windows-switch-intent.ps1": "ec4b4b33861088b97a3f14350e491b8049130f408e358646ca0eed0efe64d0ba",
 "prepare-windows-update-backup.ps1": "e722016cf8c0120094627f95a1248b1c4190efc69b5ac5463d31cca612bd9f6d",
 "prepare-windows-update-batch.ps1": "fa452333a6fdf6d6a3d6f57067a4014195c9c98d4da07733bd76e7d6cb878ab6",
 "preview-windows-docker-binding.ps1": "a8a2cb0c58d1bd483547d2361907cc87da88467ceec7df92b04211dc26ebfa3f",
 "preview-windows-stable-backup.ps1": "211dffc6047d68d23a34f2bbfb7138df393e4c2956c15054a646f2018bb5c00c",
 "preview-windows-stable-launcher.ps1": "79c1b3cc1203f92bfb73591cdb47478eacca86a63a19d52c1bce83cc7125307a",
 "recover-local-admin.ps1": "dc1412879f713bd81596654a014fb53964b448b0f434772b043338f409efd6f8",
 "register-windows-disabled-backup-task.ps1": "fb23073803fcbdfabdc5b5ba9090723b310be5db5a5eae8d29993f66bee95fad",
 "rehearse-windows-docker-maintenance-recovery.ps1": "e130954a6ee022660ad32e3e25200892936c20a460dacbdcb1eaa9dc61a2a431",
 "rehearse-windows-handoff-pointer.ps1": "baeb64597a5f8e6a4285f594c4433905b666c5fe90bbdb0c4763a0197b28f930",
 "rehearse-windows-runtime-pointer.ps1": "451184c29207123c40c721f8a1b9ae3cb67af89ea127baa9b057315a4f181b60",
 "rehearse-windows-switch-journal.ps1": "51b4265e20c30597fd33a03c1a90a4966f13eb0631ebbeed51b9315755d0aa04",
 "rehearse-windows-update-container.ps1": "2c3b58afc47b21fea65220562e0f9542298192fd7109b22459b847bf7667c6ee",
 "rehearse-windows-update-restore.ps1": "b0ecc08b831ed7f756f2d90dc09dac18cc0f26b7675c0b33e3076710a78ba469",
 "resolve-windows-backup-directory.ps1": "698b25b57709ca548906195fa9f17f5e22bccbd25500de88491f9455e3dba9bc",
 "restore-local-postgres-test.ps1": "a760c65f936cbce718f969f22a5170bc0e666bbb8a6e32ab83db6b24c96c3abb",
 "review-windows-coordinator-migration-base.ps1": "24dbb22aea4d7df0491c767172d873f6a17d2d2f97721910df17f4256e647b6d",
 "review-windows-coordinator-migration-candidate.ps1": "57ba67816d5028b1e34b91491ed701c16a02cc0a3032612a037661f53c229b40",
 "review-windows-coordinator-migration-recovery.ps1": "f5f6a85a48d5d8ebd759ee56980fcacf0a2c7540adc7ea9bae4e011b658735b4",
 "review-windows-installed-release.ps1": "82af37c2a8b0ee0217de98fcd4bf4286c50a60f989f93985830efbf03ea87408",
 "review-windows-recovery-bootstrap.ps1": "eb00df211f1001a0ef07e6d8b8c4634e702242a612beacffb2dcbffd0c0dd769",
 "review-windows-runtime-backup-schedules.ps1": "218060196b191f81a0b97c29b4e6c77708443fc9d7d3000c76c5fe5230f81259",
 "run-windows-trusted-incident-restore.ps1": "9f74f29ca7440e43448cf90bc255867e02c1f6d7c3efcba0b28ad954685590af",
 "setup-windows.ps1": "a058566aab078a9c1ef662430cd400cb5bb24c5a22351b50b8cc9ad4cd698eb4",
 "setup-wizard.ps1": "d7f3d3e53308e3aa173545d13dc48dba4caa18d8dfc774b198ceaaaa2c4e44dc",
 "show-windows-activation-review.ps1": "59772935ff1a67a23f782ce8fac2dc454d2f50d44144099f674ea75ac066d512",
 "show-windows-backup-schedule.ps1": "1f1791b0e9a45202a857d472bccdab88f96e563b6cc1be1fa6c7fbff38755f27",
 "show-windows-final-backup.ps1": "12921e1f2d50b74ca386f84e8cfab4e6fbdb5dbdb11a8508b437e8349ff424d7",
 "show-windows-installed-recovery-review.ps1": "94744890ba9bb345d1082247429578a77c2cbe9bf661791c7db07b9c42307202",
 "show-windows-installed-recovery.ps1": "f3ca9855e048f3922341668fe77215fa34145f8d3139354ed21a1f26ba75076c",
 "show-windows-installed-update.ps1": "d4ca2e6cbeb05f611af543fa86b5374540951be1e96e2e2e95693f105380db77",
 "show-windows-launcher-preview.ps1": "39e506b60fb5f0adfc9ad2535f4e7fe88e403071b5b5c9dcfec5c9910fbad04e",
 "show-windows-legacy-compatibility.ps1": "89544447c5e821f656125f7b3d85567a24772cb1861296f78e30cc661c5af412",
 "show-windows-recovery-center.ps1": "eeb608c2be0f92ac801e0a415a67cf95aa1ed599acf8434c4e2c1ecc9262cecd",
 "sign-native-installers-wizard.ps1": "367415a95e5544b06afcc8984d810da68928fcef4621a50164886939a685bcc1",
 "stage-windows-cloud-uploads.ps1": "3e9a4f1d69712131af5df5e6925738e2fd01639ab014039320d8e9a3de7998c9",
 "stage-windows-recovery-bootstrap.ps1": "1c50f145f34ace940474c0f418fc16a38a4de409ccd02ca734758cdc2372850c",
 "start-local.ps1": "d1e827ec77bc5b0efe9bf0fe0caddc821a2750dbc2ec9c36d65df3023d94b245",
 "stop-local.ps1": "b530cdd648089595ee82f6e54754bb626e031145f68315353594e3e8eddcaef6",
 "test-windows-backup-identity-recheck.ps1": "956569e667bab66f39d11c556b16af59676cfc8b2fb922c87e78ddc0de8009f1",
 "test-windows-compatibility-native-command.ps1": "9645cd84720ffe8b10f2510623eecd970ddcc923a90cc42e8c0dce9213d49de0",
 "test-windows-desktop-registration.ps1": "75065704cc67d6dfc2d84a1932f7ea71067272fabd99c1512e1d2da960e83020",
 "test-windows-desktop-restart-review.ps1": "36dfaf7ab8c7eda9b883fc2e82b55fc8422da7af417219873bedce66cd352548",
 "test-windows-direct-maintenance-shortcut.ps1": "120284fe76e41aa4139be6517bb452a7811bf550a849edb8cf2ad8726483336b",
 "test-windows-drive-incident.ps1": "0d700bbc73ff5190cb2fb06eb9323ebec797e99245f2a8a5f5890d2b1c858b98",
 "test-windows-identity-probe-bundle.ps1": "ba4e836ac0cd4935b09c1fbf87191a7d9a192e988ab4674aae6a1f11a01948eb",
 "test-windows-install-recovery-tools.ps1": "c1170f9d7236d07d1f1c1ec0f4029ddc87ef8fbd2c7fa18ca7fec6e0acfa0fb9",
 "test-windows-installation-identity.ps1": "dcde1aa237f7c5bfff72d3015051a5889f0e22c52f0496aac02ab5de9d11ead6",
 "test-windows-installed-lifecycle.ps1": "10fef4eb63fa66a2e4c47a360f455f8949a8563ed94fe1a7d0f7ed3eee868b59",
 "test-windows-maintenance-job.ps1": "0518f87e0ec8f175ff28e6bb8b72fba4c712ce4474a1a8cc931f8ca3356ab5a0",
 "test-windows-maintenance-menu-ui.ps1": "a09e82c5677536b85a094715c19236259d7bb68955fb83b0600eab890e731d0b",
 "test-windows-maintenance-shortcut.ps1": "34f4f7f40539bdb42df6e28b4765d0228a6340c716d46d5af459b22118bfc0cb",
 "test-windows-managed-restart-shortcut.ps1": "7b58becc41576fa3ee2151dc3ffa7e27893736737805e3beca6000e661d57776",
 "test-windows-native-startup-ci.ps1": "2df909f33b4abb3c1ab878e2952c73313e038aafcd2af2943a04118c5c53ee7f",
 "test-windows-prepare-repair.ps1": "15b374622558ebb69d580842ac2ddb735a0262bfc3a6c7a3a1567ca4d51964f9",
 "test-windows-prepared-fingerprint.ps1": "c6f79ef239e2cf18b1bbc44452cbb89441ca4aa4e2e24b33ebd03b9b46c8bea0",
 "test-windows-prerequisite-docker.ps1": "a12434b83b0dd65e7028522e3f2220ba115f3291fce61dc8b025460333173df1",
 "test-windows-recovery-bootstrap-transaction.ps1": "52f2b4b8a0392e79a06271bab54ebfbc6eff730c50022fb5b8577a8fb31d5c6d",
 "test-windows-repair-activation-plan.ps1": "e9159d6f2b2e627dd1d33670d795616ffed991008747c7a0d05f36af73bd2b86",
 "test-windows-repair-backup-review.ps1": "99202bd6ce68c133c794a93fb0d6c64aaf4ec8f3685442d32eea1629e6336cc5",
 "test-windows-repair-interruption-fixture.ps1": "4aa40008365042bef851d299fb3d7a358a12d971293a877c6cc16bf44b3aee35",
 "test-windows-repair-interruption.ps1": "7642a23c894ffb1696427d21ee4cc76dc9ee04bf642e6dd7f3fb14139837b650",
 "test-windows-repair-native-probe.ps1": "d696dfafef038f6b1ba860ce7d1ae74b5bd08cf033705363f40c96e8b186a43b",
 "test-windows-repair-readiness.ps1": "3f890ecc1e30fbbc20d3788e7a1abd403963a4dad4535eb9aac85ee0c9516a1e",
 "test-windows-repair-rollback-preparation.ps1": "2bf2e3be3af366161e4fdebc0ed928647481ee58a85cd725f0e0e5cce77518f3",
 "test-windows-setup-choices.ps1": "dc78ff838a48193b876c27cabd13be4373ef948e01290069268f96a5e309814f",
 "test-windows-setup-destination.ps1": "af5c128f3c7b5fd8a9900e168c218f21965e62096108f0187de3be12218214bd",
 "test-windows-uninstall-backup-preparation.ps1": "fcb5d2fb876fe75340c7a59ad73fa1a70ebecc29d31ad9ada36b482265f115ff",
 "test-windows-uninstall-backup-review.ps1": "cd2682ce61e6286f14fd5f9b524495e8a0d2bdae984358791382d0b26afa9baf",
 "test-windows-uninstall-cancellation-rehearsal.ps1": "d3552ed9770cd981293afefe04f7a9a05fda99b22cf563d4fbf5573163c0d9c3",
 "test-windows-uninstall-cancellation.ps1": "8bf6840916c1263864b4f1d949adb82f2965719657e7bde99e8bf1bb99b40906",
 "test-windows-uninstall-preview.ps1": "568699ede86a8f27ac8cd932a542d1800f6d4c0929fe77c0e23c0cb5678f47f6",
 "test-windows-uninstall-restore.ps1": "55b7f4f2b7a45c4ced6f99e0e21641965af762574c3d7b005f773c4bec80f925",
 "test-windows-uninstall-shutdown.ps1": "2cbe835924ae2fd003f8335d34dd26a3c650094478fe12df744ae858f60eb418",
 "verify-windows-ci.ps1": "729686fe7d3c1c801902b54e9b8a8bdf22175c703ac25f9289c334474e3bea64",
 "verify-windows-prepared-release.ps1": "ad5ba53abca434deffe3543b3453d639a2b38b5b12bf0675a70e82cd85a95339",
 "verify-windows-release-selection.ps1": "d4376dc27482b9859a322f7f7ce826035a692a263af477785fd0f69bd72a7b00",
 "verify-windows-signature.mjs": "1faea64bde81e2c1342c0aeda908613406bce01644109c4e67797e626c74b7f2",
 "verify-windows-staged-release.ps1": "fedf9a1e484ca8dbd5fae1700524ca92cd79fdeafb88d09cd7bde4ce6f297df0",
 "verify-windows-startup-migration.ps1": "bf1116e2eb25cbbc9b3fda7ad7879beb8288435dcb6ed2b7a83722efda9e7b90",
 "windows-account-credential.ps1": "4f7fc5539f3f9a68cc9051ee1241199b9592f6bb3551c27d2a06ab9cf8e9a6bd",
 "windows-atomic-switch.ps1": "0cb9cd5358407c3b341b1799c5c84bd5f7ed11e4708a934b82b2842ff8be309c",
 "windows-bundle-rclone.ps1": "539cc40c662b7dcaf293a5fffee41d3552cf2e7c478fa662be404cf056d231f2",
 "windows-cloud-config-password.ps1": "8ed49e84a684a582bf677b179ac78bdd092d726f007a1895971d8e281d6fe4fc",
 "windows-cloud-credential-acl.ps1": "545f71d63c6b8c5df558fcb990ce7c351d09cd117755e8e847083f51e4f4580d",
 "windows-compatibility-images.ps1": "4e2045c5ecaf872274ef89f2b4470747acfef3e2d880fe69ea1b2398b5d1692d",
 "windows-continuous-recovery-preparation.ps1": "468a19fd8b5ae5a1b45695dbb417429baacb130ee766646434c51f828e1fe4c0",
 "windows-continuous-recovery-rehearsal.ps1": "bd2c530d154b236a44879db0483e6246b30792f550a770eacd67a69fa0b153a6",
 "windows-coordinator-migration-prepare.ps1": "a6e1a45088629076be5e82331a76422a09a8d37bf0dd6760ba4904840bb3ed43",
 "windows-coordinator-shutdown-binding.ps1": "1a367770290db87c35c440123942db9899bd00490b422391c8ca4396d90dfc1f",
 "windows-database-binding.ps1": "c86ab3e7d49b30b704e8907416c478f118a8cd1bb0b0bd77bb3e0064201de281",
 "windows-desktop-registration.ps1": "7b08b31c14f6bf0b4b7862d11677b41013c44a6c6e00c5b69cdcdd007716af79",
 "windows-desktop-restart-review.ps1": "f9f7a19916c71f9ac63ab86ec2ebe03a0ae443428b7fb6abc2208362243590f5",
 "windows-desktop-window.ps1": "d4028c9350579adb589a914bc19c2043475318521617eb16dc0d7428e646f247",
 "windows-detached-signature.ps1": "8bb1500783064e7146b91d8be3fa49121fd6a09342bc7aad484fe035b8315cfa",
 "windows-direct-maintenance-shortcut.ps1": "82b27406af1dc74672ef698e0abaea1e1167ac2b77e073731b3ded701582e73e",
 "windows-docker-cluster-identity.ps1": "9b54d56c6ed657a566537ea25b5e64ca603a6b2788ed992ba9b6c5675b43cfc7",
 "windows-drive-oauth.ps1": "083f27e9d52044b129b7d6e17abc534a3b6534d57e6f27987c9efb74984ff81f",
 "windows-fresh-permanent-runtime.ps1": "e2deb4f7a5cf9dab4797fc2e7d28d69136f4f9350df5fac3b718a7660c539c6f",
 "windows-identity-probe-bundle.ps1": "2571926ccd7f0b8b2193e0a664dedcf830a9773aa70e39f22c539575cf4bb7b5",
 "windows-install-recovery-tools.ps1": "c118facd0499b562785b03c7ab21ce6c82f9b70328e94159dbdfcbba70586e4d",
 "windows-installation-identity.ps1": "a057c70faa957117c745eedc70f65649e436fa0c406ef4d29653397432bbef90",
 "windows-installed-lifecycle.ps1": "bfa71a509739c9e3ad651f8294fca47d46b93435daf9f0639863510e4354d035",
 "windows-installed-release-review.ps1": "f8d016882d4c872864ecf3f157bb48f060c17e42e465f35b86232f251bb21ae7",
 "windows-installed-update-native.ps1": "8c6f02f2dde6886bb994ebebca0e8f96e67736bfd09360179e6fea686331fddb",
 "windows-legacy-compatibility.ps1": "1ff06386b021c77a0bf8034caf98213b3d334967cdd228d3ffedd24d68af37ac",
 "windows-maintenance-backup-worker.ps1": "8c97a80c5e4db57d637b067e1cc654e16f5c674bd1162b3525b26cfa98916d2c",
 "windows-maintenance-center.ps1": "e5962bb722eae6b987e12e6043275fbc4d6fd081db31890e4288ac174f9067cb",
 "windows-maintenance-restore-worker.ps1": "6735a49727b18ce3f6aa977f871ab97ac35a11ede148f3d36a8c48467d2bc11e",
 "windows-maintenance-viewport.ps1": "76709c8407e0288458fdb2c89fbf47a7015c4db7cd72cb9d72e4e1065ce9dcb8",
 "windows-managed-restart-shortcut.ps1": "52a0e1bd03efced1fab81daf613d26237eced59f412975a2eaffb584cc9bbe51",
 "windows-managed-test-transition-policy.ps1": "063260abead0f5a710d2d9516f8153f53fa9174d05f64ef56f451734c0f9a08a",
 "windows-migration-shutdown-binding.ps1": "d94eced21ec8aee866d5c8e95d901994726cb408e8e0159fb4b975e2b140e52b",
 "windows-offline-docker.ps1": "cd470a80f6ef00548b69d63ec504e5b6308b035b39def0788a3cdf9a6766e548",
 "windows-offline-node.ps1": "f99463b3cbfb0153584c8c7f699184688b710e6e44de5d02ded857226b27c29d",
 "windows-offline-webview.ps1": "be85a7ba761a1eb0220355c69413dee9f85bd9e77753c11230177f96c9f9e698",
 "windows-owner-review.ps1": "c66ffd93798735e4c0d34d488fafddee8de817e25588f5b5b5ee9c7caa556be7",
 "windows-prepare-repair.ps1": "14ed407c81842965097282f68e735c13712faa2d68d4b8956685b79b7c87ecbc",
 "windows-prepared-fingerprint.ps1": "d8d8a9ce9b9e2546f07b98f6c58eb3d10483158ead902e681564ccf4bb20e99e",
 "windows-prerequisites.ps1": "9c5d1b7a6ebf57cf6b9f09a0c29580d3a13e9c5bbf65c4fc795ff11279b72e73",
 "windows-publisher-source.ps1": "f4e69d581487fbc76f6e4f6fd501ac47af22fbca4260c4e669ceb92094ba9499",
 "windows-rclone-runtime.ps1": "3ce825102cd316e464e2fdb03ec08e27f8e73b50e559275f4d1e2a06912ba143",
 "windows-recovery-bootstrap-transaction.ps1": "eb01112ea1b5b492e02671af94d565058d46080d52fa6f4f7a6d3f2942b3af51",
 "windows-repair-activation-plan.ps1": "73a774c38c8d07ddc27e710b1bd257ad86f9dbbe78a0117f3269eb6ec9145ef7",
 "windows-repair-backup-review.ps1": "f76c74cb329dac36d56f0d982149de358897b36d214bdaab3cb88270f24ea4eb",
 "windows-repair-interruption.ps1": "ba829b10c786284abe941cb646050de0fc3dda86be017eee89016b7619eee6b6",
 "windows-repair-native-probe.ps1": "51709bf7c289355f119fdb66b02b728e71be1bb10c1e03adbfa4f040ac20e462",
 "windows-repair-readiness.ps1": "f545bb1a072fe6f7609d20dc06f7bb8d78ce3af03949c189956f92a165e22ac3",
 "windows-repair-rehearsal.ps1": "4a7a9ac4508097289d2119d46452de71ad0b0138b58ccc9297230a145970fda9",
 "windows-repair-rollback-preparation.ps1": "d4283ce0dfe9b7c01a81a16458e0f69cba442f92aaa9444f62c79525db0ada5f",
 "windows-runtime-paths.ps1": "39f3f010c4f6143253811ccd5d7e4068571e2b521fe68e02a3015b20e83c4ff1",
 "windows-scoped-migration-acceptance.ps1": "48fa3abdd883552c13bad6a61df2a7553da7ee65d0cb7c04ae615bc25fa938d6",
 "windows-setup-destination.ps1": "7650ec9a310a2acc4c4a115a003fa51f98714c89af8f8c2b538c30a90e2d8228",
 "windows-setup-resume.ps1": "f2e3331673e341cf5213a18d77412f557871d6e80975f040a08635fb1fbcfef2",
 "windows-setup-stage.ps1": "415795552eaa0038b8849430b506680dea18fea0143c2b809709c061ab2bfa06",
 "windows-setup-ui.ps1": "744d595c4c5dbb6c53435955a0bf318ad83656a6534c1949702819506c98dd8d",
 "windows-stage-recovery-bootstrap.ps1": "abe6fa68e12c2597031ee23f1a23797d3b3988952bfa72b1b52e96d57953f5de",
 "windows-stage-repair-build.ps1": "dbb0ae42c39225462abe855e5199c83261fd46778615201559d33d71cb63b05e",
 "windows-switch-inspection.ps1": "c4ed083fe7513a2e2a1ec56d88a49368684f31376af6248a9761bfd1f6afad22",
 "windows-uninstall-backup-preparation.ps1": "030d0092c404114608b2924350115b1b010798de2f3a69ddafdb00c8601e9388",
 "windows-uninstall-backup-review.ps1": "96a7220b35c739adfafe69ff15cbcd24f0b21ef71a2e3fb3689c5c9cbae53762",
 "windows-uninstall-cancellation.ps1": "b11934eaca1935afd5241aa70075ece3126258c8c2f86854f5c8669b3d244467",
 "windows-uninstall-coordinator.ps1": "ff2a363428a8b57941418d3b1647897373b3a93e274ee4012896406b3d024755",
 "windows-uninstall-final-review.ps1": "7de84c4947bc5c26d334fe649cdb144ebc9160029b1a359b2bb8291cb35f7d4a",
 "windows-uninstall-preview.ps1": "8c92b131dd1fe172cded1689674289c4c2ce94937af5762db6542e0a1f58db2e",
 "windows-uninstall-restore.ps1": "7364cfa000c35885bf1425000b0162e7777657d820b5c13415e398470df760e8",
 "windows-uninstall-shutdown.ps1": "7fbc56ead93c0c45ed116c877469b19b1da7cdc11ff4875e3fd0994ea273dd68",
 "writer-loss-restore-runner.mjs": "217c33ccd12f14a930a1b102820020da5e99f3bf7a787d4517af5fbc1d4adf6b"
};
export function verifyRoot(){
 assert(process.platform==='win32'&&process.arch==='x64'&&['22','24'].includes(process.versions.node.split('.')[0])&&process.argv.length===2,'WINDOWS');
 assert(!Object.keys(process.env).some(k=>/^(NODE_|PG|ARS_RUNTIME_ROOT|ARS_REVIEW_SID|DOCKER_HOST|DOCKER_CONTEXT|DOCKER_TLS_VERIFY|DOCKER_CERT_PATH|SSL_CERT_|SSLKEYLOGFILE|OPENSSL_CONF)/i.test(k)&&process.env[k]),'ENVIRONMENT');
 const local=directory(process.env.LOCALAPPDATA),profile=directory(process.env.USERPROFILE);
 assert(equal(basename(profile),'DELL')&&equal(local,join(profile,'AppData','Local')),'PROFILE');
 const state=directory(join(local,'RS Nextward','ARS Distributor'));
 const runtime=directory(join(state,'runtime')),control=directory(join(state,'desktop-control'));
 const version='1.1.12',project=directory(join(state,'prepared-releases',version));
 const tools=directory(join(project,'scripts'));
 const reg=json(join(state,'runtime-registration.json'));
 assert(reg.schema===1&&reg.kind==='windows-fresh-runtime-registration'&&reg.activationAllowed===false&&equal(reg.runtime,runtime)&&reg.databaseBindingDigest===readCaseFile(join(control,'database-binding.json')).digest,'BINDING');
 const base=json(join(directory(reg.project),'PILOT-RELEASE.json'));
 assert(base.status==='acceptance-only'&&base.liveUpdatesApproved===false&&base.commit==='449e52eb640a431b81b3cd080966cfd0145bb1f5','BASE');
 const selected=json(join(control,'installed-selected-release.json')),auth=json(join(control,'installed-operational-release.json'));
 assert(selected.version===version&&selected.project===project&&auth.schema===1&&auth.kind==='installed-cold-restart-authorization'&&auth.activationAllowed===false&&auth.writerReclaimed===true&&auth.protectedChildStopped===true&&auth.journal.phase==='completed'&&auth.journal.id===auth.id&&auth.journal.candidate===selected.digest&&['version','project','serverDigest','digest'].every(k=>auth.release[k]===selected[k]),'RECEIPT');
 const key=createPublicKey(readCaseFile(join(state,'release-signing-public.pem')).raw);
 assert(sha(key.export({type:'spki',format:'der'}))==='5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6','PUBLISHER');
 const manifest=readCaseFile(join(project,'.ars-release-manifest.json')).raw;
 assert(verify('sha256',manifest,key,readCaseFile(join(project,'.ars-release-manifest.sig')).raw),'SIGNATURE');
 const m=JSON.parse(manifest);
 assert(m.product==='ARS Distributor'&&m.platform==='windows'&&m.version===version&&m.commit==='6bb669c64b1c08c2398fe14524803c376e22bcd9'&&m.sha256==='591f6b22118b7d1c6bdf6effe1fe3f34eadce969e5df7275481fe662e755f20d'&&readCaseFile(join(project,'.ars-release.zip'),64*1024**2).digest===m.sha256,'RELEASE');
 const loc={state,runtime,control,platform:'win32'};
 const file=readCaseFile(join(runtime,'.ars-writer-loss.json'),8192);
 const {pid,recordedAt}=JSON.parse(file.raw);
 const incident={pid,recordedAt,state:'reconciliation-required',incidentDigest:file.digest};
 const check=preStop=>readCloudEvidence(loc,incident,project,version,preStop);
 check(true);
 for(const [n,digest] of Object.entries(pins))assert(readCaseFile(join(tools,n),2*1024**2).digest===digest,'TOOLKIT');
 const ps=join(directory(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0')),'powershell.exe');
 assert(fs.lstatSync(ps).isFile(),'WINDOWS');
 const invoke=(script,args)=>execFileSync(ps,['-NoLogo','-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',join(tools,script),...args],{cwd:project,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:script==='stop-local.ps1'?undefined:1200000});
 return {loc,project,ps,check,stop(){
  check(true);
  if(!fs.lstatSync(join(runtime,'.ars-writer-drain.json'),{throwIfNoEntry:false}))invoke('stop-local.ps1',['-IncidentReview']);
  check(false);
 },review(){
  check(false);
  const proof=JSON.parse(invoke('review-windows-installed-release.ps1',['-Project',project,'-Version',version,'-Role','candidate']).trim());
  assert(proof.schema===1&&proof.provenance==='signed-source-and-local-build'&&proof.activationAllowed===false&&['version','project','digest','serverDigest'].every(k=>proof[k]===selected[k]),'SIGNED-BUILD');
  check(false);
 }};
}
