# SafeWalk Worker 운영 안내

## 현재 구성

- `ai-worker.mjs`: 운영 중인 `safewalk-chat` AI Worker 코드(v2.8.6)입니다.
- `wrangler.jsonc`: 기존 `safewalk-chat` 이름과 AI 바인딩, 요청 제한 바인딩을 정의합니다.
- `audit-worker.js`: 과거 시민 안전 평가 기능의 보관 코드입니다. 현재 화면의 `js/audit.js`는 기기에 저장하는 즐겨찾기 기능이며, 이 Worker를 호출하지 않습니다.
- 보행 경로 프록시 `safewalk-route`의 서버 원본은 저장소에 없습니다. 이번 변경은 프런트엔드의 경로 실패 처리와 요청 대기시간을 보완합니다.

## AI Worker 배포

GitHub Pages 배포와 Cloudflare Worker 배포는 별개입니다. 이 저장소에 코드를 병합하는 것만으로 운영 중인 AI Worker가 교체되지는 않습니다.

배포 방법은 두 가지이며, 어느 쪽으로 배포하든 이 저장소의 `ai-worker.mjs`도 같은 내용으로 맞춰 둡니다. 저장소 파일이 오래된 상태에서 아래 명령으로 배포하면 운영 중인 Worker가 예전 버전으로 돌아갑니다.

- Cloudflare 대시보드: `safewalk-chat` Worker의 코드 편집 화면에 `ai-worker.mjs` 내용을 붙여 넣고 배포합니다.
- 명령어: Cloudflare의 해당 계정에 로그인한 환경에서 실행합니다.

```sh
npx wrangler@4 deploy --config worker/wrangler.jsonc
```

Wrangler 4.36.0 이상이 필요합니다. 배포 대상은 기존 `safewalk-chat`이며, 프런트엔드 주소는 `https://safewalk-chat.ds-ml.workers.dev/chat`입니다. 배포 후 루트 경로(`https://safewalk-chat.ds-ml.workers.dev/`)의 상태 응답에서 버전 `2.8.6`을 확인합니다. API 토큰을 소스에 넣지 않습니다.

바인딩:

| 이름 | 필수 여부 | 역할 |
|---|---|---|
| `AI` | 필수 | Workers AI 호출. 없으면 AI를 호출하지 않고 503(`AI_BINDING_MISSING`)으로 응답합니다. |
| `AI_RATE_LIMITER` | 선택 | IP 기준 60초당 100회 요청 제한(`wrangler.jsonc`에 정의). 초과하면 429(`RATE_LIMITED`)로 응답합니다. |

v2.8.6은 요청 제한 바인딩이 없어도 제한 없이 동작합니다. 이 제한은 로그인이 없는 서비스의 남용 완화 장치이며 사용자 인증이나 정확한 비용 상한이 아닙니다. 학교·통신사 등에서 공인 IP를 공유하는 경우 여러 사용자가 같은 한도를 사용합니다. Cloudflare 위치별로 적용되므로 실제 이용량과 비용도 별도로 관찰해야 합니다.

## 요청 경로

| 경로 | 방식 | 역할 |
|---|---|---|
| `/` | GET | 상태 확인(버전, 사용 모델, 기능 목록) |
| `/chat` | POST | AI 안내 대화. 답변 또는 길찾기·주변 시설 찾기 명령을 돌려줍니다. |
| `/place-normalize` | POST | 영문·로마자 장소명을 VWorld 검색용 한국어 검색어 후보(최대 3개)로 바꿉니다. 영문이 없으면 AI를 호출하지 않고 빈 후보를 돌려줍니다. |

`https://gbe-ds-ml.github.io`에서 보낸 JSON 요청만 받으며, 본문은 최대 48 KiB입니다. 질문은 500자, 장소 검색어는 2~120자로 제한합니다.

## 응답 처리 (v2.8.6)

### AI 없이 바로 답하는 질문

"SafeWalk는 어떤 서비스야", "비상벨이 뭐야", "내 주변 CCTV 어디 있어"처럼 형식이 정해진 질문과 "○○역에서 ○○공원까지"처럼 출발지·도착지가 분명한 길찾기 요청은 AI를 호출하지 않고 즉시 처리합니다(`X-SafeWalk-Handler: direct`).

### 모델 구성

| 용도 | 먼저 호출 | 예비 |
|---|---|---|
| `/chat` | `@cf/qwen/qwen3.8-27b` (추론 `low`, 최대 1,200토큰) | `@cf/google/gemma-4-26b-a4b-it` (추론 끔, 최대 600토큰) |
| `/place-normalize` | `@cf/google/gemma-4-26b-a4b-it` (추론 끔, 최대 256토큰) | `@cf/qwen/qwen3.8-27b` (추론 `low`, 최대 700토큰) |

장소명 변환은 짧은 변환 작업이므로 빠른 모델을 먼저 호출합니다. 추론 모델은 추론 과정도 같은 토큰 한도를 쓰므로 한도를 넉넉하게 둡니다.

### 예비 모델 호출 방식

