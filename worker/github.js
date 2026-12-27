// 모아 소유자만 GitHub App을 연결할 수 있다. 브라우저에는 임의의 세션 쿠키만 보낸다.
const ORIGIN="https://moa-board.copoon99.workers.dev";
const REPO="copoon99-create/moa-board", OWNER_ID=289553424, REPO_ID=1403848064;
const enc=new TextEncoder();
const rand=()=>crypto.randomUUID().replaceAll("-","");
const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const digest=async s=>b64(await crypto.subtle.digest("SHA-256",enc.encode(s)));
const cookie=(req,key)=>(req.headers.get("Cookie")||"").split(/; */).find(x=>x.startsWith("__Host-moa-"+key+"="))?.split("=")[1]||"";
const setCookie=(name,value,seconds)=>"__Host-moa-"+name+"="+value+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age="+seconds;
const priv={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff",
  "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://github.com; frame-ancestors 'none'; base-uri 'none'"};

async function github(path,token,body){
  const headers={"User-Agent":"moa-board","Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2026-03-10"};
  if(token)headers.Authorization="Bearer "+token;
  if(body)headers["Content-Type"]="application/json";
  const r=await fetch("https://api.github.com"+path,{method:body?"POST":"GET",headers,
    body:body?JSON.stringify(body):undefined,redirect:"error",signal:AbortSignal.timeout(9000)});
  if(!r.ok)throw Error("GitHub "+r.status);
  return r.json();
}

// GitHub에서 받은 PKCS#1 키를 Web Crypto의 PKCS#8 입력 형식으로 감싼다.
async function appJWT(app){
  let der=Uint8Array.from(atob(app.pem.replace(/-----[^-]+-----|\s/g,"")),x=>x.charCodeAt(0));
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
  const jwt=await appJWT(app);
  const inst=await github("/repos/"+REPO+"/installation",jwt);
  if(inst.app_id!==app.id||inst.account?.id!==OWNER_ID||!Number.isSafeInteger(inst.id)||inst.suspended_at||
     inst.repository_selection!=="selected"||!validPerms(inst.permissions))throw Error("installation");
  const result=await github("/app/installations/"+inst.id+"/access_tokens",jwt,
    {repository_ids:[REPO_ID],permissions:{actions:"write"}});
  if(!result.token||!validPerms(result.permissions))throw Error("token");
  return result.token;
}
const sessionDB=async (env,id)=>env.READS.get(env.READS.idFromName("__moa_github__"+await digest(id)));
async function current(request,env){
  const id=cookie(request,"device");
  if(!/^[a-f0-9]{64}$/.test(id))return null;
  const db=await sessionDB(env,id);
  const app=await db.githubApp();
  return app&&{app,db};
}

