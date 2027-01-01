// 게시판 목록과 파서. Cloudflare Worker(worker/index.js)와 시험 스크립트(worker/test.mjs)가 같이 쓴다.
export const BOARDS = [
  { id: "fm-realestate", name: "부동산", kind: "fmkorea", key: "realestate", url: "https://m.fmkorea.com/realestate" },
  { id: "dc-marvelsnap", name: "마블 스냅 갤러리", kind: "dc", key: "marvelsnap", url: "https://m.dcinside.com/board/marvelsnap" },
  { id: "dc-bh", name: "보호직 갤러리", kind: "dc", key: "bh", url: "https://m.dcinside.com/board/bh" },
  { id: "dc-thesingularity", name: "특이점이 온다 갤러리", kind: "dc", key: "thesingularity", url: "https://m.dcinside.com/board/thesingularity" },
  { id: "mlb-bullpen", name: "불펜", kind: "mlbpark", key: "bullpen", url: "https://mlbpark.donga.com/mp/b.php?b=bullpen" },
  { id: "dc-ai_utilize", name: "AI 활용 갤러리", kind: "dc", key: "ai_utilize", url: "https://m.dcinside.com/board/ai_utilize" },
];

// 인기글: 디시 갤러리 개념글, 불펜 베스트(추천·조회·댓글 많은 글)
export const HOT = [
  ...BOARDS.filter(b => b.kind === "dc").map(b => ({ ...b, id: "hot-" + b.id, name: b.name.replace(/\s*갤러리$/, "") + " 개념글",
    recommend: true, url: b.url + "?recommend=1" })),
  ...[["like", "추천"], ["view", "조회"], ["reply", "댓글"]].map(([m, n]) => ({ id: "hot-mlb-" + m, name: `불펜 최다${n}`, kind: "mlbpark", key: "bullpen",
    best: m, url: `https://mlbpark.donga.com/mp/best.php?b=bullpen&m=${m}` })),
];

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36";
const MAX_POSTS = 30;
const MOBILE_UA = "Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36";

// Cloudflare에서 디시·엠팍으로 가는 연결이 가끔 수십 초씩 멈춘다. 한 번에 이 시간까지만 기다린다
const TIMEOUT = 15000;
const wait = ms => AbortSignal.timeout(ms || TIMEOUT);
const timeoutMsg = e => e && (e.name === "TimeoutError" || e.name === "AbortError") ? "응답 없음" : (e && e.message) || String(e);

function failedStep(step, e) {
  const timeout = timeoutMsg(e) === "응답 없음";
  step.result = timeout ? (step.http ? "body-timeout" : "timeout") :
    step.http >= 400 ? "http" : step.http ? "body-error" : "network";
}
async function get(url, referer, step) {
  let r;
  try { r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9", ...(referer ? { Referer: referer } : {}) }, signal: wait() }); }
  catch (e) { if (step) failedStep(step,e); throw new Error(timeoutMsg(e)); }
  if (step) step.http = r.status;
  if (!r.ok) { if (step) step.result = "http"; throw new Error("HTTP " + r.status); }
  try { return await r.text(); } catch (e) { if (step) failedStep(step,e); throw new Error(timeoutMsg(e)); }
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
function clean(html) {
  return (html || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
      if (ENT[e] !== undefined) return ENT[e];
      if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return m;
    })
    .replace(/\s+/g, " ").trim();
}
const attr = (tag, name) => { const m = tag.match(new RegExp(name + '="([^"]*)"')); return m ? m[1] : ""; };
const pick = (s, re) => { const m = s.match(re); return m ? m[1] : ""; };
const num = s => { const m = String(s || "").match(/\d+/); return m ? +m[0] : 0; };

// 한국 시각 문자열 -> ISO. '2026-10-04 12:30:11', '2026.10.04', '12:30', '10.04'
export function parseTime(s, now = new Date()) {
  s = (s || "").trim();
  const kst = new Date(now.getTime() + 9 * 3600e3); // KST 벽시계를 UTC 필드로
  const iso = (y, mo, d, h = 0, mi = 0, se = 0) =>
    `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}:${String(se).padStart(2, "0")}+09:00`;
  let m;
  if ((m = s.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/))) return iso(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if ((m = s.match(/^(\d{2})[.\-/](\d{2})[.\-/](\d{2})$/))) return iso(2000 + +m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/))) {
    let t = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate(), +m[1], +m[2], +(m[3] || 0));
    if (t > kst.getTime() + 300e3) t -= 86400e3;
    const d = new Date(t);
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  }
  if ((m = s.match(/^(\d{1,2})[.\-/](\d{1,2})$/))) {
    let y = kst.getUTCFullYear();
    if (Date.UTC(y, +m[1] - 1, +m[2]) > kst.getTime()) y--;
    return iso(y, +m[1], +m[2]);
  }
  return "";
}

