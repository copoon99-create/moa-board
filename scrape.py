"""모아의 최근 글 5개 목록과 인기글 7개 목록을 posts.json에 따로 보관한다."""
import json, re, sys, time
from datetime import datetime, timedelta, timezone
from urllib.parse import urljoin, urlsplit, parse_qs

import requests
from bs4 import BeautifulSoup

KST = timezone(timedelta(hours=9))
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/128.0 Safari/537.36")
MAX_POSTS = 30

# 게시판 목록: 바꾸려면 여기만 고치면 된다.
BOARDS = [
    {"id": "fm-realestate", "name": "부동산", "kind": "fmkorea", "key": "realestate",
     "url": "https://m.fmkorea.com/realestate"},
    {"id": "dc-marvelsnap", "name": "마블 스냅 갤러리", "kind": "dc", "key": "marvelsnap",
     "url": "https://m.dcinside.com/board/marvelsnap"},
    {"id": "dc-bh", "name": "보호직 갤러리", "kind": "dc", "key": "bh",
     "url": "https://m.dcinside.com/board/bh"},
    {"id": "dc-thesingularity", "name": "특이점이 온다 갤러리", "kind": "dc", "key": "thesingularity",
     "url": "https://m.dcinside.com/board/thesingularity"},
    {"id": "mlb-bullpen", "name": "불펜", "kind": "mlbpark", "key": "bullpen",
     "url": "https://mlbpark.donga.com/mp/b.php?b=bullpen"},
    {"id": "dc-ai_utilize", "name": "AI 활용 갤러리", "kind": "dc", "key": "ai_utilize",
     "url": "https://m.dcinside.com/board/ai_utilize"},
]

HOT = [
    dict(b, id="hot-" + b["id"], name=b["name"].replace(" 갤러리", " 개념글"),
         recommend=True, url=b["url"] + "?recommend=1")
    for b in BOARDS if b["kind"] == "dc"
] + [
    dict(id="hot-mlb-" + key, name="불펜 최다" + label, kind="mlbpark",
         key="bullpen", best=key, url="https://mlbpark.donga.com/mp/best.php?b=bullpen&m=" + key)
    for key, label in (("like", "추천"), ("view", "조회"), ("reply", "댓글"))
]

S = requests.Session()
S.headers.update({"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9"})


def get(url, **kw):
    r = S.get(url, timeout=20, **kw)
    r.raise_for_status()
    if kw.get("params", {}).get("exception_mode") == "recommend" and "exception_mode=recommend" not in r.url:
        raise RuntimeError("개념글 필터가 해제된 주소")
    if kw.get("params", {}).get("recommend") == "1" and parse_qs(urlsplit(r.url).query).get("recommend") != ["1"]:
        raise RuntimeError("모바일 개념글 필터 해제")
    if not r.encoding or r.encoding.lower() == "iso-8859-1":
        r.encoding = r.apparent_encoding
    return BeautifulSoup(r.text, "html.parser")


def txt(el):
    return el.get_text(" ", strip=True) if el else ""


def num(s):
    m = re.search(r"\d+", s or "")
    return int(m.group()) if m else 0


def parse_time(s):
    """'2026-10-04 12:30:11', '2026.10.04', '12:30', '12:30:11', '10.04', '10/04' -> ISO(KST)."""
    s = (s or "").strip()
    now = datetime.now(KST)
    m = re.search(r"(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?", s)
    if m:
        y, mo, d, h, mi, se = (int(x) if x else 0 for x in m.groups())
        return datetime(y, mo, d, h, mi, se, tzinfo=KST).isoformat()
    m = re.search(r"(\d{2})[.\-/](\d{2})[.\-/](\d{2})", s)  # 26.10.04
    if m:
        y, mo, d = (int(x) for x in m.groups())
        return datetime(2000 + y, mo, d, tzinfo=KST).isoformat()
    m = re.search(r"^(\d{1,2}):(\d{2})(?::(\d{2}))?$", s)
    if m:
        h, mi, se = (int(x) if x else 0 for x in m.groups())
        t = now.replace(hour=h, minute=mi, second=se, microsecond=0)
        if t > now + timedelta(minutes=5):
            t -= timedelta(days=1)
        return t.isoformat()
    m = re.search(r"^(\d{1,2})[.\-/](\d{1,2})$", s)
    if m:
        mo, d = (int(x) for x in m.groups())
        t = now.replace(month=mo, day=d, hour=0, minute=0, second=0, microsecond=0)
        if t > now:
            t = t.replace(year=t.year - 1)
        return t.isoformat()
    m = re.search(r"(\d+)\s*분\s*전", s)
    if m:
        return (now - timedelta(minutes=int(m.group(1)))).replace(microsecond=0).isoformat()
    m = re.search(r"(\d+)\s*시간\s*전", s)
    if m:
        return (now - timedelta(hours=int(m.group(1)))).replace(microsecond=0).isoformat()
    return ""


