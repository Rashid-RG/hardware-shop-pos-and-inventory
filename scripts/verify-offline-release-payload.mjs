#!/usr/bin/env node
// Production CLI always uses the checked-in pinned release key.
import {readFile} from 'node:fs/promises';
import {verifyOfflineReleasePayload} from './offline-release-payload.mjs';
const [root,platform]=process.argv.slice(2);
if(!root||!['win32','linux'].includes(platform)||process.argv.length!==4)throw new Error('Usage: verify-offline-release-payload.mjs DIRECTORY win32|linux');
const publicKey=await readFile(new URL('../release-trust/release-signing-public.pem',import.meta.url));
const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
console.log(JSON.stringify(await verifyOfflineReleasePayload({root,platform,publicKey,lock})));
