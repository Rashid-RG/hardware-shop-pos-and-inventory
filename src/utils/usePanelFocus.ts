import {useLayoutEffect,useRef} from 'react';

// Keep keyboard traversal inside the current panel. Never infer a save or
// discard from Escape: each editor's own decision flow still handles that.
export function usePanelFocus<T extends HTMLElement>(){
  const ref=useRef<T>(null);
  useLayoutEffect(()=>{
    const panel: T | null=ref.current;
    if(!panel)return;
    const prior=document.activeElement;
    const controls=()=>Array.from(panel.querySelectorAll<HTMLElement>(
      'button,input,select,textarea,summary,a[href],[tabindex]'
    )).filter(el=>el.tabIndex>=0&&!el.matches(':disabled')&&!el.closest('[inert]')&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden');
    if(!panel.contains(prior))panel.focus({preventScroll:true});
    function cycle(event:KeyboardEvent){
      if(event.key!=='Tab'||event.defaultPrevented||!(event.target instanceof Element)||event.target.closest('[role="dialog"],dialog')!==panel)return;
      const items=controls();
      const i=items.indexOf(document.activeElement as HTMLElement);
      if(i<0||(event.shiftKey?i===0:i===items.length-1)){
        event.preventDefault();
        (items[event.shiftKey?items.length-1:0]??ref.current)?.focus();
      }
    }
    panel.addEventListener('keydown',cycle);
    return ()=>{
      panel.removeEventListener('keydown',cycle);
      if(prior instanceof HTMLElement&&prior.isConnected&&panel.contains(document.activeElement))prior.focus({preventScroll:true});
    };
  },[]);
  return ref;
}