def dc_mobile(soup, key):
    posts, seen = [], set()
    for a in soup.select(".gall-detail-lst a.lt[href]"):
        path = urlsplit(urljoin("https://m.dcinside.com/", a["href"]))
        match = re.fullmatch(r"/board/" + re.escape(key) + r"/(\d+)/?", path.path)
        if path.hostname != "m.dcinside.com" or not match or match[1] in seen:
            continue
        row = a.find_parent("li") or a
        title = txt(a.select_one(".subjectin"))
        if not title or row.select_one(".sp-lst-notice, .icon_notice, .notice"):
            continue
        info = [txt(n) for n in row.select(".ginfo li")]
        i = next((i for i, t in enumerate(info) if re.fullmatch(
            r"\d{1,2}:\d{2}(?::\d{2})?|(?:\d{2,4}[.-])?\d{1,2}[.-]\d{1,2}|\d+\s*(?:분|시간)\s*전", t)), None)
        if i is None:
            continue
        seen.add(match[1])
        posts.append({
            "title": title, "url": f"https://m.dcinside.com/board/{key}/{match[1]}",
            "author": re.sub(r"\([\d.]+\)$", "", info[i-1]) if i else "",
            "time": parse_time(info[i]), "comments": num(txt(row.select_one("span.ct, span.cton"))),
            "head": "", "media": "", "likes": num(next((t for t in info if "추천" in t), "")),
        })
    return posts


def dc_read(label, url, params, errors):
    try:
        return get(url, params=params)
    except requests.HTTPError as e:
        status = e.response.status_code
        if status in (401, 403, 429):
            raise RuntimeError(f"{label} HTTP {status}") from e
        errors.append(f"{label} HTTP {status}")
    except requests.RequestException as e:
        errors.append(f"{label} {type(e).__name__}")
    except RuntimeError as e:
        errors.append(f"{label} {e}")
    return None


def dc(b):
    errors = []
    key = b["key"]
    params = {"id": key}
    if b.get("recommend"):
        params["exception_mode"] = "recommend"
    # 일반 갤러리 주소에서 마이너 갤러리로 이동하면 개념글 필터가 사라질 수 있다.
    for base in ("https://gall.dcinside.com/mgallery/board/lists/",
                 "https://gall.dcinside.com/board/lists/",
                 "https://gall.dcinside.com/mini/board/lists/"):
        label = "PC마이너" if "/mgallery/" in base else "PC미니" if "/mini/" in base else "PC일반"
        soup = dc_read(label, base, params, errors)
        if soup is None:
            continue
        rows = soup.select("tr.ub-content, tr:has(td.gall_num):has(td.gall_tit)")
        if not rows:
            errors.append(f"{label} 목록 없음")
            continue
        posts = []
        for tr in rows:
            no = txt(tr.select_one("td.gall_num"))
            subj = txt(tr.select_one("td.gall_subject"))
            if (not no.isdigit() or "notice" in (tr.get("data-type") or "")
                    or tr.select_one("em.icon_notice") or subj in ("공지", "설문", "AD")):
                continue  # 공지, 설문, AD
            a = tr.select_one("td.gall_tit a[href*='no=']")
            if not a:
                continue
            for junk in a.select("em, span.reply_num"):
                junk.extract()
            w = tr.select_one("td.gall_writer")
            d = tr.select_one("td.gall_date")
            posts.append({
                "title": txt(a),
                "url": f"https://m.dcinside.com/board/{key}/{no}",
                "author": (w.get("data-nick") if w else "") or txt(w),
                "time": parse_time((d.get("title") if d else "") or txt(d)),
                "comments": num(txt(tr.select_one("span.reply_num"))),
                "head": subj if subj != "일반" else "",
                "likes": num(txt(tr.select_one("td.gall_recommend"))),
                "media": "video" if "movie" in tr.get("data-type", "") else
                         "pic" if re.search("pic|img", tr.get("data-type", "")) else "",
            })
        if posts:
            t = txt(soup.select_one("title")).split(" - ")[0].strip()
            if t:
                print(f"    갤러리 이름: {t}")
            return posts
        errors.append(f"{label} 글 형식 불일치")
    mobile = dc_read("모바일", f"https://m.dcinside.com/board/{key}",
                     {"recommend": "1"} if b.get("recommend") else {}, errors)
    if mobile is not None:
        posts = dc_mobile(mobile, key)
        if posts:
            return posts
        errors.append("모바일 목록 없음")
    raise RuntimeError(", ".join(errors))


