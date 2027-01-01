// Cloudflare Worker: /api 로 요청하면 그 자리에서 저장된 글을 반환하고 fresh=1인 경우에만 첫 쪽을 수집한다.
//   /api?feed=new 또는 hot  저장된 첫 쪽 묶음 (없는 게시판은 브라우저가 따로 요청)
//   /api?board=<id>  게시판 하나
//   /api?board=<id>&page=2  더 지난 글 (아래로 내릴 때)
//   /api?board=hot-<id>  인기글 (개념글, 불펜 베스트)
//   /api             게시판 전부
//   /api/read?k=<연동 코드>  읽은 글 주소 목록 (GET 읽기, POST {add:[주소]} 추가)
//   /api/prefs?k=<연동 코드>  바로가기·게시판 편집과 숨길 단어 (GET 읽기, POST {t, v} 더 새것이면 저장)
//   /api/ebook?lib=<id>&q=<책 제목>  전자도서관 한 곳에서 책 찾기 (/api/ebook 만 부르면 도서관 목록)
// 나머지 주소는 저장소의 index.html 같은 정적 파일을 그대로 보여준다(wrangler.toml의 assets).
import { connect, linkedToken, isLinked } from "./github.js";
import { BOARDS, HOT, collectOne, bullpenPost, bullpenPhoto } from "./boards.js";
import { LIBS, searchLib } from "./ebook.js";
import { photos } from "./dc-photos.js";
import { DurableObject } from "cloudflare:workers";

const CACHE_SECONDS = 60; // 1분 안에 다시 열면 같은 결과를 바로 보여준다
const STALE_SECONDS = 1800; // 지난 쪽(2쪽 이상)은 30분까지 재사용한다

// 서울 Lambda의 공개 키만 등록한다. 미등록 시 수신하지 않는다.
const SEOUL_PUBLIC_KEY = "";
async function receiveSeoul(request,env) {
  const reject = status=>new Response(null,{status});
  if (!SEOUL_PUBLIC_KEY) return reject(404);
  if (request.method!=="POST") return reject(405);
  const signature=request.headers.get("x-moa-signature")||"";
  if (!/^[A-Za-z0-9+/]{86}==$/.test(signature))return reject(401);
  const length=Number(request.headers.get("content-length"));
  if (!length || length>256000)return reject(413);
  const body=await request.arrayBuffer();
  const key=await crypto.subtle.importKey("jwk",{kty:"OKP",crv:"Ed25519",x:SEOUL_PUBLIC_KEY},"Ed25519",false,["verify"]);
  if (!await crypto.subtle.verify("Ed25519",key,Uint8Array.from(atob(signature),c=>c.charCodeAt(0)),body))return reject(401);
  let packet;
  try {packet=JSON.parse(new TextDecoder().decode(body))}catch{return reject(400)}
  const {at,boards}=packet||{};
  if (!Number.isSafeInteger(at)||at>Date.now()+15000||at<Date.now()-120000||
      !Array.isArray(boards)||boards.length<1||boards.length>8)return reject(400);
  const rows={};
  for(const item of boards){
    const b=BOARDS.concat(HOT).find(x=>x.kind==="dc"&&x.id===item?.id);
    if(!b||rows[b.id]||!Array.isArray(item.posts)||!item.posts.length||item.posts.length>30)return reject(400);
    const posts=[];
    for(const p of item.posts){
      const prefix="https://m.dcinside.com/board/"+b.key+"/";
      if(typeof p?.url!=="string"||!p.url.startsWith(prefix)||!/^\d+$/.test(p.url.slice(prefix.length))||
         typeof p.title!=="string"||!p.title.trim()||!Date.parse(p.time))return reject(400);
      posts.push({url:p.url,title:p.title,author:p.author,time:p.time,comments:p.comments,
        likes:p.likes,media:p.media,head:p.head});
    }
    rows[b.id]=JSON.stringify({id:b.id,name:b.name,url:b.url,updatedAt:new Date(at).toISOString(),source:"seoul",page:1,posts});
  }
  const accepted=await feedStore(env).saveSeoul(at,rows);
  return Response.json({accepted},{status:accepted?200:409});
}

