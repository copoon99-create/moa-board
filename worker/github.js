// 모아 소유자만 GitHub App을 연결할 수 있다. 브라우저에는 임의의 세션 쿠키만 보낸다.
const ORIGIN="https://moa-board.copoon99.workers.dev";
const REPO="copoon99-create/moa-board", OWNER_ID=289553424, REPO_ID=1403848064;
const enc=new TextEncoder();
const rand=()=>crypto.randomUUID().replaceAll("-","");
const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const digest=async s=>b64(await crypto.subtle.digest("SHA-256",enc.encode(s)));
const cookie=(req,key)=>(req.headers.get("Cookie")||"").split(/; */).find(x=>x.startsWith("__Host-moa-"+key+"="))?.split("=")[1]||"";
const setCookie=(name,value,seconds)=>"__Host-moa-"+name+"="+value+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age="+seconds;
const priv={"Cache-Control":"no-store","Referrer-Policy":"same-origin","X-Content-Type-Options":"nosniff",
  "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://github.com; frame-ancestors 'none'; base-uri 'none'"};

async function github(path,token,body){
  const headers={"User-Agent":"moa-board","Accept":"application/vnd.github+json"};
  if(token)headers.Authorization="Bearer "+token;
  if(body)headers["Content-Type"]="application/json";
  // 2026-09 호환 모드에서는 리디렉션을 따라가지 않고 3xx를 직접 거부한다.
  const r=await fetch("https://api.github.com"+path,{method:body===undefined?"GET":"POST",headers,
    body:body?JSON.stringify(body):undefined,redirect:"manual",signal:AbortSignal.timeout(15000)});
  if(!r.ok){
    const delay=Number(r.headers.get("retry-after"));
    const reset=r.headers.get("x-ratelimit-remaining")==="0"?Number(r.headers.get("x-ratelimit-reset")):0;
    const retryAt=Math.max(reset*1000,delay>0?Date.now()+delay*1000:0);
    throw Object.assign(Error("GitHub"),{status:r.status,retryAt});
  }
  try{return await r.json()}catch{throw Object.assign(Error("GitHub"),{invalidJSON:true})}
}

// GitHub에서 받은 PKCS#1 키를 Web Crypto의 PKCS#8 입력 형식으로 감싼다.
async function appJWT(app){
  let der=Uint8Array.from(atob(app.pem.replaceAll("\\n","\n").replace(/-----[^-]+-----|\s/g,"")),x=>x.charCodeAt(0));
  if(app.pem.includes("BEGIN RSA PRIVATE KEY")){
    const wrap=(tag,a)=>[tag,130,a.length>>8,a.length&255,...a];
    der=new Uint8Array(wrap(48,[2,1,0,48,13,6,9,42,134,72,134,247,13,1,1,1,5,0,...wrap(4,der)]));
  }
  const key=await crypto.subtle.importKey("pkcs8",der,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);
  const now=Math.floor(Date.now()/1000);
  const data=[{alg:"RS256",typ:"JWT"},{iat:now-60,exp:now+300,iss:app.client_id}].map(x=>b64(enc.encode(JSON.stringify(x)))).join(".");
  return data+"."+b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,enc.encode(data)));
}

const validPerms=p=>p?.actions==="write"&&Object.keys(p).every(k=>k==="actions"||k==="metadata"&&p[k]==="read");
async function installToken(app){
  let jwt;
  try{jwt=await appJWT(app)}catch{throw Object.assign(Error("key"),{keyError:true})}
  const inst=await github("/repos/"+REPO+"/installation",jwt);
  if(inst.app_id!==app.id||inst.account?.id!==OWNER_ID||!Number.isSafeInteger(inst.id)||inst.suspended_at||
     inst.repository_selection!=="selected"||!validPerms(inst.permissions))throw Error("installation");
  const result=await github("/app/installations/"+inst.id+"/access_tokens",jwt,
    {repository_ids:[REPO_ID],permissions:{actions:"write"}});
  if(!result.token||!validPerms(result.permissions))throw Error("token");
  return result.token;
}
// RPC stub 자체를 Promise의 반환값으로 쓰지 않는다.
const sessionDB=async (env,id)=>({db:env.READS.get(env.READS.idFromName("__moa_github__"+await digest(id)))});
const deviceId=request=>/^[a-f0-9]{64}$/.test(cookie(request,"device"))?cookie(request,"device"):"";
async function current(request,env){
  const id=deviceId(request);
  if(!id)return null;
  const {db}=await sessionDB(env,id);
  const app=await db.githubApp();
  if(app?.source){
    const original=await env.READS.get(env.READS.idFromName("__moa_github__"+app.source)).githubApp();
    return original?.ready?{app:original,db,source:app.source}:null;
  }
  return app&&{app,db};
}