MOBILE_UA = ("Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 "
             "(KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36")


def fmkorea(b):
    """RSS -> PC 목록 -> 모바일 목록 순서로 시도. 펨코는 해외 서버 접속을 자주 막는다."""
    errors = []
    for f in (fmkorea_rss, fmkorea_list_pc, fmkorea_list_mobile):
        try:
            return f(b["key"])
        except Exception as e:
            errors.append(f"{f.__name__}: {e}")
    raise RuntimeError(" / ".join(errors))


def fmkorea_rss(key):
    r = S.get("https://www.fmkorea.com/index.php", params={"mid": key, "act": "rss"}, timeout=20,
              headers={"Referer": "https://www.fmkorea.com/"})
    r.raise_for_status()
    soup = BeautifulSoup(r.content, "xml" if _has_lxml() else "html.parser")
    posts = []
    for it in soup.find_all("item"):
        link = txt(it.find("link")) or (it.find("guid") and txt(it.find("guid")))
        pub = txt(it.find("pubDate"))
        try:
            from email.utils import parsedate_to_datetime
            t = parsedate_to_datetime(pub).astimezone(KST).isoformat()
        except Exception:
            t = ""
        posts.append({"title": txt(it.find("title")), "url": link,
                      "author": txt(it.find("dc:creator") or it.find("creator") or it.find("author")),
                      "time": t, "comments": 0})
    if not posts:
        raise RuntimeError("RSS 비어 있음")
    return posts


def _has_lxml():
    try:
        import lxml  # noqa: F401
        return True
    except ImportError:
        return False


def fmkorea_list_mobile(key):
    soup = get(f"https://m.fmkorea.com/{key}",
               headers={"User-Agent": MOBILE_UA, "Referer": "https://m.fmkorea.com/"})
    return fmkorea_parse(soup)


def fmkorea_list_pc(key):
    soup = get("https://www.fmkorea.com/index.php", params={"mid": key},
               headers={"Referer": "https://www.fmkorea.com/"})
    return fmkorea_parse(soup)


def fmkorea_parse(soup):
    posts = []
    for tr in soup.select("table.bd_lst tbody tr:not(.notice)"):
        a = tr.select_one("td.title a[href]")
        if not a:
            continue
        rc = tr.select_one("a.replyNum")
        title = txt(a)
        posts.append({
            "title": title,
            "url": urljoin("https://m.fmkorea.com/", a["href"]),
            "author": txt(tr.select_one("td.author")),
            "time": parse_time(txt(tr.select_one("td.time"))),
            "comments": num(txt(rc)),
        })
    if not posts:  # 웹진형 목록
        for li in soup.select("li.li"):
            a = li.select_one("h3.title a[href]")
            if not a:
                continue
            rc = a.select_one(".comment_count")
            if rc:
                rc.extract()
            posts.append({
                "title": txt(a),
                "url": urljoin("https://m.fmkorea.com/", a["href"]),
                "author": txt(li.select_one(".author")).lstrip("/ "),
                "time": parse_time(txt(li.select_one(".regdate"))),
                "comments": num(txt(rc)),
            })
    if not posts:
        title = txt(soup.select_one("title"))
        raise RuntimeError(f"목록을 찾지 못함 (페이지 제목: {title[:40]})")
    return posts