async function backupInfo(env) {
  const res = await env.ASSETS.fetch(new Request("https://moa-board.copoon99.workers.dev/posts.json"));
  if (!res.ok) throw Error("backup");
  const data = await res.json();
  const items = [...data.boards, ...data.hot];
  return new Map(items.map(b=>[b.id,{at:Date.parse(b.updatedAt)||0,count:b.posts.length,failed:!!b.error}]));
}
// 개인용 버튼: GitHub 실행 토큰은 서버에만 보관한다.
async function manualBackup(request,env) {
  const reply=(state,status=200,at)=>Response.json({state,at},{status,headers:{"Cache-Control":"no-store"}});
  if(request.method!=="POST")return reply("method",405);
  if(request.headers.get("Origin")!==new URL(request.url).origin)return reply("origin",403);
  let token;
  if(env.MOA_GITHUB_TOKEN&&env.MOA_REFRESH_KEY&&request.headers.get("Authorization")==="Bearer "+env.MOA_REFRESH_KEY)
    token=env.MOA_GITHUB_TOKEN;
  else {
    try{token=await linkedToken(request,env)}catch{return reply("reconnect",403)}
    if(!token)return reply(request.headers.has("Authorization")?"locked":"unlinked",401);
  }
  const db=feedStore(env),at=Date.now();
  const reservation=await db.reserveBackup(at);
  if(!reservation.ok)return reply("busy",429,reservation.at);
  let http = 0;
  try {
    const r = await fetch("https://api.github.com/repos/copoon99-create/moa-board/actions/workflows/scrape.yml/dispatches",{
      method:"POST",redirect:"manual",signal:AbortSignal.timeout(12000),
      headers:{"Authorization":"Bearer "+token,"Accept":"application/vnd.github+json",
        "Content-Type":"application/json","User-Agent":"moa-board","X-GitHub-Api-Version":"2026-03-10"},
      body:JSON.stringify({ref:"main"})
    });
    http = r.status;
  } catch {}
  const ok=http>=200&&http<300;
  await db.recordStatus("__backup",{at,http,count:ok?1:0}).catch(()=>{});
  if(ok)return reply("accepted",202,at);
  if([401,403,404,422].includes(http))await db.releaseBackup(at).catch(()=>{});
  const state={401:"expired",403:"denied",404:"missing",422:"workflow",429:"throttled"};
  return reply(state[http]||"failed",502);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const headers = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8" };
    if (url.pathname==="/connect"||url.pathname.startsWith("/connect/")) return connect(request,env);
    if (url.pathname === "/api/refresh" && request.method==="GET")
      return Response.json({linked:await isLinked(request,env)}, {headers:{"Cache-Control":"private, no-store"}});
    if (url.pathname === "/api/refresh") return manualBackup(request,env);
    if (url.pathname === "/api/seoul") return receiveSeoul(request,env);
    if (url.pathname === "/status") return statusPage(env,request);
    if (url.pathname === "/api/dc/photos") return photos(request,url);
    if (url.pathname === "/api/bullpen/photo") return bullpenPhoto(request,url);
    if (url.pathname === "/api/bullpen") return bullpenPost(request,url);
    if (url.pathname === "/api/ebook") return ebook(url, headers, ctx);
    if (url.pathname === "/api/read") return reads(request, url, env, headers);
    if (url.pathname === "/api/prefs") return prefs(request, url, env, headers);
    if (url.pathname !== "/api") return env.ASSETS.fetch(request);

    const feed = url.searchParams.get("feed");
    if (feed === "new" || feed === "hot" || !url.searchParams.has("board")) {
      const list = feed === "hot" ? HOT : BOARDS.filter(b => b.kind !== "fmkorea");
      const saved = await feedStore(env).getFeeds(list.map(b => b.id));
      const boards = saved.filter(Boolean).map(row=>JSON.parse(row.body));
      // 완전한 공개 글 목록만 같은 브라우저의 다른 탭에서 잠깐 재사용한다.
      const policy = boards.length === list.length ? "private, max-age=20" : "no-store";
      return new Response(JSON.stringify({ boards }), { headers: { ...headers, "Cache-Control": policy } });
    }

    const id = url.searchParams.get("board") || "";
    const board = id && BOARDS.concat(HOT).find(b => b.id === id);
    if (!board) return new Response(JSON.stringify({ error: "없는 게시판" }), { status: 404, headers });

    const page = Math.min(20, Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1));
    if (page === 1) return new Response(await latest(board, env, ctx, url.searchParams.has("fresh")), { headers });

    const cache = caches.default;
    const key = new Request(url.origin + "/api?board=" + encodeURIComponent(id) + (page > 1 ? "&page=" + page : ""));
    const refresh = async () => {
      const body = JSON.stringify(await collectOne(board, undefined, page));
      const ok = /"posts":\[\{/.test(body);
      await cache.put(key, new Response(body, { headers: { ...headers, "Cache-Control": `max-age=${ok ? STALE_SECONDS : CACHE_SECONDS}`, "X-Fetched-At": String(Date.now()) } }));
      return body;
    };
    if (!url.searchParams.has("fresh")) {
      const hit = await cache.match(key);
      if (hit) return new Response(hit.body,{headers});
    }
    return new Response(await refresh(), { headers });
  },

  // 설정 전파가 끝날 때까지 남아 있는 예약 이벤트도 무시한다.
  async scheduled() {},
};

