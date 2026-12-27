# 모아게시판

디시 마블 스냅·보호직·특이점·AI 활용과 엠팍 불펜의 최근 글과 인기글을 한 화면에서 확인한다.

- `worker/index.js`: Cloudflare Workers에서 게시판 목록을 수집하고 마지막 성공 결과를 보관한다. [디시 직접 수집 상태](https://moa-board.copoon99.workers.dev/status)는 백업을 제외한 결과다.
- `scrape.py`: 최근 글 5개 목록과 인기글 7개 목록을 각각 수집해 `posts.json`에 저장한다.
- `.github/workflows/scrape.yml`: 매시 02·07·12·17·22·27·32·37·42·47·52·57분에 백업 수집을 예약한다. GitHub Actions 대기와 사이트 배포 시간에 따라 실제 반영 시각은 달라질 수 있다.
- `index.html`: [모아 게시판](https://moa-board.copoon99.workers.dev/)에서 직접 수집한 목록과 백업을 게시판별로 비교해 표시한다.