def mlbpark(b):
    if b.get("best"):
        soup = get(b["url"])
    else:
        soup = get("https://mlbpark.donga.com/mp/b.php", params={"b": b["key"], "m": "list"})
    posts = []
    for tr in soup.select("table.tbl_type01 tbody tr"):
        tds = tr.find_all("td")
        if not tds or not txt(tds[0]).isdigit():
            continue
        a = tr.select_one("a.txt[href]") or tr.select_one("td.t_left a[href]")
        if not a:
            continue
        posts.append({
            "title": a.get("alt") or txt(a),
            "url": urljoin("https://mlbpark.donga.com/", a["href"]),
            "author": txt(tr.select_one(".nick")),
            "time": parse_time(txt(tr.select_one(".date"))),
            "comments": num(txt(tr.select_one(".replycnt"))),
            "head": txt(tr.select_one(".list_word")),
            "media": "pic" if tr.select_one(".icon_img") else "",
        })
    if not posts:
        raise RuntimeError("엠팍 목록을 찾지 못함")
    return posts[:20] if b.get("best") else posts


PARSERS = {"dc": dc, "fmkorea": fmkorea, "mlbpark": mlbpark}


def collect(boards, old, recent=None):
    result = []
    for b in boards:
        # 화면에서 제외한 펨코의 세 번의 연결 대기가 나머지 게시판을 지연시키지 않게 한다.
        if b["kind"] == "fmkorea":
            continue
        normal = (recent or {}).get(b["id"].removeprefix("hot-"), set())

        def duplicate(items):
            return bool(b.get("recommend") and normal and items and
                        sum(p["url"] in normal for p in items) >= 0.9 * len(items))

        started = time.monotonic()
        entry = {"id": b["id"], "name": b["name"], "url": b["url"]}
        try:
            posts = [p for p in PARSERS[b["kind"]](b) if p["title"]][:MAX_POSTS]
            if not posts:
                raise RuntimeError("빈 목록")
            if duplicate(posts):
                raise RuntimeError("개념글과 일반 목록이 동일함")
            entry.update(posts=posts, updatedAt=datetime.now(KST).replace(microsecond=0).isoformat())
            print(f"[ok] {b['name']}: {len(posts)}개")
        except Exception as e:  # 실패하면 지난번 글을 유지하고 오류만 기록
            prev = old.get(b["id"], {})
            if duplicate(prev.get("posts", [])) or (b.get("recommend") and not prev.get("verified")):
                prev = {}
            entry.update(posts=prev.get("posts", []), updatedAt=prev.get("updatedAt", ""),
                         error=f"{type(e).__name__}: {e}"[:200])
            print(f"[실패] {b['name']}: {e}", file=sys.stderr)
        print(f"[수집 시간] {b['id']} {time.monotonic()-started:.2f}초 · 마지막 성공 {entry['updatedAt'] or '없음'}", flush=True)
        if b.get("recommend") and entry["posts"]:
            entry["verified"] = True
        result.append(entry)
        time.sleep(1.5)
    return result


def main(out="posts.json"):
    try:
        with open(out, encoding="utf-8") as f:
            saved = json.load(f)
        old = {x["id"]: x for k in ("boards", "hot") for x in saved.get(k, [])}
    except (OSError, ValueError, KeyError):
        old = {}
    started = datetime.now(KST).replace(microsecond=0).isoformat()
    boards = collect(BOARDS, old)
    recent = {d["id"]: {p["url"] for p in d["posts"]} for d in boards}
    result = {"boards": boards, "hot": collect(HOT, old, recent)}
    now = datetime.now(KST).replace(microsecond=0).isoformat()
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"startedAt": started, "updatedAt": now, **result}, f, ensure_ascii=False, indent=1)
    failed = [b["id"] for group in result.values() for b in group if "dc-" in b["id"] and b.get("error")]
    if failed:
        print("::warning::디시 수집 실패 (이전 목록 유지): " + ", ".join(failed), flush=True)


if __name__ == "__main__":
    main(*sys.argv[1:])
