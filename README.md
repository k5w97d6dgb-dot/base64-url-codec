# Base64 · URL 인코더/디코더 (`base64-url-codec`)

Base64(RFC 4648 §4) · Base64URL(RFC 4648 §5 · JWT) · URL 인코딩(RFC 3986 / WHATWG)을 한 화면에서 변환하고, 잘못된 입력의 위치와 원인까지 알려 주는 100% 브라우저 로컬 처리 웹 도구입니다.
서버·백엔드·외부 라이브러리·CDN·분석 도구가 없습니다.

- 라이브: https://k5w97d6dgb-dot.github.io/base64-url-codec/
- 저장소: https://github.com/k5w97d6dgb-dot/base64-url-codec
- 제작: 디지털 꿀팁 연구소 (Digital Tips Lab)

## 기능

- **Base64 (RFC 4648 §4) 인코딩/디코딩**
  - 패딩 `=` 포함(기본 켬) 또는 생략(끔)
  - 76자 줄바꿈(MIME 스타일, LF) 옵션
  - 디코딩 시 공백·개행 무시(기본 켬): 줄바꿈된 결과를 붙여넣어도 그대로 풀림
- **Base64URL (RFC 4648 §5 · JWT) 인코딩/디코딩**
  - `+` → `-`, `/` → `_`, 패딩 `=`는 기본 생략(옵션으로 포함)
  - 디코딩은 패딩 유무 모두 허용, 패딩 없음 경고는 Base64URL에서 생략
- **URL 인코딩/디코딩 (RFC 3986 / WHATWG)**
  - `encodeURIComponent` — 값 하나 (유지: `A–Z a–z 0–9 - _ . ! &#126; * ' ( )`)
  - `encodeURI` — 전체 URL (유지: 위 + `; , / ? : @ & = + $ #`)
  - 폼 방식 `application/x-www-form-urlencoded` — 공백 `+` ↔ `%20` 옵션, `URLSearchParams`와 같은 문자 집합
  - 디코딩의 `encodeURI` 방식은 `decodeURI`처럼 예약 문자(`%2F`, `%23` 등)를 그대로 유지
- **오류 진단 — 정확한 위치와 원인**
  - Base64 알파벳에 없는 문자: 줄·칸·전체 위치·문자·해결 힌트
  - 표준↔URL 문자표 혼용 힌트: 표준 모드에 `-`/`_` → Base64URL 전환 제안, Base64URL 모드에 `+`/`/` → Base64 전환 제안
  - 길이 오류: 4로 나눈 나머지 1, 패딩이 있는데 길이가 4의 배수가 아닌 경우
  - 패딩 오류: 중간의 `=`, 3개 이상의 `=`
  - 깨진 UTF-8 바이트: 0-based 바이트 오프셋·16진수 값·끊긴 위치·원문의 줄·칸 + 헥사 미리보기
  - 잘못된 `%HH`: 문제가 된 `%`의 줄·칸과 잘못된 자리 설명
  - 짝 없는 서로게이트: URL 인코딩은 오류, Base64는 U+FFFD 대체 경고
- **이중 인코딩(`%25XX`) 감지 경고**
  - URL 디코딩 입력에 `%25XX` 패턴 → 입력 경고
  - 디코딩 결과에 `%XX` 잔존 → 결과 경고 (encodeURI 방식은 제외)
  - URL 인코딩 입력에 이미 `%XX` 존재 → 인코딩 전 미리 경고
- **UTF-8 바이트 헥사 미리보기 · 크기 변화율**
  - 입력(또는 디코딩된) 바이트를 `EC 95 88 …` 16진수로 표시, 앞 64바이트까지
  - 원본 UTF-8 바이트 → 결과 UTF-8 바이트와 변화율(`+40.0%`, `-37.5%`) 표시
- **Base64는 암호화가 아님** 경고 배너 (role="note")
- **예시 프리셋 4종**: 한글+이모지, URL 쿼리, JWT 페이로드, 이중 인코딩
- **버튼**: 복사 · 입력/출력 교체(⇅, 방향 반전) · 초기화 · TXT 리포트 저장
- 라이트/다크 자동(`prefers-color-scheme`) + 수동 전환, 반응형(390px 가로 넘침 0), 키보드 접근
- 입력 상한 200,000자, 초과 시 `{ error: 'TOO_LARGE' }` 즉시 안내

## 변환 규칙

### Base64 바이트 변환

- 바이트 3개를 6비트씩 나눠 4글자로 바꿉니다. 표준 알파벳은 `A–Z a–z 0–9 + /`, Base64URL은 `A–Z a–z 0–9 - _`입니다.
- 패딩 `=`는 바이트 수가 3의 배수가 아닐 때 1–2개 붙습니다. 패딩을 끄면 끝의 `=`를 생략합니다.
- 76자 줄바꿈은 패딩을 포함한 결과 문자열을 76글자마다 LF(`\n`)로 나눕니다.
- 디코딩은 공백·줄바꿈(유니코드 공백 포함)을 옵션에 따라 건너뜁니다. 길이를 4로 나눈 나머지가 1이면 오류, 2나 3이면 패딩 생략으로 해석하며 표준 Base64에서는 `MISSING_PADDING` 경고를 냅니다.
- `+/8=` 경계 바이트: `[0xFB, 0xFF]`는 표준 Base64로 `+/8=`, Base64URL로 `-_8=`(패딩 포함) 또는 `-_8`입니다. UTF-8 텍스트가 아니므로 텍스트 디코딩은 `INVALID_UTF8`로 안내하고 헥사 미리보기 `FB FF`를 보여 줍니다.

