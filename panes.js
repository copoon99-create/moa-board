// No page access or scraping. Each pane is an independent document on its original site.
(function(){
  const mobileDevice=/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  function url(key,hot,mobile){
    if(mobile)return "https://m.dcinside.com/board/"+key+(hot?"?recommend=1":"");
    return "https://gall.dcinside.com/mgallery/board/lists/?id="+key+(hot?"&exception_mode=recommend":"")+"#container";
  }
  function card(key,name,hot,zoom,positionButton,desktop=false,post="",onNavigate=null,view=""){
    const mobile=view==="mobile"||(!view&&mobileDevice&&!desktop);
    const root=document.createElement("section"),head=document.createElement("div"),title=document.createElement("strong");
    const link=document.createElement("a"),box=document.createElement("div"),frame=document.createElement("iframe");
    root.className="dcCard";head.className="dcBar";box.className="dcBox";
    title.textContent=name;head.append(title);
    if(zoom){
      const b=document.createElement("button");b.type="button";b.textContent="크게 보기";
      b.onclick=zoom;head.append(b);
    }
    const article=/^\d{1,12}$/.test(post);
    link.href=article?(mobile?"https://m.dcinside.com/board/"+key+"/"+post:
      "https://gall.dcinside.com/mgallery/board/view/?id="+key+"&no="+post):url(key,hot,mobile);link.rel="noreferrer";link.textContent="원문 ↗";
    head.append(link);
    frame.title=name+(article?" 본문":hot?" 개념글":" 최근 글");
    frame.referrerPolicy="strict-origin-when-cross-origin";
    frame.sandbox="allow-scripts allow-same-origin allow-forms";
    // 모아의 목록 칸만 이동한다. 원본 페이지의 내부 스크롤과 방문 기록은 건드리지 않는다.
    let listStart=!!positionButton&&!article,loaded=false;
    const fit=()=>{
      const width=box.clientWidth,height=box.clientHeight;
      if(!width||!height)return;
      const scale=mobile?1:Math.min(1,Math.max(desktop ? .35 : .68,width/1160));
      const skip=listStart?Math.round((mobile?268:312)*scale):0;
      frame.style.width=mobile?"100%":Math.round(width/scale)+"px";
      frame.style.height=Math.ceil((height+skip)/scale)+"px";
      frame.style.transform=mobile?"none":"scale("+scale+")";
      box.scrollTop=skip;
    };
    const place=()=>{
      if(positionButton){
        positionButton.textContent=listStart?"상단":"목록";
        positionButton.title=listStart?"디시 상단 메뉴 보기":"디시 상단 메뉴 건너뛰기";
        positionButton.setAttribute("aria-label",positionButton.title);
      }
      fit();
    };
    if(positionButton&&!article)positionButton.onclick=()=>{listStart=!listStart;place()};
    // 다른 문서(글 본문 등)로 넘어가면 위쪽을 가리지 않는다.
    // 모바일 페이지에서 처음 보이는 사진의 위치를 다시 계산할 수 있도록
    // 프레임 높이만 한 번 조정한다. 글의 스크롤 위치와 URL은 유지한다.
    let settle=0,restore=0;
    function settleFrame(){
      cancelAnimationFrame(settle);cancelAnimationFrame(restore);
      settle=requestAnimationFrame(()=>{
        if(!mobile||!box.isConnected||!box.clientHeight||listStart)return;
        frame.style.height=(box.clientHeight+1)+"px";
        restore=requestAnimationFrame(fit);
      });
    }
    frame.addEventListener("load",()=>{
      if(loaded){
        listStart=false;
        if(article)onNavigate?.();
      }
      loaded=true;
      place();
      if(mobile&&!listStart)settleFrame();
    });
    frame.src=link.href;
    box.append(frame);root.append(head,box);
    const observer=window.ResizeObserver?new ResizeObserver(fit):null;
    observer?.observe(box);
    const pending=requestAnimationFrame(place);
    root.release=()=>{
      observer?.disconnect();cancelAnimationFrame(pending);
      cancelAnimationFrame(settle);cancelAnimationFrame(restore);
      if(positionButton)positionButton.onclick=null;
    };
    return root;
  }
  window.MoaPanes={card,clear(grid){for(const el of grid.children)el.release?.();grid.replaceChildren()}};
})();