- 먼저 호출한 모델이 실패하거나, 정해진 시간(`/chat` 6초, `/place-normalize` 3초)이 지나도 응답이 없으면 예비 모델을 바로 호출합니다. 두 모델 중 먼저 도착한 정상 응답을 사용합니다.
- 실패로 보는 경우: 오류, 빈 답변, 잘린 답변(`finish_reason: length`), 잘못된 도구 명령, 대화 이력의 길찾기 안내 문구를 그대로 되풀이한 답변.
- 모델별 대기 한도: `/chat` 15초·12초, `/place-normalize` 8초·10초. 요청 전체는 22초가 지나면 종료합니다. 프런트엔드는 30초 후 요청을 취소합니다.
- 대기 한도는 응답을 기다리는 시간의 제한이며, 이미 시작된 모델 추론의 취소를 보장하지 않습니다. 먼저 호출한 모델이 6초를 넘기면 두 모델이 함께 실행되므로 그 요청의 사용량이 늘어납니다.

### 오류 응답

| 상황 | 상태 코드 | 코드 |
|---|---|---|
| Workers AI 일일 사용량 한도 | 429 | `AI_DAILY_LIMIT` |
| 두 모델 모두 시간 초과 | 504 | `AI_TIMEOUT` |
| 두 모델 모두 실패 | 503 | `AI_UNAVAILABLE` |
| 장소명 변환 실패 | 503 | `PLACE_NORMALIZE_UNAVAILABLE` |

### 모델에 전달하는 정보

- 화면 정보는 허용 항목만 전달합니다: 이용자 유형, 지역명, 경로 요약(출발지·도착지·거리·시간·점수·요약). GPS 좌표와 보호자 번호 같은 추가 필드는 전달하지 않습니다.
- 최근 대화는 최대 10개, 4,000자까지 전달합니다. 사용자가 질문에 직접 입력한 정보는 모델에 전달됩니다.
- 시스템 프롬프트는 고정 규칙을 앞에, 언어 지정과 앱 상태를 뒤에 두어 Workers AI의 프롬프트 캐시를 활용합니다.
- 같은 방문자의 요청을 같은 모델 서버로 보내도록 `x-session-affinity` 값을 보냅니다. 이 값은 방문자 IP와 날짜를 SHA-256으로 변환한 값이며, IP 원문은 저장하거나 모델에 전달하지 않습니다.

### 조정값 (`ai-worker.mjs` 상단)

| 이름 | 현재 값 | 의미 |
|---|---|---|
| `HEDGE_MS` | chat 6000, places 3000 | 예비 모델을 함께 호출하기 시작하는 시간(ms) |
| `ATTEMPT_MS` | chat [15000, 12000], places [8000, 10000] | 모델별 대기 한도(ms) |
| `DEADLINE_MS` | 22000 | 요청 전체 대기 한도(ms) |
| `USE_SESSION_AFFINITY` | `true` | 같은 방문자 요청을 같은 모델 서버로 보내기. 배포 후 AI 호출이 모두 실패하면 `false`로 바꿉니다. |

### 기록(Workers Logs)

| 이벤트 | 내용 |
|---|---|
| `ai_success` / `place_normalize_success` | 모델, 몇 번째 호출인지(`attempt`), 호출 이유(`startedBy`: `first`·`hedge`·`failure`), 걸린 시간, 종료 이유, 토큰 사용량 |
| `ai_failure` / `place_normalize_failure` | 위 항목과 실패 종류(`kind`: `timeout`·`truncated`·`invalid_tool`·`empty`·`quota`·`upstream` 등) |
| `rate_limiter_error` | 요청 제한 바인딩 오류(이 경우 요청은 계속 처리) |

응답이 느릴 때는 `startedBy`가 `hedge`인 기록(먼저 호출한 모델이 느림)과 `kind`가 `truncated`인 기록(추론이 토큰 한도 초과)의 비율을 먼저 확인합니다.

## 검증

```sh
node --test tests/regression.test.mjs
```

실제 AI 모델과 공공 API의 비용을 발생시키지 않도록 외부 응답을 모의한 회귀 검증입니다. 운영 데이터의 정확성 및 실제 기기의 GPS·화면 상태는 별도로 확인합니다.

AI Worker 시험은 v2.8.6 설계를 기준으로 합니다(22개 전부 통과).

- 먼저 호출한 모델(Qwen)의 빈 답변·닫히지 않은 추론·잘못된 도구 명령은 예비 모델(Gemma)로 넘어갑니다.
- 출발지 방식이나 검색어가 잘못된 길찾기 명령은 길찾기를 시작하지 않습니다. v2.8.x는 모델에 신뢰도 값을 요구하지 않으며, 실제 장소 후보 확인과 사용자 확인은 프런트엔드에서 수행합니다.
- AI 바인딩이 없으면 503으로 응답하고, 요청 제한 바인딩은 없어도 동작합니다.
- 응답하지 않는 모델은 정해진 시간 안에 예비 모델로 넘어가고, 일일 사용량 한도 오류는 예비 모델을 호출하지 않습니다.
- 장소명 변환은 빠른 모델을 먼저 호출하고, 영문이 없는 검색어에는 AI를 호출하지 않습니다.

## 공식 문서

- [Workers AI 바인딩](https://developers.cloudflare.com/workers-ai/configuration/bindings/)
- [Workers AI 프롬프트 캐시와 x-session-affinity](https://developers.cloudflare.com/workers-ai/features/prompt-caching/)
- [Qwen 3.8 27B 모델 정보](https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/)
- [Gemma 4 26B A4B 모델 정보](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/)
- [Workers 요청 제한 바인딩과 적용 범위](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
