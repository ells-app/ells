<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo-light.svg" alt="ells" width="268">
  </picture>
</h1>

<p align="center"><strong>AI 팀에게 일 시키기, 노선도 위에서.</strong></p>

<p align="center">
  <a href="https://github.com/ells-app/ells/releases/latest"><img src="https://img.shields.io/github/v/release/ells-app/ells?label=release" alt="최신 릴리스"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-3556A6" alt="지원 환경: Windows 10, 11">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2E7D32" alt="라이선스: MIT"></a>
</p>

<p align="center">
  <a href="https://ells-app.github.io/">웹사이트</a> ·
  <a href="https://github.com/ells-app/ells/releases/latest">받기</a> ·
  <a href="#처음-쓰는-법">문서</a> ·
  <a href="CHANGELOG.md">변경 기록</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <img src="docs/images/ko/demo.gif" alt="팀이 실행되는 화면: 정거장이 차례로 켜지고, 점수가 낮아 비평으로 되돌아간 뒤, 결과 문서가 나옵니다" width="840">
</p>

<p align="center"><em>가짜 데이터와 흉내 낸 AI 응답으로 찍었습니다. <strong>0.2.0 버전부터 영어 화면도 지원합니다.</strong></em></p>

여러 AI를 같이 쓰려면 보통 창 사이에서 복사와 붙여넣기를 반복합니다. ells는 AI마다 정거장을 놓고 선으로 이어 순서대로 일하게 합니다.

<a id="ai-사용량은-내-계정으로"></a>

## 핵심 기능

- **이미 쓰는 AI 구독 그대로.** Claude Code, Codex CLI, Gemini CLI에 로그인한 상태로 실행하므로 API 키가 없어도 됩니다. Ollama와 API 키도 쓸 수 있습니다.
- **점수가 낮으면 되돌아가는 선.** 앞 정거장으로 돌아가 다시 일합니다.
- **결과는 문서로.** 팀이 만든 결과를 md, docx로 받습니다.
- **두 버전 비교.** 같은 자료를 넣고 AI가 기준표로 채점합니다. 직접 골라도 됩니다.
- **모의 실행은 무료.** 흉내 낸 응답으로 요금 없이 일의 흐름을 먼저 봅니다.
- **사용 통계 없음.** 앱과 기록은 내 PC 안에 있습니다.

## 지원 현황

| | 상태 |
| --- | --- |
| Windows 10, 11 | ✅ |
| 한국어 화면 | ✅ |
| 영어 화면 | ✅ 0.2.0 버전부터 (0.1.0은 한국어만) |
| macOS, Linux | ⏳ 아직 지원하지 않음 |
| 학습 기능 | ✅ 별도의 학습 환경 필요(학습용 파이썬, GPU, 학습 스크립트는 들어 있지 않음) |

## 설치

