// 무료 AI 회사 목록. 위에서부터 차례로 시도하고, 키가 없는 회사는 건너뛴다.
// 새 회사는 OpenAI 호환 주소라면 여기에 한 덩어리만 추가하면 된다.
const GROQ = "https://api.groq.com/openai/v1/chat/completions";

export const PROVIDERS = [
  {
    // 하루 무료 10,000뉴런. 가장 긴 대화를 한 번에 약 60뉴런으로 어림해 150회로 막는다.
    // 유료 요금제 계정이라도 이 횟수를 올리지 않으면 무료 범위 안에 머문다.
    id: "cloudflare",
    name: "Cloudflare Gemma 4",
    model: "@cf/google/gemma-4-26b-a4b-it",
    dailyLimit: 150,
  },
  {
    id: "groq-120b",
    name: "Groq GPT-OSS 120B",
    url: GROQ,
    keyName: "GROQ_API_KEY",
    model: "openai/gpt-oss-120b",
    extra: { reasoning_effort: "low", include_reasoning: false },
    dailyLimit: 100,
  },
  {
    id: "groq-qwen",
    name: "Groq Qwen 3.8",
    url: GROQ,
    keyName: "GROQ_API_KEY",
    model: "qwen/qwen3.8-27b",
    extra: { reasoning_effort: "none", reasoning_format: "hidden" },
    dailyLimit: 100,
  },
  {
    id: "groq-20b",
    name: "Groq GPT-OSS 20B",
    url: GROQ,
    keyName: "GROQ_API_KEY",
    model: "openai/gpt-oss-20b",
    extra: { reasoning_effort: "low", include_reasoning: false },
    dailyLimit: 100,
  },
  {
    // 하루 한도가 공개돼 있지 않다. 한도에 걸리면 자동으로 다음으로 넘어간다.
    id: "zai",
    name: "Z.ai GLM-4.7-Flash",
    url: "https://api.z.ai/api/paas/v4/chat/completions",
    keyName: "ZAI_API_KEY",
    model: "glm-4.7-flash",
    tokenField: "max_tokens",
    extra: { thinking: { type: "disabled" } },
    dailyLimit: 1000,
  },
  {
    // 키를 넣기 전에 Mistral 관리 화면에서 학습 사용을 꺼야 한다.
    id: "mistral",
    name: "Mistral Small",
    url: "https://api.mistral.ai/v1/chat/completions",
    keyName: "MISTRAL_API_KEY",
    model: "mistral-small-latest",
    tokenField: "max_tokens",
    dailyLimit: 1000,
  },
];

// 사진이 붙은 질문에 답할 수 있는 무료 AI. Cloudflare 한도는 글자 질문과 같이 쓴다.
export const VISION_PROVIDERS = [
  {
    id: "cloudflare",
    name: "Cloudflare Gemma 4",
    model: "@cf/google/gemma-4-26b-a4b-it",
    dailyLimit: 150,
    // 사진은 읽는 시간이 걸려 첫 글자까지 30초를 기다린다.
    firstWordTimeout: 30000,
  },
];
