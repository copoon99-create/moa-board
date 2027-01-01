// No page access or scraping. Each pane is an independent document on its original site.
(function(){
  const mobile=/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  function url(key,hot){
    if(mobile)return "https://m.dcinside.com/board/"+key+(hot?"?recommend=1":"");
    return "https://gall.dcinside.com/mgallery/board/lists/?id="+key+(hot?"&exception_mode=recommend":"")+"#container";
  }
  function card(key,name,hot,zoom){
    const root=document.createElement("section"),head=document.createElement("div"),title=document.createElement("strong");
    const link=document.createElement("a"),box=document.createElement("div"),frame=document.createElement("iframe");
    root.className="dcCard";head.className="dcBar";box.className="dcBox";
    title.textContent=name;head.append(title);
    if(zoom){
      const b=document.createElement("button");b.type="button";b.textContent="크게 보기";
      b.onclick=zoom;head.append(b);
    }
    link.href=url(key,hot);link.rel="noreferrer";link.textContent="원문 ↗";
    head.append(link);
    frame.title=name+(hot?" 개념글":" 최근 글");
    frame.referrerPolicy="no-referrer";
    frame.sandbox="allow-scripts allow-same-origin allow-forms";
    frame.src=link.href;
    box.append(frame);root.append(head,box);
    if(!mobile){
      const fit=()=>{
        const width=box.clientWidth;
        if(!width)return;
        const scale=Math.min(1,Math.max(.68,width/1160));
        frame.style.width=Math.round(width/scale)+"px";
        frame.style.height=Math.round(box.clientHeight/scale)+"px";
        frame.style.transform="scale("+scale+")";
      };
      if(window.ResizeObserver){
        const observer=new ResizeObserver(fit);
        observer.observe(box);root.release=()=>observer.disconnect();
      }
      requestAnimationFrame(fit);
    }
    return root;
  }
  window.MoaPanes={card,clear(grid){for(const el of grid.children)el.release?.();grid.replaceChildren()}};
})();