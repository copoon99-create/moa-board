# 모아게시판

[모아 게시판](https://moa-board.copoon99.workers.dev/)은 디시 4개 갤러리와 엠팍 불펜의 최근 글·인기글을 표시한다.

- 새로고침 버튼(PC는 R)을 누르면 최근 글 5개 목록과 인기글 7개 목록을 함께 요청한다. 처음 열거나 탭을 바꾸면 마지막으로 저장된 글을 읽는다. 아래로 스크롤할 때 지난 글은 별도로 불러온다.
- 시간 표기만 1분 간격으로 바뀐다. Cloudflare Cron과 GitHub Actions 예약은 사용하지 않는다.
- [수집 상태](https://moa-board.copoon99.workers.dev/status)에서 마지막 직접 수집 결과와 게시판별 백업 시간을 확인할 수 있다.

## 디시 직접 수집이 실패했을 때

[GitHub 수집 화면](https://github.com/copoon99-create/moa-board/actions/workflows/scrape.yml)에서 Run workflow → main → Run workflow를 누른다. 수집과 배포가 완료된 후 모아에서 ‘결과 확인’을 누르면 저장본만 불러온다.

### 모아 버튼에 개인 GitHub 앱 연결

1. 모아를 쓰는 브라우저에서 [연결 화면](https://moa-board.copoon99.workers.dev/connect)을 연다. GitHub 로그인 계정은 copoon99-create여야 한다.
2. GitHub에서 비공개 앱 생성 후 Only select repositories → moa-board → Install을 선택한다. 설치 후 모아에 돌아오지 않으면 같은 브라우저에서 연결 화면의 ‘이미 설치했다면 연결 확인’을 누른다.
3. 연결 완료 후 모아 새로고침을 누른다. 디시 직접 수집이 실패할 때만 저장소 하나로 제한한 GitHub Actions 실행을 요청한다. 등록이나 설치 자체는 새 글을 수집하지 않는다.
4. 발급된 앱 키는 해당 브라우저의 임의 쿠키에 연결된 서버 저장소에만 유지하며 설치 확인 전 1시간, 확인 후 90일 뒤 삭제한다. 쿠키를 지우면 다시 연결이 필요하다. 권한을 철회하려면 GitHub 설정 → Developer settings → GitHub Apps에서 해당 앱을 삭제한다. 재연결 전 기존 앱도 정리한다.

### 대안: 기존 서버 키 방식

1. GitHub에서 moa-board 저장소만 선택한 fine-grained token을 발급한다. Actions 권한은 Read and write로 설정한다.
2. Cloudflare Workers & Pages → moa-board → Settings → Variables and Secrets에서 Secret 두 개를 설정하고 배포한다. MOA_GITHUB_TOKEN에는 위 토큰을 넣는다. MOA_REFRESH_KEY에는 별도로 생성한 임의의 긴 문자열(예: 영문·숫자 32자)을 넣는다. 둘 다 저장소나 게시글에 기록하지 않는다.
3. 모아 설정 → 디시 수동 수집 연결에서 MOA_REFRESH_KEY 값만 입력한다. 이 값은 현재 페이지 메모리에서만 사용한다. GitHub 토큰은 모아 화면에 입력하지 않는다.
4. 직접 수집 실패 시 버튼에서 시작한 작업에 한해서만 GitHub 수집을 요청하고 배포 여부를 잠시 확인한다. 60초 내 중복 실행은 거부한다. 결과 확인은 새 수집을 시작하지 않는다.
