import fs from 'node:fs';
import path from 'node:path';

export function resolveRuntimePaths(project: string, override?: string) {
  const projectRoot = path.resolve(project);
  if (override === undefined) {
    return { external: false, root: projectRoot, config: path.join(projectRoot, '.env.local'), uploads: path.join(projectRoot, 'uploads'), backups: path.join(projectRoot, 'backups') };
  }
  // An explicit override must already exist and cannot silently fall back to release-local files.
  if (!override.trim() || !path.isAbsolute(override)) throw new Error('ARS_RUNTIME_ROOT must be an existing absolute directory.');
  const root = path.resolve(override);
  const compare=(value:string)=>process.platform==='win32'?value.toLowerCase():value;
  const relative=path.relative(compare(projectRoot),compare(root));
  const inverse=path.relative(compare(root),compare(projectRoot));
  const outside=(value:string)=>value==='..'||value.startsWith('..'+path.sep)||path.isAbsolute(value);
  if (!outside(relative)||!outside(inverse)) throw new Error('External runtime must be disjoint from the application release.');
  function verify(target: string, directory: boolean) {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())) throw new Error('Invalid external runtime path.');
    if (fs.realpathSync(target) !== target && (process.platform !== 'win32' || fs.realpathSync(target).toLowerCase() !== target.toLowerCase())) throw new Error('External runtime path resolves through a link.');
    return target;
  }
  verify(root, true);
  return { external: true, root, config: verify(path.join(root, '.env.local'), false), uploads: verify(path.join(root, 'uploads'), true), backups: verify(path.join(root, 'backups'), true) };
}


// External storage cannot silently use credentials from another release or
// inherited shell. The launcher must supply the exact retained configuration.
export function assertExternalRuntimeConfiguration(config:Record<string,string>|undefined,environment:NodeJS.ProcessEnv){
  for(const name of ['DATABASE_URL','JWT_SECRET']){
    const value=config?.[name];
    if(typeof value!=='string'||!value.trim()||environment[name]!==value)throw new Error('External runtime configuration is missing or conflicts with the process environment.');
  }
}