| 파일 | 크기 | 받는 곳 |
| --- | --- | --- |
| `ells-setup-0.2.0.exe` | 약 88 MB | [최신 릴리스](https://github.com/ells-app/ells/releases/latest) |

파일을 실행합니다. 내 계정에만 설치되며 관리자 권한은 필요 없습니다. 바탕 화면이나 시작 메뉴에서 **ells**를 엽니다.

AI는 Claude Code, Codex CLI, Gemini CLI, Ollama, API 키 가운데 하나 이상이 필요합니다. 앱에는 이 프로그램들도, 어떤 계정이나 키도 들어 있지 않습니다. 연결 화면이 내 PC에서 찾아 주고, 없는 것은 방법을 알려 줍니다.

<a id="windows-warning"></a>

### "Windows의 PC 보호" 창이 뜰 때

ells는 개인이 만든 무료 오픈소스라서 유료 코드 서명 인증서가 없습니다. 그래서 설치 파일을 처음 열면 Windows가 경고합니다. 이 저장소에서 받은 파일인지 확인한 뒤 **추가 정보**, **실행**을 차례로 누릅니다.

<p>
  <img src="docs/images/ko/smartscreen-1.png" alt="'추가 정보' 링크와 '실행 안 함' 버튼이 있는 경고 창" width="360">
  <img src="docs/images/ko/smartscreen-2.png" alt="'추가 정보'를 누른 뒤 '실행' 버튼이 나타난 경고 창" width="360">
</p>

브라우저가 내려받기를 막으면 내려받기 목록에서 **유지**를 고릅니다.

### 파일 확인

아래 값이 릴리스 페이지의 `SHA256SUMS.txt`와 같은지 확인합니다.

```powershell
Get-FileHash .\ells-setup-0.2.0.exe -Algorithm SHA256
```

[VirusTotal](https://www.virustotal.com/)에서 검사하거나, 릴리스 설명의 검사 결과 링크를 볼 수도 있습니다.

## 처음 쓰는 법

처음 열면 **튜토리얼**이 나옵니다. AI를 부르지 않습니다. **연결** 화면에서 쓸 AI를 연결한 다음, 아래 순서로 만듭니다.

**1. 정거장 놓기.** 할 일마다 정거장을 하나 놓고, 어떤 AI가 무슨 일을 할지 적습니다.

<img src="docs/images/ko/step1.png" alt="비평 정거장을 골라 오른쪽에 설정 창이 열린 편집기" width="640">

**2. 선 잇기.** 이은 선이 순서가 됩니다. 점수가 낮으면 앞으로 돌아가는 선도 긋습니다.

<img src="docs/images/ko/step2.png" alt="다섯 정거장이 선으로 이어지고 점수 매기기에서 비평으로 되돌아가는 선이 있는 노선도" width="640">

**3. 실행.** AI가 차례로 일합니다. 끝나면 결과 문서가 맨 위에 옵니다.

<img src="docs/images/ko/step3.png" alt="다듬은 글이 위에 있고 아래에 정거장 노선이 있는 실행 결과" width="640">

## 예시 팀

| 노선 | 팀 | 하는 일 | 정거장 |
| --- | --- | --- | --- |
| 🟢 | 논문 요약 팀 | 핵심을 정리하고 쉬운 말로 풉니다 | 5 |
| 🟠 | 탐구 보고서 검토 팀 | 논리, 실험 설계, 문장을 나눠 검토합니다 | 6 |
| 🔵 | 글 다듬기 팀 | 비평하고 고칩니다. 점수가 낮으면 다시 고칩니다 | 5 |
| 🟢 | 회의록 정리 팀 | 메모에서 결정과 할 일을 뽑습니다 | 3 |
| 🟠 | 문제집 만들기 팀 | 문제를 내고 다른 AI가 풀어 확인합니다 | 5 |
| 🔵 | 코드 리뷰 팀 | 버그와 읽기 쉬움을 살핍니다 | 5 |

큰 모델이 작은 모델을 가르치고, 통과한 답을 학습 데이터로 모으는 증류 루프 예제도 있습니다.

## 동작 방식

```mermaid
flowchart LR
  input["내 글이나 파일"] --> a["정거장: 비평"]
  a --> b["정거장: 고치기"]
  b --> c["정거장: 점수 매기기"]
  c -- "점수가 낮으면" --> a
  c --> out["결과 문서"]
  runners["연결한 AI 도구: Claude Code, Codex CLI, Gemini CLI, Ollama, API 키"] -. "정거장마다 하나를 씁니다" .-> b
```

정거장은 지시문과 앞의 결과를 연결한 AI 도구에 넘깁니다. 모든 호출은 지시문, 응답, 토큰, 비용과 함께 내 PC에 기록됩니다.

<a id="설치-파일로-추천"></a>

## 개인정보와 데이터

- PC 밖으로 나가는 것은 AI에게 맡긴 글(고른 AI 회사로 가며, Ollama는 내 PC 안에서 처리)과 API 키 확인, 모델 내려받기처럼 직접 시킨 요청입니다.
- ells는 사용 통계를 보내지 않으며 서버가 없습니다.
- 설치한 앱은 기록, 결과, 로그, 백업을 `%APPDATA%\ells`에 둡니다. 소스에서 실행하면 저장소의 `data/`에 둡니다.
- API 키는 내 PC의 설정 파일(`.env`)에만 저장합니다.

자세한 내용은 [PRIVACY.ko.md](PRIVACY.ko.md)에 있습니다.

## 자주 묻는 질문

**요금이 드나요?** ells는 무료입니다. AI 사용 요금은 연결한 내 계정에서 나갑니다. 만든 사람은 돈을 받지도, 대신 내지도 않습니다. Ollama와 모의 실행은 요금이 없습니다.

**안전한가요?** 소스 코드를 모두 공개했습니다. 설치 파일에 서명이 없어 Windows가 경고하며, SHA256 값과 VirusTotal로 확인할 수 있습니다. AI가 만든 결과는 틀릴 수 있으므로 중요한 판단에는 직접 확인해야 합니다.

**맥이나 리눅스에서도 쓸 수 있나요?** 지금은 Windows 10과 11만 지원합니다.

**데이터는 어디에 있나요?** `%APPDATA%\ells`에 있습니다. 앱을 지워도 제거 창에서 **기록과 결과도 지우기**를 체크하지 않으면 이 폴더는 남습니다. 조용한 제거(`/S`)는 항상 남깁니다.

## 소스에서 실행

[Node.js](https://nodejs.org) 24, [uv](https://docs.astral.sh/uv/), Git이 필요합니다.

```powershell
git clone https://github.com/ells-app/ells.git
```

```powershell
cd ells
```

```powershell
npm run setup
```

```powershell
npm run dev
```

그다음 <http://localhost:3000>을 엽니다. 테스트, 포트, 설치 파일 만들기는 [CONTRIBUTING.md](CONTRIBUTING.md)(영어)에 있습니다. 소스에서 실행하면 웹 화면 없이 팀 파일을 실행하는 `ells` 명령도 쓸 수 있습니다: [docs/CLI.ko.md](docs/CLI.ko.md).

> `main` 브랜치는 개발 중인 버전입니다. 평소에는 릴리스의 설치 파일을 사용합니다.

## 로드맵

[docs/ROADMAP.md](docs/ROADMAP.md)(영어)

## 함께 만들기

[기여 방법](CONTRIBUTING.md) · [보안](SECURITY.md) · [행동 강령](CODE_OF_CONDUCT.md) · [문제 해결](docs/TROUBLESHOOTING.ko.md)

## 상표

Claude·Claude Code는 Anthropic, ChatGPT·Codex는 OpenAI, Gemini는 Google, Ollama는 Ollama의 상표입니다. ells는 이들 회사와 관련이 없으며 후원이나 보증을 받지 않습니다.

## 라이선스

[MIT](LICENSE). ells는 어떤 보증도 없이 있는 그대로 제공됩니다.

## 감사의 말

Next.js, React, React Flow, Tailwind CSS, zustand, elkjs, FastAPI, SQLModel, uvicorn, LiteLLM, pypdf, python-docx를 비롯한 오픈소스로 만들었습니다. 전체 목록은 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 있습니다.

## ells는 무슨 뜻인가요?

L 두 개입니다. 로고의 두 조각은 L 모양이며, 하나의 일을 사이에 두고 맞물립니다. LLM의 LL이기도 합니다. "엘즈"라고 읽습니다.