function page(title,desc,content="",extra={}){
  return new Response(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · 모아</title><style>
:root{color-scheme:light dark}body{margin:0;background:light-dark(#f1f4f9,#121419);font:16px/1.65 system-ui;color:light-dark(#192435,#e6edfa);word-break:keep-all}
main{margin:10vh auto 0;padding:26px;max-width:410px}h1{font-size:25px;letter-spacing:-1px;line-height:1.4}
p{opacity:.86}a{color:inherit;text-decoration:none}b{color:light-dark(#235ec7,#97bcff)}
button,.go{display:block;cursor:pointer;box-sizing:border-box;width:100%;padding:14px;border:0;border-radius:12px;background:#215dc8;color:white;font:inherit;font-weight:650;text-align:center;margin:20px 0}
small{font-size:13px;opacity:.75}</style><main><a href="/">← 모아게시판</a>
<h1>${title}</h1><p>${desc}</p>${content}</main></html>`,
    {headers:{...priv,"Content-Type":"text/html;charset=utf-8",...extra}});
}
const retry=msg=>page("연결을 확인해 주세요",msg,'<a class="go" href="/connect">연결 화면으로 돌아가기</a>');
const back=(location,extra={})=>new Response(null,{status:303,headers:{...priv,Location:location,...extra}});
const installURL=app=>"https://github.com/apps/"+app.slug+"/installations/new";
function installPage(app,msg=""){
  return page("모아 저장소 선택",msg+" GitHub에서 <b>Only select repositories</b>를 고르고 <b>moa-board</b> 하나만 선택한 뒤 Install을 눌러 주세요.",
    '<a class="go" href="'+installURL(app)+'">GitHub에서 설치하기</a><a href="/connect/finish">이미 설치했다면 연결 확인 →</a>');
}

export async function connect(request,env){
  const url=new URL(request.url);
  if(url.origin!==ORIGIN||request.method!=="GET")return new Response(null,{status:404});
  const {pathname,searchParams:q}=url;
  if(pathname==="/connect/register"){
    const state=cookie(request,"state"),code=q.get("code");
    if(!/^[a-f0-9]{32}$/.test(state)||q.get("state")!==state||!/^[a-zA-Z0-9_-]{12,128}$/.test(code||""))
      return retry("인증이 만료됐어요. 같은 브라우저에서 연결을 시작해 주세요.");
    try{
      const a=await github("/app-manifests/"+code+"/conversions",null,{});
      if(a.owner?.id!==OWNER_ID||!Number.isSafeInteger(a.id)||!a.client_id||!a.pem||
         !/^[a-z0-9-]{1,80}$/.test(a.slug)||!validPerms(a.permissions))
        return retry("copoon99-create 계정과 모아 실행 권한을 확인해 주세요.");
      const id=rand()+rand(),db=await sessionDB(env,id);
      const app={id:a.id,client_id:a.client_id,slug:a.slug,pem:a.pem};
      await appJWT(app);
      await db.saveGithubApp(app,3600);
      const headers=new Headers({...priv,Location:installURL(app)});
      headers.append("Set-Cookie",setCookie("state","",0));
      headers.append("Set-Cookie",setCookie("device",id,3600));
      return new Response(null,{status:303,headers});
    }catch{return retry("GitHub 앱 등록을 확인하지 못했어요. 등록을 다시 시작해 주세요.")}
  }
  const saved=await current(request,env);
  if(pathname==="/connect/finish"){
    if(!saved)return retry("설치 요청을 시작한 브라우저에서 다시 열어 주세요.");
    try{
      await installToken(saved.app);
      await saved.db.saveGithubApp({...saved.app,ready:true},90*86400);
      return back("/connect",{"Set-Cookie":setCookie("device",cookie(request,"device"),90*86400)});
    }catch{return installPage(saved.app,"설치 대상을 확인하지 못했어요.")}
  }
  if(pathname!=="/connect")return new Response(null,{status:404});
  if(saved?.app.ready)return page("GitHub 연결 완료","모아의 새로고침 버튼을 누르면 디시 직접 수집 실패 시 GitHub에 수집을 요청해요.",
    '<a class="go" href="/">모아게시판 열기</a><a href="/connect/finish">설치 권한 다시 확인</a>');
  if(saved)return installPage(saved.app);
  const state=rand();
  const spec={name:"moa-refresh-"+rand().slice(0,10),url:ORIGIN,public:false,hook_attributes:{active:false,url:ORIGIN+"/connect/disabled"},
    redirect_url:ORIGIN+"/connect/register",setup_url:ORIGIN+"/connect/finish",
    default_permissions:{actions:"write"},default_events:[],request_oauth_on_install:false,
    description:"모아게시판에서 새로고침을 눌렀을 때만 최근 글과 인기글 수집을 요청합니다."};
  return page("디시 수집 연결","<b>copoon99-create</b> 계정으로 모아 전용 비공개 앱을 만들고 <b>moa-board</b> 저장소 하나에만 설치하세요.",
    '<form method="post" action="https://github.com/settings/apps/new?state='+state+'"><input type="hidden" name="manifest" value="'+JSON.stringify(spec).replaceAll('"',"&quot;")+'"><button>GitHub에서 앱 만들기 →</button></form>'+
    '<p>1. Create GitHub App을 누르세요.<br>2. Only select repositories에서 <b>moa-board</b>만 고르고 Install을 누르세요.</p><small>Actions 읽기·쓰기 권한을 요청해요. 앱 키는 모아 서버에 보관하며 이 브라우저에서 90일간 연결해요. 자동 수집은 꺼져 있어요.</small>',
    {"Set-Cookie":setCookie("state",state,3600)});
}

export async function linkedToken(request,env){
  const saved=await current(request,env);
  if(!saved?.app.ready)return null;
  return installToken(saved.app);
}

export async function isLinked(request,env){return !!(await current(request,env))?.app.ready}
