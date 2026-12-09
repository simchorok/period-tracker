# PR 보안검토 (고정 규칙)

모든 PR은 열리거나 새 커밋이 올라올 때마다 `보안검토` 검사를 자동으로 거칩니다.

- 🟢 초록 체크: 보안 이슈 없음 → 머지해도 됩니다.
- 🔴 빨간 X: 이슈가 있음 → PR의 줄 단위 코멘트(한국어)를 보고 고친 뒤 다시 커밋하면 재검토됩니다.

## 무엇을 보나요
- 기본 항목: SQL 인젝션, XSS, 인증·권한, 비밀값 노출, 데이터 노출 등
- 우리 서비스 전용 항목: `scan-instructions.txt` (RLS, Edge Function 인증, 서비스 롤 키, 동의·한도 우회, 건강정보 유출 등)
- 오탐으로 치지 않을 것: `false-positive-filtering.txt` (공개용 publishable 키 등)

검토 기준을 바꾸려면 이 두 파일만 고치면 됩니다.

## 처음 한 번 설정
저장소 Settings → Secrets and variables → Actions → New repository secret
- Name: `CLAUDE_API_KEY`
- Secret: Anthropic Console(console.anthropic.com)에서 만든 API 키
