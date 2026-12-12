// One shared, eagerly evaluated configuration for both server entry points
// and their imported backend modules. In installed mode, release-local .env
// files must never override or supply missing permanent credentials.
import dotenv from 'dotenv';
import { resolveRuntimePaths, assertExternalRuntimeConfiguration } from './runtimePaths';

export const runtimePaths = resolveRuntimePaths(process.cwd(), process.env.ARS_RUNTIME_ROOT);
const config = dotenv.config({ path: runtimePaths.config });
if (runtimePaths.external) {
  if (config.error) throw new Error('External runtime configuration could not be loaded.');
  assertExternalRuntimeConfiguration(config.parsed, process.env);
} else {
  dotenv.config();
}