function page(title,desc,content="",extra={}){
  return new Response(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · 모아</title><style>
:root{color-scheme:light dark}body{margin:0;background:light-dark(#f1f4f9,#121419);font:16px/1.65 system-ui;color:light-dark(#192435,#e6edfa);word-break:keep-all}
main{margin:10vh auto 0;padding:26px;max-width:410px}h1{font-size:25px;letter-spacing:-1px;line-height:1.4}
p{opacity:.86}a{color:inherit;text-decoration:none}b{color:light-dark(#235ec7,#97bcff)}
button,.go{display:block;cursor:pointer;box-sizing:border-box;width:100%;padding:14px;border:0;border-radius:12px;background:#215dc8;color:white;font:inherit;font-weight:650;text-align:center;margin:20px 0}
small{font-size:13px;opacity:.75}details{padding:14px 0;border-top:1px solid #8885}summary{cursor:pointer;font-weight:600}label{font-size:14px}input,code{display:block;width:100%;box-sizing:border-box;padding:14px 10px;font:clamp(16px,4vw,21px) monospace;border:1px solid #8888;border-radius:12px;background:#8881;color:inherit;text-align:center}code{user-select:all}</style><main><a href="/">← 모아게시판</a>
<h1>${title}</h1><p>${desc}</p>${content}</main></html>`,
    {headers:{...priv,"Content-Type":"text/html;charset=utf-8",...extra}});
}
const pairForm='<form method="post" action="/connect/pair" autocomplete="off"><label for="pair">일회용 연결 번호</label><input id="pair" name="pair" type="text" required autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="24" placeholder="xxxx-xxxx-xxxx-xxxx"><button>이 브라우저 연결</button></form>';
const otherBrowser='<details open><summary>다른 브라우저에서 연결 가져오기</summary><p>이미 번호가 있다면 바로 입력하세요. 연결이 완료된 다른 브라우저가 있다면 그 브라우저의 모아 연결 화면에서 <b>다른 브라우저용 번호 발급</b>을 누르세요.</p>'+pairForm+'</details>';
const pairDB=async(env,pin)=>({db:env.READS.get(env.READS.idFromName("__moa_pair__"+await digest(pin)))});
async function showPair(env,data){
  const pin=rand().slice(0,12)+rand().slice(0,4);
  const {db}=await pairDB(env,pin);
  await db.issuePair(data);
  return page("일회용 연결 번호",data.state?"GitHub가 다른 브라우저에서 열렸어요. 처음 모아를 열었던 탭으로 돌아가 아래 번호를 입력하세요.":"연결할 브라우저에서 모아의 <b>이 브라우저 연결</b>을 누르고 아래 번호를 입력하세요.",
    '<code>'+pin.match(/.{4}/g).join("-")+'</code><p>5분 동안 한 번만 쓸 수 있어요. 채팅이나 다른 사람에게 보내지 마세요.</p><a href="/connect">연결 화면으로 돌아가기</a>');
}
const retry=msg=>page("연결을 확인해 주세요",msg,'<a class="go" href="/connect">연결 화면으로 돌아가기</a>');
const back=(location,extra={})=>new Response(null,{status:303,headers:{...priv,Location:location,...extra}});
const installURL=app=>"https://github.com/apps/"+app.slug+"/installations/new";
function installPage(app,msg=""){
  const nonce=rand();
  const response=page(msg?"설치 확인이 필요해요":"모아 저장소 선택",
    msg||"GitHub에서 <b>Only select repositories</b>를 고르고 <b>moa-board</b> 하나만 선택한 뒤 Install을 눌러 주세요.",
    '<a id="install" class="go" target="_blank" rel="noopener noreferrer" href="'+installURL(app)+'">GitHub에서 설치하기 ↗</a>'+
    '<p>설치 후 GitHub 화면에 그대로 있으면 이 탭으로 돌아오세요. 돌아오면 한 번만 설치 여부를 확인해요.</p>'+
    '<a class="go" style="background:transparent;color:inherit;border:1px solid" href="/connect/finish">설치했어요 · 연결 확인</a>'+
    '<small>이 브라우저에서 연결을 시작한 뒤 1시간 안에 확인해 주세요.</small>'+
    '<script nonce="'+nonce+'">'+
    'let opened=false;document.getElementById("install").addEventListener("click",()=>{opened=true});'+
    'function resume(){if(opened&&!document.hidden){opened=false;location.replace("/connect/finish")}}'+
    'document.addEventListener("visibilitychange",resume);window.addEventListener("pageshow",resume);'+
    '</script>');
  response.headers.set("Content-Security-Policy",priv["Content-Security-Policy"]+"; script-src 'nonce-"+nonce+"'");
  return response;
}

function waitHint(at){
  if(!Number.isFinite(at)||at<=Date.now()||at>Date.now()+86400000)return "잠시 뒤";
  const kst=new Date(at+9*3600000+1000).toISOString();
  return "한국 시간 "+kst.slice(11,19)+" 이후";
}

export async function connect(request,env){
  const url=new URL(request.url);
  if(url.origin!==ORIGIN)return new Response(null,{status:404});
  if(request.method==="POST"&&["/connect/pair","/connect/issue"].includes(url.pathname)){
    if(request.headers.get("Origin")!==ORIGIN||!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")||Number(request.headers.get("Content-Length"))>256)return new Response(null,{status:403});
    try{
      const saved=await current(request,env);
      if(url.pathname==="/connect/issue"){
        if(!saved?.app.ready||saved.source)return back("/connect");
        await installToken(saved.app);
        return showPair(env,{source:await digest(deviceId(request))});
      }
      if(saved)return back("/connect");
      const pin=new URLSearchParams(await request.text()).get("pair")?.replace(/[- ]/g,"").toLowerCase();
      const bad=()=>page("연결 번호를 확인해 주세요","번호가 다르거나 만료됐어요. 등록 중이라면 연결을 시작한 탭에서 입력하세요.",pairForm);
      if(!/^[a-f0-9]{16}$/.test(pin||""))return bad();
      const {db}=await pairDB(env,pin);
      const item=await db.consumePair(cookie(request,"state"));
      if(!item)return bad();
      const id=rand()+rand(),target=await sessionDB(env,id);
      if(item.source){
        const source=env.READS.get(env.READS.idFromName("__moa_github__"+item.source));
        const app=await source.githubApp();
        if(!app?.ready)return bad();
        await installToken(app);
        await target.db.saveGithubApp({source:item.source},90*86400);
      }else{
        await target.db.saveGithubApp(item.app,3600);
      }
      const headers=new Headers({...priv,Location:item.source?"/connect":"/connect?step=install"});
      headers.append("Set-Cookie",setCookie("state","",0));
      headers.append("Set-Cookie",setCookie("device",id,90*86400));
      return new Response(null,{status:303,headers});
    }catch{return retry("설치 권한이나 번호를 확인하지 못했어요. 연결된 브라우저에서 설치를 확인해 주세요. (PAIR)")}
  }
  if(request.method!=="GET")return new Response(null,{status:404});
  const {pathname,searchParams:q}=url;
  if(pathname==="/connect/check"){
    // 세션과 등록 코드는 사용하지 않는다. 공개 조회 할당량을 소모하지 않는 상태 API.
    try{
      const core=(await github("/rate_limit")).resources?.core;
      if(!Number.isInteger(core?.remaining))return retry("GitHub의 요청 한도를 확인하지 못했어요. (C-DATA)");
      if(core.remaining===0)
        return page("GitHub 요청 한도 도달","앱을 새로 만들지 마세요. "+waitHint(core.reset*1000)+" 원래 등록 화면을 새로고침해 주세요. (C-LIMIT)");
      return page("GitHub 통신 정상","현재 서버에서 GitHub 응답을 받았고 공개 요청 한도가 남아 있어요. 앱을 등록하던 중이었다면 원래 화면으로 돌아가 새로고침해 주세요. 이 검사는 앱 설치 여부를 확인하지 않아요.");
    }catch(e){return page("GitHub 통신 확인","요청이 실패했어요. "+waitHint(e.retryAt)+" 다시 확인해 주세요. (C-"+(e.status||"NET")+")")}
  }
  let saved;
  try{saved=await current(request,env)}
  catch{return retry("연결 기록을 열 수 없어요. 잠시 뒤 이 화면을 새로고침해 주세요. (DB-READ)")}
  if(pathname==="/connect/register"){
    // 이전 요청에서 저장했다면 일회용 코드를 다시 사용하지 않는다.
    if(saved)return back("/connect");
    const state=q.get("state"),code=q.get("code");
    const local=state===cookie(request,"state");
    if(!/^[a-f0-9]{32}$/.test(state||"")||!/^[a-zA-Z0-9_-]{12,128}$/.test(code||""))
      return retry("인증이 만료됐어요. 같은 브라우저에서 연결을 시작해 주세요. (R-STATE)");
    if(!local){
      const {db}=await sessionDB(env,"start:"+state);
      if(!(await db.githubApp())?.started)return retry("원래 브라우저에서 다시 연결해 주세요. (R-STATE)");
    }
    const id=deviceId(request)||rand()+rand();
    let db;
    try{
      ({db}=await sessionDB(env,id));
      if(!deviceId(request))await db.githubApp();
    }catch{return retry("저장소에 연결할 수 없어요. 이 화면을 잠시 뒤 새로고침해 주세요. (DB-READ)")}
    let a;
    try{
      a=await github("/app-manifests/"+code+"/conversions",null,null);
    }catch(e){
      const status=e.status;
      if(status===429||status===403)
        return page("GitHub가 등록 요청을 거절했어요", (e.retryAt?"요청 한도에 걸렸어요. ":"")+"앱을 새로 만들지 말고 "+waitHint(e.retryAt)+" 이 화면을 새로고침해 주세요. (R-"+status+")",
          '<a class="go" href="">등록 다시 시도</a><a target="_blank" rel="noopener noreferrer" href="/connect/check">서버 통신 확인 →</a>');
      const msg=status===404||status===422?"GitHub에서 등록 코드를 받지 않았어요. 이미 사용했거나 만료된 코드일 수 있어요. 연결 화면에서 다시 시작해 주세요.":
        "GitHub 등록 응답을 읽지 못했어요. 잠시 뒤 이 화면을 새로고침해 주세요.";
      if(!status&&!e.invalidJSON){
        const reason=["AbortError","TimeoutError"].includes(e.name)?"TIMEOUT":e.name==="TypeError"?"FETCH":"NET";
        return page("GitHub 응답을 받지 못했어요",msg+" (R-"+reason+")",'<a class="go" target="_blank" rel="noopener noreferrer" href="/connect/check">서버 통신 확인</a>');
      }
      return retry(msg+" (R-"+(status||"JSON")+")");
    }
    if(a?.owner?.id!==OWNER_ID||!validPerms(a.permissions))
      return retry("copoon99-create 계정과 모아 실행 권한을 확인해 주세요. (R-ACCOUNT)");
    if(!Number.isSafeInteger(a.id)||!a.client_id||typeof a.pem!=="string"||!a.pem||!/^[a-z0-9-]{1,80}$/.test(a.slug||""))
      return retry("GitHub가 필수 앱 정보를 보내지 않았어요. (R-DATA)");
    const app={id:a.id,client_id:a.client_id,slug:a.slug,pem:a.pem};
    // 다른 브라우저에는 세션을 발급하지 않는다. 등록을 시작한 브라우저의 state도 필요하다.
    if(!local)return showPair(env,{state,app});
    for(let i=0;i<2;i++){
      try{
        if(i)({db}=await sessionDB(env,id));
        await db.saveGithubApp(app,3600);
        break;
      }catch{if(i)return retry("앱 정보 저장을 확인하지 못했어요. 연결 화면에서 저장 여부를 확인해 주세요. (DB-SAVE)")}
    }
    const headers=new Headers({...priv,Location:"/connect?step=install"});
    headers.append("Set-Cookie",setCookie("state","",0));
    headers.append("Set-Cookie",setCookie("device",id,90*86400));
    return new Response(null,{status:303,headers});
  }
  // 자동 복귀를 놓친 경우에도 저장된 앱으로 설치 및 실행 권한을 검증한다.
  const resume=pathname==="/connect"&&saved&&!saved.app.ready&&q.get("step")!=="install";
  if(pathname==="/connect/finish"||resume){
    if(saved?.app.ready&&q.get("verify")!=="1")return back("/connect");
    if(!saved)return page("원래 모아 탭으로 돌아가세요","이 브라우저에는 연결 기록이 없거나 만료됐어요. 앱을 설치한 뒤라면 처음 모아를 열었던 브라우저에서 아래 주소를 열어 주세요.",
      '<p style="overflow-wrap:anywhere">'+ORIGIN+'/connect</p><a class="go" href="/connect">이 브라우저 연결</a>');
    try{
      await installToken(saved.app);
      try{if(!saved.source)await saved.db.saveGithubApp({...saved.app,ready:true},90*86400)}
      catch{return retry("설치를 확인했지만 연결을 저장하지 못했어요. 이 화면을 새로고침해 주세요. (DB-FINISH)")}
      return back("/connect",{"Set-Cookie":setCookie("device",cookie(request,"device"),90*86400)});
    }catch(e){
      const reason=e.keyError?"앱 키를 읽을 수 없어요. (I-KEY)":e.status===404?"모아 저장소에 앱이 설치되지 않았어요. (I-404)":
        e.message==="installation"||e.message==="token"?"저장소 선택과 Actions 권한을 확인해 주세요. (I-PERM)":
        "GitHub에서 설치를 확인하지 못했어요. (I-"+(e.status||"NET")+")";
      return installPage(saved.app,reason+"<br>GitHub에서 Only select repositories를 고르고 <b>moa-board</b>만 선택한 뒤 Install을 눌러 주세요.");
    }
  }
  if(pathname!=="/connect")return new Response(null,{status:404});
  if(saved?.app.ready)return page("GitHub 연결 완료","이 브라우저에서 연결됐어요. 모아게시판을 열고 상단의 <b>↻ 새로고침</b>을 눌러 주세요. 디시 최근 글과 인기글을 함께 확인해요.",
    '<a class="go" href="/">모아게시판 열기</a><a href="/connect/finish?verify=1">설치 권한 다시 확인</a>'+
    (saved.source?'':'<form method="post" action="/connect/issue"><input name="issue" value="1" type="hidden"><button>다른 브라우저용 번호 발급</button></form>'));
  if(saved)return installPage(saved.app);
  const id=deviceId(request)||rand()+rand();
  if(!deviceId(request)){
    try{const {db}=await sessionDB(env,id);await db.githubApp()}
    catch{return retry("모아 연결 저장소를 열지 못했어요. 잠시 뒤 새로고침해 주세요. (DB-READ)")}
  }
  const state=/^[a-f0-9]{32}$/.test(cookie(request,"state"))?cookie(request,"state"):rand();
  const start=await sessionDB(env,"start:"+state);
  await start.db.saveGithubApp({started:true},3600);
  const spec={name:"moa-refresh-"+rand().slice(0,10),url:ORIGIN,public:false,hook_attributes:{active:false,url:ORIGIN+"/connect/disabled"},
    redirect_url:ORIGIN+"/connect/register",setup_url:ORIGIN+"/connect/finish",setup_on_update:true,
    default_permissions:{actions:"write"},default_events:[],request_oauth_on_install:false,
    description:"모아게시판에서 새로고침을 눌렀을 때만 최근 글과 인기글 수집을 요청합니다."};
  const response=page("이 브라우저 연결","한 번 연결하면 모아의 <b>↻</b> 버튼으로 디시 최근 글과 인기글을 함께 갱신할 수 있어요. GitHub의 Run workflow는 한 번만 수집해요.",
    '<form method="post" target="_blank" rel="noopener noreferrer" action="https://github.com/settings/apps/new?state='+state+'"><input type="hidden" name="manifest" value="'+JSON.stringify(spec).replaceAll('"',"&quot;")+'"><button>GitHub에서 앱 만들기 →</button></form>'+
    '<p>① <b>copoon99-create</b>로 Create GitHub App을 누르세요.<br>② GitHub에서 설치하기 → Only select repositories → <b>moa-board</b>만 선택 → Install.</p>'+
    '<p>번호가 표시됐다면 이 탭에 입력하세요. 설치까지 했다면 아래에서 확인하세요.</p>'+
    '<p><a href="/connect/finish"><b>이미 설치했어요 · 연결 확인 →</b></a></p>'+
    otherBrowser+
    '<small>이 브라우저에서 최대 90일 동안 연결돼요. 앱은 Actions 읽기·쓰기를 요청하며 앱 키는 모아 서버에 보관해요.</small>',
    {"Set-Cookie":setCookie("state",state,3600)});
  response.headers.append("Set-Cookie",setCookie("device",id,3600));
  return response;
}

export async function linkedToken(request,env){
  const saved=await current(request,env);
  if(!saved)return null;
  // 설치 후 복귀를 놓쳐도 수동 버튼에서 같은 권한 검사를 거친 뒤에만 요청한다.
  const token=await installToken(saved.app);
  if(!saved.app.ready)await saved.db.saveGithubApp({...saved.app,ready:true},90*86400);
  return token;
}

export async function isLinked(request,env){return !!(await current(request,env))?.app.ready}
