# 교회 AI 도우미

무료 AI를 차례로 불러 답하는 교인용 챗봇입니다. 한 곳이 한도에 걸리면 다음 AI로 넘어갑니다.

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

- AI 추가, 순서, 하루 한도 `src/providers.js`
- 말투와 규칙 `src/prompt.js`
- 1인당 하루 질문 수 `wrangler.jsonc`의 `DAILY_PER_PERSON` (0이면 제한 없음)
- 화면 `public/`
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

- 대화 내용은 서버에 저장하지 않습니다. 사용 횟수만 셉니다.
- 1인당 제한(`DAILY_PER_PERSON`이 1 이상일 때)은 기기 기준입니다. 쿠키를 지우고 다시 입장하면 횟수가 새로 시작됩니다.
- 하루 횟수는 한국 시각 오전 9시에 초기화됩니다.