// ===== 게시판 첫 쪽: 마지막으로 잘 읽은 결과를 Durable Object에 저장해 두고 바로 보여준다 =====
// Cloudflare에서 디시·엠팍으로 가는 연결이 가끔 수십 초씩 멈추기 때문에(2026-12), 사람이 기다리지 않게 한다.
const FEED = "__feed__"; // 연동 코드(영문 소문자·숫자)와 겹치지 않는 이름
const feedStore = env => env.READS.get(env.READS.idFromName(FEED));
const sleep = ms => new Promise(z => setTimeout(z, ms));
const running = new Map(); // 같은 게시판을 동시에 두 번 읽지 않게

// 게시판을 새로 읽어서, 글이 있으면 저장한다. 돌려주는 값은 화면에 보낼 JSON 글자
function update(board, env) {
  if (running.has(board.id)) return running.get(board.id);
  const job = (async () => {
    const trace = board.kind === "dc" ? [] : undefined;
    const started = Date.now();
    const r = await collectOne(board, undefined, 1, trace);
    if (trace) {
      const info = { at: Date.now(), count: r.posts.length, steps: trace.map(({source, http, ms, result}) =>
        ({source, http, ms: ms ?? Date.now()-started, result})) };
      await feedStore(env).recordStatus(board.id, info).catch(()=>{});
    }
    if ((r.posts || []).length) { await feedStore(env).putFeed(board.id, JSON.stringify(r)).catch(() => {}); return JSON.stringify(r); }
    // 못 읽었으면 저장해 둔 글에 오류 표시만 붙여 돌려준다
    const saved = await feedStore(env).getFeed(board.id).catch(() => null);
    if (saved) { const o = JSON.parse(saved.body); o.error = r.error || "새로 못 읽었어요"; o.stale = true; return JSON.stringify(o); }
    return JSON.stringify(r);
  })().finally(() => running.delete(board.id));
  running.set(board.id, job);
  return job;
}