const rows = (html, startRe) => html.split(startRe).slice(1).map(r => r.split("</tr>")[0]);

// 무료 Worker는 요청당 CPU 시간이 짧아서, 목록 표 부분만 잘라낸 뒤 정규식을 돌린다
function slice(html, start, end) {
  const i = html.indexOf(start);
  if (i < 0) return "";
  const j = html.indexOf(end, i);
  return html.slice(Math.max(0, html.lastIndexOf("<", i)), j < 0 ? undefined : j + end.length);
}

export function parseDc(html, key) {
  html = dq(slice(html, "ub-content", "</tbody>"));
  const posts = [];
  for (const tr of rows(html, /<tr\s+class="ub-content/)) {
    const head = tr.slice(0, tr.indexOf(">"));
    const no = clean(pick(tr, /<td class="gall_num"[^>]*>([\s\S]*?)<\/td>/));
    const subj = clean(pick(tr, /<td class="gall_subject"[^>]*>([\s\S]*?)<\/td>/));
    if (!/^\d+$/.test(no) || /notice/.test(attr(head, "data-type")) || /icon_notice/.test(tr) || ["공지", "설문", "AD"].includes(subj)) continue;
    const tit = pick(tr, /<td class="gall_tit[^"]*"[^>]*>([\s\S]*?)<\/td>/);
    const a = tit.match(/<a\b[^>]*href="[^"]*no=\d+[^"]*"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    const title = clean(a[1].replace(/<em[\s\S]*?<\/em>/g, "").replace(/<span class="reply_num">[\s\S]*?<\/span>/g, ""));
    const wTag = pick(tr, /(<td class="gall_writer[^>]*>)/);
    const dTag = pick(tr, /(<td class="gall_date[^>]*>)/);
    posts.push({
      title,
      url: `https://m.dcinside.com/board/${key}/${no}`,
      author: clean(attr(wTag, "data-nick")),
      time: parseTime(attr(dTag, "title") || clean(pick(tr, /<td class="gall_date[^>]*>([\s\S]*?)<\/td>/))),
      comments: num(pick(tr, /<span class="reply_num">([\s\S]*?)<\/span>/)),
      ...extra(subj === "일반" ? "" : subj, dcMedia(attr(head, "data-type")),
        num(clean(pick(tr, /<td class="gall_recommend[^>]*>([\s\S]*?)<\/td>/))))
    });
  }
  return posts;
}

// 디시 글 종류 아이콘: icon_pic·icon_recomimg = 사진, icon_movie·icon_recommovie = 동영상
const dcMedia = t => /movie/.test(t) ? "video" : /pic|img/.test(t) ? "pic" : "";
// 말머리(head), 사진·동영상(media), 추천 수(likes)는 있을 때만 붙여서 응답을 가볍게 둔다
const extra = (head, media, likes) => Object.assign({}, head && { head }, media && { media }, likes > 0 && { likes });

// 디시 모바일 목록 (PC 목록이 막혔을 때 쓰는 두 번째 길)
export function parseDcMobile(html, key) {
  html = dq(slice(html, "gall-detail-lst", "</ul>\n</section>") || slice(html, "gall-detail-lst", "</section>"));
  const posts = [];
  // 글 하나 = class="lt" 링크 하나. 그 링크부터 다음 링크 전까지 잘라 쓴다 (안쪽 ginfo 목록 때문에 li로 못 자른다)
  for (const li of html.split(/<a\b(?=[^>]*class="[^"]*\blt\b)/).slice(1)) {
    const a = li.match(/^[^>]*href="https:\/\/m\.dcinside\.com\/board\/[^/"]+\/(\d+)/);
    if (!a) continue;
    if (/sp-lst-notice|icon_notice|notice/.test(li.slice(0, 400)) && /공지/.test(li)) continue;
    const info = [...(pick(li, /<ul class="ginfo[^"]*"[^>]*>([\s\S]*?)<\/ul>/).matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g))].map(m => clean(m[1]));
    const timeIdx = info.findIndex(t => /^(\d{1,2}:\d{2}|\d{1,2}\.\d{1,2}|\d{2,4}[.\-]\d{1,2}[.\-]\d{1,2})$/.test(t));
    posts.push({
      title: clean(pick(li, /<span class="subjectin"[^>]*>([\s\S]*?)<\/span>/)),
      url: `https://m.dcinside.com/board/${key}/${a[1]}`,
      author: timeIdx > 0 ? info[timeIdx - 1].replace(/\([\d.]+\)$/, "") : "",
      time: timeIdx >= 0 ? parseTime(info[timeIdx]) : "",
      comments: num(pick(li, /<span class="ct[^"]*"[^>]*>([\s\S]*?)<\/span>/)),
    });
  }
  return posts.filter(p => p.title);
}

// PC 목록과 모바일 목록을 동시에 부른다. 한쪽 연결이 멈춰도 다른 쪽이 오면 그걸 쓴다.
// PC 목록이 말머리·사진·추천 수까지 있어서 더 낫다. 모바일이 먼저 와도 PC를 1.5초 더 기다려 본다.
const dcBase = new Map(); // 갤러리마다 PC 목록이 열린 주소 (같은 Worker 안에서 다음부터 그것부터 부른다)
const PC_BASES = ["https://gall.dcinside.com/mgallery/board/lists/", "https://gall.dcinside.com/board/lists/", "https://gall.dcinside.com/mini/board/lists/"];
async function dc(b, opts = {}) {
  const errors = [];
  const begin = source => {
    const step = { source, start: Date.now(), result: "waiting" };
    opts.trace?.push(step);
    return step;
  };
  const finish = step => { step.ms = Date.now() - step.start; delete step.start; };
  const pc = async () => {
    const known = dcBase.get(b.key);
    for (const base of known ? [known, ...PC_BASES.filter(x => x !== known)] : PC_BASES) {
      const step = begin(base.includes("mgallery") ? "PC(마이너)" : base.includes("/mini/") ? "PC(미니)" : "PC(일반)");
      let posts;
      try {
        const html = await get(base + "?id=" + encodeURIComponent(b.key) + (b.recommend ? "&exception_mode=recommend" : "") + (opts.page > 1 ? "&page=" + opts.page : ""), undefined, step);
        step.result = "parse";
        posts = parseDc(html, b.key);
        step.result = posts.length ? "ok" : "empty";
      }
      catch (e) {
        errors.push("PC " + e.message);
        if (step.result === "timeout" || step.result === "body-timeout" || [403,429].includes(step.http)) break;
        continue;
      }
      finally { finish(step); }
      if (posts.length) { dcBase.set(b.key, base); return posts; }
    }
    throw new Error("PC 목록 없음");
  };
  const mobile = async () => {
    const step = begin("모바일");
    try {
      const q = [b.recommend ? "recommend=1" : "", opts.page > 1 ? "page=" + opts.page : ""].filter(Boolean).join("&");
      const r = await fetch("https://m.dcinside.com/board/" + encodeURIComponent(b.key) + (q ? "?" + q : ""), {
        headers: { "User-Agent": MOBILE_UA, "Accept-Language": "ko-KR,ko;q=0.9", Referer: "https://m.dcinside.com/" }, signal: wait() });
      step.http = r.status;
      if (!r.ok) throw new Error("HTTP " + r.status);
      const html = await r.text();
      step.result = "parse";
      const posts = parseDcMobile(html, b.key);
      step.result = posts.length ? "ok" : "empty";
      if (posts.length) return posts;
      errors.push("모바일 목록 비어 있음");
    } catch (e) {
      if (step.result !== "parse") failedStep(step,e);
      errors.push("모바일 " + timeoutMsg(e));
    } finally { finish(step); }
    throw new Error("모바일 목록 없음");
  };
  const p = opts.mobileOnly ? Promise.reject(new Error("건너뜀")) : pc(), m = mobile();
  p.catch(() => {}); m.catch(() => {});
  try {
    return await Promise.any([p, m.then(mp => Promise.race([p.catch(() => mp), new Promise(z => setTimeout(() => z(mp), 1500))]))]);
  } catch {
    throw new Error("디시 목록을 찾지 못함 (" + errors.slice(-3).join(", ") + ")");
  }
}
export const dcForTest = dc;

// 작은따옴표 속성(class='x')을 큰따옴표로 맞춰 정규식을 하나로 쓴다
const dq = html => html.replace(/=\s*'([^']*)'/g, '="$1"');

// 엠팍 글 주소를 b=게시판&id=글번호&m=view 모양 하나로 (화면 쪽 canon()과 같은 규칙)
export function mlbUrl(u) {
  const b = (u.match(/[?&]b=(\w+)/) || [])[1], id = (u.match(/[?&]id=(\d+)/) || [])[1];
  return b && id ? `https://mlbpark.donga.com/mp/b.php?b=${b}&id=${id}&m=view` : u;
}

export function parseMlbpark(html) {
  html = dq(slice(html, "tbl_type01", "</table>"));
  const posts = [];
  const body = html.split(/<table[^>]*class="[^"]*tbl_type01/)[1] || "";
  for (const tr of rows(body, /<tr[\s>]/)) {
    const first = clean(pick(tr, /<td[^>]*>([\s\S]*?)<\/td>/));
    if (!/^\d+$/.test(first)) continue;
    const aTag = pick(tr, /(<a\b[^>]*class="(?:[^"]*\s)?txt(?:\s[^"]*)?"[^>]*>)/);
    if (!aTag) continue;
    const href = attr(aTag, "href").replace(/&amp;/g, "&");
    posts.push({
      title: clean(attr(aTag, "alt")) || clean(pick(tr, /<a\b[^>]*class="(?:[^"]*\s)?txt(?:\s[^"]*)?"[^>]*>([\s\S]*?)<\/a>/)),
      // 최근 글 목록과 베스트 목록이 같은 글에 다른 주소를 쓰므로(쪽수 p=, select= 등) 한 가지 모양으로 맞춘다
      url: mlbUrl(new URL(href, "https://mlbpark.donga.com/").href),
      author: clean(pick(tr, /<[a-z]+[^>]*class="[^"]*\bnick\b[^"]*"[^>]*>([\s\S]*?)<\/span>/)),
      time: parseTime(clean(pick(tr, /<[a-z]+[^>]*class="[^"]*\bdate\b[^"]*"[^>]*>([\s\S]*?)<\/span>/))),
      comments: num(pick(tr, /<[a-z]+[^>]*class="[^"]*\breplycnt\b[^"]*"[^>]*>([\s\S]*?)<\/span>/)),
      // 말머리(list_word)와 사진 표시(icon_img). 불펜 목록에는 추천 수가 없다
      ...extra(clean(pick(tr, /<a\b[^>]*class="list_word"[^>]*>([\s\S]*?)<\/a>/)), /class="icon_img"/.test(tr) ? "pic" : "", 0),
    });
  }
  return posts;
}

// 엠팍 목록 페이지는 커서(160KB) 글 목록 표가 끝나는 곳까지만 받고 끊는다
async function getUntil(url, doneRe) {
  let r;
  try { r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9" }, signal: wait() }); }
  catch (e) { throw new Error(timeoutMsg(e)); }
  if (!r.ok) throw new Error("HTTP " + r.status);
  if (!r.body) return r.text();
  const reader = r.body.getReader(), dec = new TextDecoder();
  let text = "";
  for (;;) {
    let done, value;
    try { ({ done, value } = await reader.read()); } catch (e) { throw new Error(timeoutMsg(e)); }
    if (done) break;
    text += dec.decode(value, { stream: true });
    if (doneRe.test(text)) { reader.cancel().catch(() => {}); break; }
  }
  return text;
}

const BEST_MAX = 20;
const mlbTimes = new Map(); // 같은 Worker 안에서는 한 번 읽은 글 시각을 다시 쓴다
async function mlbparkTime(url) {
  if (mlbTimes.has(url)) return mlbTimes.get(url);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9" }, signal: wait(8000) });
    if (!r.ok || !r.body) return "";
    const reader = r.body.getReader(), dec = new TextDecoder();
    let text = "", time = "";
    while (text.length < 60000) {
      const { done, value } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      const m = text.match(/contentWriteDate'?"?\s*:\s*['"](\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?)/)
        || text.match(/<span class=['"]val['"]>(\d{4}-\d{2}-\d{2} \d{2}:\d{2})<\/span>/);
      if (m) { time = parseTime(m[1]); break; }
    }
    reader.cancel().catch(() => {});
    if (time) mlbTimes.set(url, time);
    return time;
  } catch { return ""; }
}

async function mlbpark(b, opts = {}) {
  const url = b.best ? b.url : `https://mlbpark.donga.com/mp/b.php?b=${b.key}&m=list` + (opts.page > 1 ? `&p=${(opts.page - 1) * 30 + 1}` : "");
  // 가끔 연결이 깨지므로(HTTP 525 등) 한 번 실패하면 한 번 더 부른다. 응답이 아예 없을 때는 다시 안 부른다
  let html;
  try { html = await getUntil(url, /tbl_type01[\s\S]*?<\/table>/); }
  catch (e) { if (e.message === "응답 없음") throw e; html = await getUntil(url, /tbl_type01[\s\S]*?<\/table>/); }
  const posts = parseMlbpark(html);
  // 베스트 목록은 날짜만 있어서, 글마다 앞부분만 읽어 작성 시각(contentWriteDate)을 가져온다
  if (b.best) {
    posts.length = Math.min(posts.length, BEST_MAX);
    await Promise.all(posts.map(async p => { p.time = (await mlbparkTime(p.url)) || ""; }));
  }
  if (!posts.length) throw new Error("엠팍 목록을 찾지 못함");
  return posts;
}

export function parseFmkorea(html) {
  html = dq(slice(html, "bd_lst", "</table>"));
  const posts = [];
  const body = html.split(/<table[^>]*class="bd_lst/)[1] || "";
  for (const tr of rows(body, /<tr\b/)) {
    if (/^[^>]*class="[^"]*notice/.test(tr)) continue;
    const td = pick(tr, /<td class="title[^"]*"[^>]*>([\s\S]*?)<\/td>/);
    const a = td.match(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    posts.push({
      title: clean(a[2]),
      url: new URL(a[1].replace(/&amp;/g, "&"), "https://m.fmkorea.com/").href,
      author: clean(pick(tr, /<td class="author"[^>]*>([\s\S]*?)<\/td>/)),
      time: parseTime(clean(pick(tr, /<td class="time"[^>]*>([\s\S]*?)<\/td>/))),
      comments: num(pick(td, /class="replyNum"[^>]*>([\s\S]*?)<\/a>/)),
    });
  }
  return posts;
}

async function fmkorea(b) {
  const posts = parseFmkorea(await get(`https://www.fmkorea.com/index.php?mid=${b.key}`, "https://www.fmkorea.com/"));
  if (!posts.length) throw new Error("펨코 목록을 찾지 못함");
  return posts;
}

const PARSERS = { dc, mlbpark, fmkorea };

// 게시판 하나를 읽는다. 실패하면 error만 채워서 돌려준다.
// page: 2 이상이면 그 게시판의 더 지난 글 페이지를 읽는다
export async function collectOne(b, updatedAt = new Date().toISOString(), page = 1, trace) {
  const entry = { id: b.id, name: b.name, url: b.url, updatedAt, page };
  try {
    entry.posts = (await PARSERS[b.kind](b, { page, trace })).filter(p => p.title).slice(0, MAX_POSTS);
  } catch (e) {
    entry.posts = [];
    entry.error = String(e.message || e).slice(0, 200);
  }
  return entry;
}

// 모든 게시판을 동시에 읽는다.
export async function collect(list = BOARDS) {
  const updatedAt = new Date().toISOString();
  const boards = await Promise.all(list.map(b => collectOne(b, updatedAt)));
  return { updatedAt, boards };
}

// 클릭한 불펜 공개 글 한 건만 읽는다. 원문 HTML, 스크립트, 쿠키는 전달하지 않는다.
export async function bullpenPost(request, url) {
  const id=url.searchParams.get("id")||"";
  const fail=status=>Response.json({error:"unavailable"},{status,headers:{"Cache-Control":"no-store"}});
  if(request.method!=="GET")return fail(405);
  if(!/^\d{12,22}$/.test(id))return fail(400);
  const source=postSource(id);
  try {
    const signal=wait(12000);
    let next=new URL(source), r;
    for(let n=0;n<4;n++){
      r=await fetch(next.href,{redirect:"manual",signal,headers:{"User-Agent":UA,"Accept-Language":"ko-KR,ko;q=0.9"}});
      if(![301,302,303,307,308].includes(r.status))break;
      r.body?.cancel().catch(()=>{});
      next=new URL(r.headers.get("location"),next);
      if(next.origin!=="https://mlbpark.donga.com"||next.pathname!=="/mp/b.php"||next.searchParams.get("id")!==id||next.searchParams.get("b")!=="bullpen")return fail(404);
    }
    if(!r.ok||!r.body||!r.headers.get("content-type")?.includes("text/html"))return fail(r.status===404?404:502);
    const parts=[],comments=[];
    let found=false,blocked=0,current=null,buffer="",media=false;
    const decode=s=>s.replace(/&(#x?[\da-f]+|\w+);/gi,(raw,k)=>{
      if(Object.hasOwn(ENT,k))return ENT[k];
      if(k[0]!=="#")return raw;
      const cp=/^#x/i.test(k)?parseInt(k.slice(2),16):Number(k.slice(1));
      return cp>=0&&cp<=0x10ffff?String.fromCodePoint(cp):raw;
    });
    function flush(){
      const text=decode(buffer).replace(/[ \t]+\n/g,"\n").replace(/\n{3,}/g,"\n\n").trim();
      if(text)parts.push({text});
      buffer="";
    }
    const parser=new HTMLRewriter()
      .on("#contentDetail",{
        element(){found=true},
        text(t){if(!blocked&&buffer.length<100000)buffer+=t.text}
      })
      .on("#contentDetail *",{element(el){
        const tag=el.tagName;
        if(blocked)return;
        if(["script","style","noscript","button","template"].includes(tag)||/(^|\s)tool_cont(\s|$)/.test(el.getAttribute("class")||"")){
          blocked++;el.onEndTag(()=>blocked--);return;
        }
        if(["br","p","div","li","tr","blockquote"].includes(tag))buffer+="\n";
        if(["video","iframe","embed","object"].includes(tag))media=true;
        if(tag!=="img")return;
        if(parts.length>=100){media=true;return}
        for(const attr of ["data-src","data-original","src"]){
          const path=el.getAttribute(attr)?.trim();
          if(!path||path.length>2048)continue;
          try{
            const u=new URL(decode(path),source);
            if(!/^https?:$/.test(u.protocol)||!/(^|\.)donga\.com$/i.test(u.hostname)||u.username||u.password||u.port)continue;
            u.protocol="https:";
            const part={image:u.href};
            if(u.hostname==="simg.donga.com"&&!u.search&&photoPath.test(u.pathname))part.photo=u.pathname;
            flush();parts.push(part);return;
          }catch{}
        }
        media=true;
      }})
      .on(".reply_list .other_reply .txt",{element(el){
        current=comments.length<100?{author:"",text:""}:null;
        el.onEndTag(()=>{
          if(current&&current.text.trim())comments.push({author:decode(current.author.trim()),text:decode(current.text.trim())});
          current=null;
        });
      }})
      .on(".reply_list .other_reply .txt .name",{text(t){if(current&&current.author.length<120)current.author+=t.text}})
      .on(".reply_list .other_reply .txt .re_txt",{text(t){if(current&&current.text.length<5000)current.text+=t.text}})
      .on(".reply_list .other_reply .txt .re_txt br",{element(){if(current)current.text+="\n"}});
    const stream=parser.transform(r).body.getReader();
    let size=0;
    while(true){
      const chunk=await stream.read();
      if(chunk.done)break;
      if((size+=chunk.value.byteLength)>3000000){stream.cancel().catch(()=>{});return fail(502)}
    }
    flush();
    if(!found||(!parts.length&&!media))return fail(404);
    const photos=parts.map(p=>p.photo).filter(Boolean);
    if(photos.length&&typeof caches!=="undefined"){
      await caches.default.put(photoKey(url,id),new Response(JSON.stringify(photos),{headers:{"Cache-Control":"public, max-age=300"}})).catch(()=>{});
    }
    return Response.json({parts,comments,media},{headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  }catch{return fail(502)}
}


// 불펜 본문에서 확인한 공개 사진 경로만 처리한다. 외부 주소와 리디렉션은 받지 않는다.
const photoKey=(url,id)=>new URL("/_bullpen/photos/"+id,url.origin).href;
const postSource=id=>"https://mlbpark.donga.com/mp/b.php?b=bullpen&id="+id+"&m=view";
const photoPath=/^\/ugc\/MLBPARK\/Board\/(?:\d{2}\/){4}\d{8,32}(?:[._-][a-z0-9_-]{1,30})?\.(?:jpe?g|png|gif|webp|avif)$/i;
export async function bullpenPhoto(request,url){
  const fail=status=>new Response(null,{status,headers:{"Cache-Control":"no-store"}});
  const path=url.searchParams.get("path")||"";
  if(request.method!=="GET")return fail(405);
  const id=url.searchParams.get("id")||"";
  if(!/^\d{12,22}$/.test(id)||!photoPath.test(path))return fail(400);
  if(request.headers.get("Sec-Fetch-Site")==="cross-site")return fail(403);
  try{
    // 원문에서 실제로 참조하는 사진인지 확인하고 그 문서 주소로 출처를 표시한다.
    const saved=await caches.default.match(photoKey(url,id)).catch(()=>null);
    let paths;
    if(saved)paths=await saved.json();
    else{
      const article=await bullpenPost(request,url);
      if(!article.ok)return fail(404);
      paths=(await article.json()).parts.map(p=>p.photo).filter(Boolean);
    }
    if(!paths.includes(path))return fail(404);
    const r=await fetch("https://simg.donga.com"+path,{redirect:"manual",signal:wait(15000),
      headers:{Referer:postSource(id),Accept:"image/avif,image/webp,image/png,image/jpeg,image/gif"}});
    const type=(r.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
    const max=16*1024*1024;
    if(r.status!==200||!r.body||!/^image\/(jpeg|png|gif|webp|avif)$/.test(type)||Number(r.headers.get("content-length"))>max){
      r.body?.cancel().catch(()=>{});
      return fail(502);
    }
    let size=0;
    const reader=r.body.getReader();
    const limited=new ReadableStream({
      async pull(out){
        const {done,value}=await reader.read();
        if(done){out.close();return}
        if((size+=value.byteLength)>max){out.error(Error("photo too large"));await reader.cancel();return}
        out.enqueue(value);
      },
      cancel(reason){return reader.cancel(reason)}
    });
    return new Response(limited,{headers:{
      "Content-Type":type,"X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin",
      "Cache-Control":"private, max-age=3600","Content-Security-Policy":"default-src 'none'; sandbox"
    }});
  }catch{return fail(502)}
}
