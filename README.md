# 모아게시판

[모아 게시판](https://moa-board.copoon99.workers.dev/)은 디시 4개 갤러리와 엠팍 불펜의 최근 글·인기글을 표시한다.

- 새로고침 버튼(PC는 R)을 누르면 최근 글 5개 목록과 인기글 7개 목록을 함께 요청한다. 처음 열거나 탭을 바꾸면 마지막으로 저장된 글을 읽는다. 아래로 스크롤할 때 지난 글은 별도로 불러온다.
- 시간 표기만 1분 간격으로 바뀐다. Cloudflare Cron과 GitHub Actions 예약은 사용하지 않는다.
- [수집 상태](https://moa-board.copoon99.workers.dev/status)에서 마지막 직접 수집 결과와 게시판별 백업 시간을 확인할 수 있다.

## 디시 직접 수집이 실패했을 때

[GitHub 수집 화면](https://github.com/copoon99-create/moa-board/actions/workflows/scrape.yml)에서 Run workflow → main → Run workflow를 누른다. 수집과 배포가 완료된 후 모아에서 ‘결과 확인’을 누르면 저장본만 불러온다.

### 선택: 모아 버튼으로 GitHub 수집까지 요청

1. GitHub에서 moa-board 저장소만 선택한 fine-grained token을 발급한다. Actions 권한은 Read and write로 설정한다.
2. Cloudflare Workers & Pages → moa-board → Settings → Variables and Secrets에서 Secret 두 개를 설정하고 배포한다. MOA_GITHUB_TOKEN에는 위 토큰을 넣는다. MOA_REFRESH_KEY에는 별도로 생성한 임의의 긴 문자열(예: 영문·숫자 32자)을 넣는다. 둘 다 저장소나 게시글에 기록하지 않는다.
3. 모아 설정 → 디시 수동 수집 연결에서 MOA_REFRESH_KEY 값만 입력한다. 이 값은 현재 페이지 메모리에서만 사용한다. GitHub 토큰은 모아 화면에 입력하지 않는다.
4. 직접 수집 실패 시 버튼에서 시작한 작업에 한해서만 GitHub 수집을 요청하고 배포 여부를 잠시 확인한다. 60초 내 중복 실행은 거부한다. 결과 확인은 새 수집을 시작하지 않는다.
