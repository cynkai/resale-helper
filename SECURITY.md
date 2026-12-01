# 보안

이 앱은 **내 컴퓨터에서만 쓰는 1인용 도구**다. 로그인이 없고, 서버는 `127.0.0.1`에만 열린다. 인터넷이나 공유 네트워크에 공개 배포하는 것은 지원하지 않는다.

## 무엇을 막는가

| 위협 | 막는 방법 | 확인하는 테스트 |
|---|---|---|
| 내가 방문한 웹사이트가 DNS 리바인딩으로 이 앱을 읽거나 조작 | 모든 요청의 `Host`가 `localhost`·`*.localhost`·`127.0.0.1`·`[::1]`이 아니면 403 (`src/proxy.ts`, `src/lib/host.ts`) | `tests/unit/safety.test.ts`, E2E "localhost가 아닌 Host…" |
| 웹사이트가 브라우저를 통해 가져오기 API에 쓰기 요청 | `Origin` 검사(등록한 확장 한 개 또는 Origin 없는 로컬 도구만), 토큰 필수, CORS `*` 없음 (`src/lib/import/access.ts`) | `tests/unit/safety.test.ts`, E2E "가져오기 API…" |
| 토큰 유출 | 원문은 만든 직후 한 번만 표시, DB에는 SHA-256 해시만, 상수 시간 비교, 응답·오류·로그·내보내기에 넣지 않음 | `tests/unit/safety.test.ts`, `tests/unit/full-export.test.ts` |
| 주입된 스크립트 실행, 외부로의 전송 | 요청마다 새 nonce로만 스크립트를 허용하는 CSP(스크립트에 `unsafe-inline` 없음, 운영 빌드에 `unsafe-eval` 없음. 스타일은 Next.js 때문에 인라인 허용), `connect-src 'self'` (`src/lib/security-headers.ts`) | `tests/unit/safety.test.ts`, E2E "보안 헤더…" |
| 다른 사이트가 이 앱을 프레임에 넣어 클릭 유도 | `frame-ancestors 'none'`, `X-Frame-Options: DENY` | E2E "보안 헤더…" |
| 다른 웹사이트가 `<img>`·`<script>` 태그로 이 앱의 응답(백업 파일, 내보내기 등)을 끌어다 쓰기 | 모든 응답에 `Cross-Origin-Resource-Policy: same-origin`. 본문은 원래도 동일 출처 정책으로 읽을 수 없지만, 브라우저가 응답 자체를 다른 사이트에 넘겨주지 않게 해 부채널을 한 번 더 막는다 | `tests/unit/security-headers.test.ts`, E2E "보안 헤더…" |
| 다른 웹사이트가 내 브라우저로 화면의 폼(서버 액션)을 대신 제출해 물건을 지우거나 바꾸기(CSRF) | 두 겹: 프록시가 `Sec-Fetch-Site`가 `cross-site`·`same-site`인 쓰기 요청(POST 등)을 403으로 먼저 거절하고, 헤더가 없어도 Next.js 서버 액션이 `Origin`과 `Host`가 다르면 중단한다. 다른 사이트의 링크로 화면을 여는 것(GET)은 막지 않는다 | `tests/unit/security-headers.test.ts`, E2E "CSRF…"(같은 출처 대조 포함) |
| 다른 웹사이트가 태그·폼으로 이 앱의 API(내보내기, 백업, 서지정보 조회)를 대신 부르게 하기 | 브라우저가 붙이는 `Sec-Fetch-Site`가 `cross-site`·`same-site`인 `/api/` 요청은 서버가 일하기 전에 403(`src/proxy.ts`). 이 앱 화면에서 누른 링크(`same-origin`)와 주소창 직접 입력(`none`), 헤더를 보내지 않는 로컬 도구는 통과. 가져오기 API는 자체 검사(Origin·토큰)를 거친다 | `tests/unit/security-headers.test.ts`, E2E "보안 헤더…" |
| 원문 URL로 나갈 때 이 앱의 주소 노출 | `Referrer-Policy: no-referrer`, 링크에 `noopener noreferrer` | E2E "보안 헤더…" |
| 서버가 임의 주소로 요청(SSRF) | 사용자가 넣은 원문 URL을 서버가 요청하지 않는다. 서버가 접속하는 곳은 코드에 고정된 서지정보 API 두 곳(`openlibrary.org`, `www.nl.go.kr`)뿐 | `tests/unit/safety.test.ts` "서버가 밖으로 나가는 곳" |
| CSV·가져오기로 잘못된 자료 유입 | 모든 경로가 같은 검증(`price-input.ts`)과 저장 함수(`insertPrice`)를 거친다. `VERIFIED_SALE`은 어떤 입력 경로로도 만들 수 없다 | `tests/unit/data.test.ts`, `tests/unit/safety.test.ts` |
| 개인정보 수집 | 판매자 닉네임·연락처·프로필·위치를 받을 칸이 스키마에 없다. 가져오기 API는 모르는 필드가 있으면 그 행을 거부 | `tests/unit/safety.test.ts`, `extension/tests/` |
| 물건 사진에 남은 촬영 위치(GPS)·기기 정보가 DB·백업·내려받은 사진으로 퍼짐 | 저장하기 전에 서버가 픽셀만 다시 인코딩한 JPEG로 바꾼다. EXIF·XMP·IPTC·색 프로필을 하나도 남기지 않고(방향은 픽셀에 반영), 원래 파일 이름도 저장하지 않는다 (`src/lib/photos/process.ts`) | `tests/unit/photo-process.test.ts`, E2E "올린 사진은 위치 정보를 지운…" |
| 사진으로 꾸민 다른 파일(스크립트가 든 SVG 등)이나 화소 수로 메모리를 채우는 이미지 | 브라우저가 알려 준 형식·확장자를 믿지 않고 파일 서명으로 JPEG·PNG·WebP만 이미지 라이브러리에 넘긴다. 20MB 또는 1억 2천만 화소를 넘으면 풀기 전에 거절. 내주는 사진은 항상 서버가 만든 `image/jpeg`(`nosniff`) | `tests/unit/photo-process.test.ts`, E2E "올린 사진은…" |
| 다른 모드·휴지통의 물건 사진을 주소로 열거나 다른 웹사이트가 끌어다 쓰기 | 사진 주소(`/api/items/[id]/photos/[photoId]`)는 현재 모드의 살아 있는 물건 번호와 사진이 맞을 때만 내준다. `/api/` 교차 사이트 요청 거절과 CORP `same-origin`을 그대로 따른다 | `tests/unit/photos.test.ts`, E2E "다른 모드·휴지통·다른 웹사이트…" |

