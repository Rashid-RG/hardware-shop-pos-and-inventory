import {useLayoutEffect} from 'react';
import {desktopCloseBridge} from './desktopCloseBridge.mjs';

/** Registers local, non-posting work with the shared navigation/close guard.
 * The owning editor must explicitly resolve it; the bridge never submits it. */
export function useWorkspaceBlocker(blocked:()=>boolean){
 useLayoutEffect(()=>{try{return desktopCloseBridge().registerBlocker(blocked);}catch{/* Shared bridge remains unavailable; navigation and native close fail closed. */}});
}
