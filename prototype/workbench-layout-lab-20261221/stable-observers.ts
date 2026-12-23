// Diagnostic run only. Preserve native delivery, compare recently delivered boxes with the next batch.
export function traceObservers(){
  const Original=window.ResizeObserver;
  let serial=0;
  const log:any[]=[];const stack:any={};
  window.ResizeObserver=class extends Original{
    constructor(handler:ResizeObserverCallback){
      const id=++serial;
      stack[id]=new Error().stack?.split('\n').slice(2,5).join(' ');
      super((entries,observer)=>{
        log.push({at:performance.now(),id,boxes:entries.map(r=>[r.target.tagName,r.target.getAttribute('class'),r.contentRect.width,r.contentRect.height])});
        handler(entries,observer);
      });
    }
  };
  window.addEventListener('error',e=>log.push({at:performance.now(),message:e.message}));
  (window as any).resizeTrace=()=>({stack,log});
}