## 막지 않는 것 (범위 밖)

- **같은 컴퓨터의 다른 프로그램·다른 사용자.** DB 파일(`data/resale.db`)은 암호화하지 않는다. 내 계정으로 실행되는 프로그램은 이 파일을 읽을 수 있다. 가져오기 토큰을 아는 로컬 프로그램은 물건 목록을 읽고 가격 자료를 추가할 수 있다.
- **브라우저 확장.** 내 브라우저에 설치된 다른 확장은 이 앱의 화면을 읽을 수 있다.
- **백업 파일과 내보내기 파일.** 내려받은 뒤의 보관은 사용자의 몫이다. DB 백업에는 물건 사진도 들어 있다.
- **사진에 찍힌 내용.** 사진 속 정보(메타데이터)는 지우지만, 배경에 찍힌 집 안·송장·얼굴 같은 그림 자체는 그대로다. 판매글에 올리기 전에 직접 확인한다.
- **외부에 공개된 배포.** 인증이 없으므로 `127.0.0.1` 밖에 여는 구성은 안전하지 않다.

## 브라우저 확장 "직접 담기"

권한은 `activeTab`, `scripting`, `storage`와 로컬 앱 주소(`http://127.0.0.1:3000/*`)뿐이다. 백그라운드·콘텐츠 스크립트가 없고, 사용자가 누른 탭 하나를 한 번 읽는다. 이유와 결정은 [docs/integrations.md](docs/integrations.md).

## 가져오기 API 사용 기록

가져오기 API로 온 요청은 통과·거부 모두 설정 화면에 남는다. 토큰과 요청 본문은 기록하지 않는다. 모르는 Origin이나 쓰지 않은 시각의 요청이 보이면 토큰을 폐기한다.

## 취약점을 찾았다면

공개 이슈에 재현 방법을 그대로 적지 말고, 이 저장소의 **Security 탭 → Report a vulnerability**(GitHub 비공개 취약점 신고)를 이용해 달라. 그 메뉴가 보이지 않으면 세부 내용 없이 "보안 문의"라는 제목의 이슈만 열어 달라.