### URL 인코딩 문자 집합

| 방식 | 이스케이프하지 않는 문자 | 공백 |
| --- | --- | --- |
| `encodeURIComponent` | `A–Z a–z 0–9 - _ . ! &#126; * ' ( )` | `%20` |
| `encodeURI` | 위 + `; , / ? : @ & = + $ #` | `%20` |
| 폼 방식 | `A–Z a–z 0–9 * - . _` | `+` (옵션 끔: `%20`) |

퍼센트 인코딩은 UTF-8 바이트를 대문자 16진수 `%XX`로 적습니다. 디코딩은 `%HH`를 모아 바이트 배열로 만든 뒤 UTF-8로 엄격 검증(`TextDecoder('utf-8', { fatal: true })` + 자체 검증기)하고, 깨진 바이트가 있으면 그 바이트가 나온 원문 위치를 짚어 줍니다.

### UTF-8 바이트 계산 예시

| 글자 | UTF-8 바이트 | Base64 (패딩 포함) |
| --- | --- | --- |
| `A` | 1바이트 `41` | `QQ==` |
| `é` | 2바이트 `C3 A9` | `w6k=` |
| `한` | 3바이트 `ED 95 9C` | `7ZWc` |
| `😀` | 4바이트 `F0 9F 98 80` | `8J+YgA==` |
| `안녕😀` | 10바이트 | `7JWI64WV8J+YgA==` |

Base64 결과 길이(패딩 포함)는 `4 × 올림(바이트 수 ÷ 3)`입니다.

## 오류 코드

| 코드 | 뜻 | 함께 주는 정보 |
| --- | --- | --- |
| `INVALID_CHAR` | Base64 알파벳·허용 공백 밖의 문자 | position·line·column·char·hintCode·hint |
| `INVALID_LENGTH` | 길이(나머지 1, 패딩과 길이 불일치) | line·column·hint |
| `INVALID_PADDING` | 패딩이 중간에 있거나 3개 이상 | line·column·char·hint |
| `INVALID_UTF8` | 풀어낸 바이트가 UTF-8이 아님 | byteOffset·byteHex·line·column·hint + hexPreview |
| `INVALID_PERCENT` | `%` 뒤 16진수 2자리 누락·오류 | line·column·char·hint |
| `INVALID_SURROGATE` | 짝 없는 서로게이트(URL 인코딩) | line·column·charCode·hint |
| `TOO_LARGE` | 200,000자 초과 | 현재 글자 수·hint |

경고 코드: `MISSING_PADDING`, `LONE_SURROGATE`, `ALREADY_ENCODED_INPUT`, `DOUBLE_ENCODED_INPUT`, `DOUBLE_ENCODED_OUTPUT`.
문자표 혼용 힌트는 `hintCode: 'ALPHABET_URL' | 'ALPHABET_STD'`와 `suggestedMode: 'base64url' | 'base64'`로 구조화되어 있습니다.

## 보안·개인정보

- 변환은 `TextEncoder` · `TextDecoder('utf-8', { fatal: true })` · `Uint8Array`만 사용해 브라우저 메모리에서 처리합니다.
- 서버 전송·`fetch`·CDN·iframe·분석 도구·쿠키·브라우저 저장소 0건. 페이지를 새로 고치면 입력과 결과가 사라집니다.
- 화면 표시는 `document.createElement` + `textContent` + 입력창 `.value`만 사용합니다. HTML 마크업 문자열을 DOM에 주입하는 API를 쓰지 않습니다.
- Base64와 URL 인코딩은 암호화가 아님을 화면 경고 배너와 본문에서 안내합니다.
- 저장소·페이지·커밋 어디에도 개인 식별 정보를 넣지 않았습니다. 브랜드는 `디지털 꿀팁 연구소 (Digital Tips Lab)`입니다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면·SEO 메타·JSON-LD(WebApplication 1블록)·본문(비교 표·FAQ 14문)·형제 도구 카드 14개 |
| `style.css` | 라이트/다크 테마·반응형 레이아웃 |
| `calc.js` | 순수 변환 로직 `Base64UrlCore` (DOM 의존 0, Node `require` 가능) |
| `app.js` | DOM 연결·이벤트·복사·TXT 저장 |
| `og-image.png` | 1200×630 공유 이미지 |
| `robots.txt` · `sitemap.xml` | 검색 엔진용 |
| `tools/make_og.py` | OG 이미지 생성 스크립트 (PIL) |
| `tools/measure_body.py` | 본문 글자 수 실측 |
| `tests/base64-url-codec.test.mjs` | `node --test` 단위 테스트 |
| `tests/dom-smoke.mjs` | 가짜 DOM 스모크 테스트 |
| `tests/static_check.py` | 정적 검사 (개인정보·`&quot;`·FAQPage·외부 의존성·링크·id·본문 분량) |

## 검증 명령

```bash
cd projects/base64-url-codec
node --test tests/base64-url-codec.test.mjs
node tests/dom-smoke.mjs
python3 tests/static_check.py
```

Node 22 기준이며 외부 패키지가 필요 없습니다.