async function latest(board, env, ctx, fresh) {
  const saved = await feedStore(env).getFeed(board.id).catch(() => null);
  if(!fresh)return saved?.body||JSON.stringify({id:board.id,name:board.name,url:board.url,posts:[],error:"저장된 글이 없어요"});
  const job = update(board, env);
  ctx.waitUntil(job.catch(() => {}));
  const limit = saved ? 10000 : 20000;
  const got = await Promise.race([job.catch(() => null), sleep(limit).then(() => null)]);
  if (got) return got;
  if (!saved) return JSON.stringify({ id: board.id, name: board.name, url: board.url, posts: [], error: "게시판 응답이 너무 느려요" });
  const o = JSON.parse(saved.body);
  o.pending = true;
  return JSON.stringify(o);
}

const resultNames = { ok:"성공", empty:"목록 없음", parse:"목록 해석 오류", http:"HTTP 오류",
  timeout:"응답 시간 초과", "body-timeout":"본문 시간 초과", "body-error":"본문 읽기 오류", network:"연결 오류", waiting:"다른 경로 먼저 성공" };
const kst = time => time ? new Date(time+9*3600e3).toISOString().slice(5,19).replace("T"," ") : "기록 없음";
async function statusPage(env,request) {
  // 실제 수집이 남긴 최근 한 건만 읽는다. 상태 페이지 접속으로 새 요청을 보내지 않는다.
  const list = BOARDS.concat(HOT).filter(b=>b.kind==="dc");
  const ids = list.map(b=>b.id);
  const db = feedStore(env);
  const [rows, cache, backup] = await Promise.all([db.statusRows([...ids,"__backup"]), db.getFeeds(ids), backupInfo(env).catch(()=>null)]);
  const job=rows[ids.length];
  const note=!await isLinked(request,env)&&(!env.MOA_GITHUB_TOKEN||!env.MOA_REFRESH_KEY) ? "수동 갱신 · <a href=\"/connect\">이 브라우저에서 GitHub 연결하기</a>" :
    !job ? "수동 갱신 · 요청 대기" : kst(job.at)+" · "+(job.count?"GitHub 요청 접수":job.http?"요청 실패 HTTP "+job.http:"요청 연결 실패");
  const cards = list.map((b,i)=>{
    const row = rows[i];
    const file = backup?.get(b.id);
    const seoul = cache[i]?.source==="seoul" && (!row || cache[i].at>=row.at);
    const lines = row?.steps.map(s=>`<li>${s.source} · ${s.http ? "HTTP "+s.http+" · " : ""}${resultNames[s.result]} · ${(s.ms/1000).toFixed(2)}초</li>`).join("") || "";
    return `<section><h2>${b.name} <small class="${seoul||row?.count?"ok":""}">${seoul?"서울 수집 성공":!row?"확인 대기":row.count?row.count+"개 수집":row.failures+"회 연속 실패"}</small></h2>
    <p>GitHub 백업 · ${file?.count?kst(file.at)+" · "+file.count+"개"+(file.failed?" (이전 목록)":""):"확인 불가"}</p>
    <p>Cloudflare 시도 ${kst(row?.at)} · ${cache[i]?.source==="seoul"?"AWS 서울":"Cloudflare"} 마지막 성공 ${kst(cache[i]?.at)}</p><ul>${lines}</ul></section>`;
  }).join("");
  return new Response(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>디시 수집 상태 · 모아</title><style>
  :root{color-scheme:light dark}body{max-width:740px;margin:28px auto;padding:0 18px;font:15px/1.6 system-ui;word-break:keep-all}
  a{color:inherit}h1{font-size:24px;margin:16px 0 2px}h2{font-size:17px;margin:0}small{color:light-dark(#994610,#f9bf7c);margin-left:6px}.ok{color:light-dark(#076847,#71e6bc)}
  p{opacity:.78;margin:4px 0 10px;font-size:14px}section{padding:16px 0;border-top:1px solid #8885}ul{padding:0;margin:0;list-style:none}
  </style><main><a href="/">← 모아 게시판</a><h1>디시 수집 상태</h1><p>한국 시간 기준 · PC와 모바일은 Cloudflare 직접 수집 결과</p><p>${note}</p><p><a href="https://github.com/copoon99-create/moa-board/actions/workflows/scrape.yml" target="_blank" rel="noopener noreferrer">GitHub 수집 기록 ↗</a> · 관리자 수동 갱신: Run workflow</p>${cards}</main></html>`,
    {headers:{"content-type":"text/html;charset=utf-8","cache-control":"no-store"}});
}

async function ebook(url, headers, ctx) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const id = url.searchParams.get("lib") || "";
  if (!q || !id) return new Response(JSON.stringify(LIBS.map(l => ({ id: l.id, name: l.name, home: l.home }))), { headers });
  const lib = LIBS.find(l => l.id === id);
  if (!lib) return new Response(JSON.stringify({ error: "없는 도서관" }), { status: 404, headers });
  const cache = caches.default;
  const key = new Request(url.origin + "/api/ebook?lib=" + id + "&q=" + encodeURIComponent(q));
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, { headers });
  const r = await searchLib(lib, q);
  const body = JSON.stringify(r);
  if (!r.error) ctx.waitUntil(cache.put(key, new Response(body, { headers: { ...headers, "Cache-Control": "max-age=600" } })));
  return new Response(body, { headers });
}

// 읽은 글 연동: 같은 연동 코드를 쓰는 기기끼리 읽은 글 목록을 같이 쓴다
//   since=<번호> 를 붙이면 그 번호 뒤에 새로 들어온 주소만 돌려준다 (글 하나 누를 때마다 목록 전체를 받지 않게)
const READ_MAX = 3000;
async function reads(request, url, env, headers) {
  const k = url.searchParams.get("k") || "";
  if (!/^[a-z0-9]{6,40}$/.test(k)) return new Response(JSON.stringify({ error: "연동 코드가 이상해요" }), { status: 400, headers });
  const since = Math.max(0, parseInt(url.searchParams.get("since") || "0", 10) || 0);
  const store = env.READS.get(env.READS.idFromName(k));
  let add = [];
  if (request.method === "POST") {
    try { add = ((await request.json()).add || []).filter(u => typeof u === "string" && u.length < 500).slice(0, 200); } catch {}
  }
  return new Response(JSON.stringify(await store.sync(add, since)), { headers: { ...headers, "Cache-Control": "no-store" } });
}

// 설정 연동: 같은 연동 코드를 쓰는 기기끼리 바로가기·게시판 편집과 숨길 단어를 같이 쓴다.
// 고친 시각(t)이 더 늦은 쪽이 이긴다.
async function prefs(request, url, env, headers) {
  const k = url.searchParams.get("k") || "";
  if (!/^[a-z0-9]{6,40}$/.test(k)) return new Response(JSON.stringify({ error: "연동 코드가 이상해요" }), { status: 400, headers });
  let put = null;
  if (request.method === "POST") {
    try {
      const text = await request.text();
      const b = text.length < 30000 ? JSON.parse(text) : null;
      if (b && typeof b.t === "number" && b.v && typeof b.v === "object") put = { t: b.t, v: b.v };
    } catch {}
  }
  const store = env.READS.get(env.READS.idFromName(k));
  return new Response(JSON.stringify((await store.prefs(put)) || {}), { headers: { ...headers, "Cache-Control": "no-store" } });
}

export class ReadStore extends DurableObject {
  // 연결 전용 객체는 읽음·설정·공개 목록 객체와 이름 공간이 다르다.
  async saveGithubApp(app,ttl){
    const expires=Date.now()+ttl*1000;
    await this.ctx.storage.setAlarm(expires);
    await this.ctx.storage.put("github:app",{app,expires});
  }
  async githubApp(){
    const item=await this.ctx.storage.get("github:app");
    return item?.expires>Date.now()?item.app:null;
  }
  // 일회용 번호의 해시로 구분한 전용 객체. 앱 키는 원래 연결에만 둔다.
  async issuePair(data){
    const expires=Date.now()+300000;
    await this.ctx.storage.setAlarm(expires);
    await this.ctx.storage.put("pair",{data,expires});
  }
  async consumePair(state){
    return this.ctx.storage.transaction(async tx=>{
      const item=await tx.get("pair");
      if(!item||item.expires<=Date.now()||(item.data.state&&item.data.state!==state))return null;
      await tx.delete("pair");
      return item.data;
    });
  }
  async alarm(){
    const ticket=await this.ctx.storage.get("pair");
    if(ticket){
      if(ticket.expires>Date.now())await this.ctx.storage.setAlarm(ticket.expires);
      else await this.ctx.storage.delete("pair");
      return;
    }
    const item=await this.ctx.storage.get("github:app");
    if(item?.expires>Date.now())await this.ctx.storage.setAlarm(item.expires);
    else await this.ctx.storage.delete("github:app");
  }
  // 게시판 마지막 결과 (이름이 __feed__ 인 저장소 하나만 쓴다)
  async getFeed(id) { return (await this.ctx.storage.get("feed:" + id)) || null; }
  async getFeeds(ids) {
    const keys = ids.map(id => "feed:" + id);
    const rows = await this.ctx.storage.get(keys);
    return keys.map(key => rows.get(key) || null);
  }
  async putFeed(id, body) { await this.ctx.storage.put("feed:" + id, { body, at: Date.now() }); }
  async saveSeoul(at,rows){
    return this.ctx.storage.transaction(async tx=>{
      const ids=Object.keys(rows);
      const old=await tx.get(ids.map(id=>"feed:"+id));
      const writes={};
      for(const id of ids){
        const key="feed:"+id;
        if((old.get(key)?.at||0)>=at)continue;
        writes[key]={at,source:"seoul",body:rows[id]};
      }
      const count=Object.keys(writes).length;
      if(count)await tx.put(writes);
      return count;
    });
  }
  async releaseBackup(at){
    await this.ctx.storage.transaction(async tx=>{
      if(await tx.get("dispatch:at")===at)await tx.delete("dispatch:at");
    });
  }
  async reserveBackup(at) {
    return this.ctx.storage.transaction(async tx=>{
      const last=await tx.get("dispatch:at");
      if (last && at-last<60000) return {ok:false,at:last};
      await tx.put("dispatch:at",at);
      return {ok:true,at};
    });
  }
  async recordStatus(id, info) {
    const key = "status:" + id;
    const prev = await this.ctx.storage.get(key);
    if (prev && prev.at > info.at) return;
    if (!info.count) info.failures = (prev?.failures || 0) + 1;
    await this.ctx.storage.put(key,info);
  }
  async statusRows(ids) {
    const rows = await this.ctx.storage.get(ids.map(id=>"status:"+id));
    return ids.map(id=>rows.get("status:"+id)||null);
  }

  async prefs(put) {
    const cur = await this.ctx.storage.get("prefs");
    if (put && !(cur && cur.t >= put.t)) { await this.ctx.storage.put("prefs", put); return put; }
    return cur || null;
  }

  // items: [[주소, 번호]...] 오래된 것부터. seq: 지금까지 붙인 마지막 번호
  async sync(add, since = 0) {
    let items = await this.ctx.storage.get("items"), seq = (await this.ctx.storage.get("seq")) || 0;
    if (!items) { // 예전 모양(주소 목록만)에서 옮기기
      items = ((await this.ctx.storage.get("urls")) || []).map(u => [u, ++seq]);
    }
    if (add.length) {
      const fresh = new Set(add);
      items = items.filter(([u]) => !fresh.has(u));
      for (const u of fresh) items.push([u, ++seq]);
      items = items.slice(-READ_MAX);
      await this.ctx.storage.put({ items, seq });
      await this.ctx.storage.delete("urls");
    }
    // 이 기기가 아는 번호가 서버보다 크면(코드를 다시 만든 경우 등) 처음부터 다 준다
    const from = since > seq ? 0 : since;
    return { urls: items.filter(([, n]) => n > from).map(([u]) => u), seq };
  }
}

