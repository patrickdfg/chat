# 교회 AI 도우미

무료 AI를 차례로 불러 답하는 교인용 챗봇입니다. 한 곳이 한도에 걸리면 다음 AI로 넘어갑니다.

- **사진·문서 첨부**: 입력창 왼쪽 `+` → `사진·문서 첨부`. 사진(PNG·JPG·WEBP·GIF)은 브라우저에서 1024px JPEG로 줄여 Cloudflare 사진 인식 모델에 보냅니다. 글(.txt·.md·.csv·.json), PDF, .docx·.hwpx·.pptx·.xlsx는 브라우저에서 글자를 꺼내 질문에 붙입니다(문서 하나에 1만 자까지, 한 번에 3개까지). .hwp와 옛 .xls·.doc·.ppt는 저장 형식을 바꿔 올리라고 안내합니다.
- **그림 만들기**: `+` → `그림 만들기`를 고르거나 `/그림 가을 숲길`처럼 물으면, 한국어 요청을 영어 프롬프트로 바꿔 Cloudflare `flux-1-schnell`로 그림을 그립니다(하루 40번 한도, 무료 뉴런 안).

## 올리는 방법

1. Cloudflare 대시보드의 Workers에서 이 저장소를 연결해 배포합니다. Worker 이름은 `wrangler.jsonc`의 `name`과 같은 `church-chatbot`으로 합니다.
2. 연결한 뒤에는 main에 합칠 때마다 자동으로 배포됩니다.
3. Worker 설정의 변수 및 비밀값에 아래 값을 **비밀(Secret)** 로 넣습니다.

| 이름 | 필수 | 내용 |
|---|---|---|
| `ACCESS_CODE` | 예 | 교인에게 알려 줄 입장 코드 |
| `SESSION_SECRET` | 예 | 아무도 모르는 긴 글자. 32자 이상 |
| `GROQ_API_KEY` | 아니요 | console.groq.com 에서 발급 |
| `ZAI_API_KEY` | 아니요 | z.ai 에서 발급 |
| `MISTRAL_API_KEY` | 아니요 | mistral.ai 에서 발급. **학습 사용을 끈 뒤** 넣기 |

Cloudflare AI는 키가 필요 없습니다. 나머지는 키를 넣은 회사만 작동합니다.

**비밀값을 저장소, 이슈, 채팅에 적지 마세요.** 이 저장소의 코드는 누구나 볼 수 있습니다.

## 함께 작업하기

1. 저장소 주인이 Settings → Collaborators에서 상대방의 GitHub 아이디를 초대합니다.
2. 작업을 시작하기 전에 main의 최신 코드를 받습니다.
3. 각자 새 브랜치에서 고치고 `npm test`가 통과하면 main에 합칩니다.
4. Claude로 작업하면 `CLAUDE.md`의 지침을 읽고 따릅니다.

비밀값은 Cloudflare 계정 주인만 관리합니다. 같이 작업하는 사람에게 알려 줄 필요가 없습니다.

## 바꾸고 싶을 때

- AI 추가, 순서, 하루 한도 `src/providers.js` (사진용 목록은 `VISION_PROVIDERS`)
- 그림 모델과 하루 한도 `src/index.js`의 `IMAGE_MODEL`, `IMAGE_DAILY_LIMIT`
- 말투와 규칙 `src/prompt.js`
- 1인당 하루 질문 수 `wrangler.jsonc`의 `DAILY_PER_PERSON` (0이면 제한 없음)
- 화면 `public/`
- PDF·압축 파일 읽기 라이브러리 `public/vendor/` (pdf.js, fflate. 직접 고치지 않는다)
- 입장 코드를 바꾸면 모든 사람이 새 코드로 다시 들어와야 합니다.

## 내 컴퓨터에서 실행

```
npm install
cp .dev.vars.example .dev.vars   # 값을 채운다
npx wrangler login
npm run dev
npm test
```

## 알아 둘 점

- 대화 내용과 첨부 파일은 서버에 저장하지 않습니다. 첨부는 질문을 보낼 때만 외부 AI 회사로 전달됩니다. 사용 횟수만 셉니다.
- 첨부한 문서의 글은 서버에서 다시 검사하고 잘라(문서 하나 1만 자, 합쳐 1만 2천 자) AI에게 전달합니다.
- AI 회사별 하루 한도는 무료 한도 안에서만 돌도록 계산돼 있습니다. 질문·답변 길이나 그림 설정을 바꾸면 다시 계산해야 합니다.
- 1인당 제한(`DAILY_PER_PERSON`이 1 이상일 때)은 기기 기준입니다. 쿠키를 지우고 다시 입장하면 횟수가 새로 시작됩니다.
- 하루 횟수는 한국 시각 오전 9시에 초기화됩니다.
