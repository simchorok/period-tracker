// 아이폰 캘린더 연결(단축어)은 2026-12-12 사용자 결정으로 뺐다. 스토어 앱 때 캘린더 직접 읽기로 다시 만든다.
// 예전 구현은 git 기록(PR #33)에 있다.
Deno.serve(() => new Response(JSON.stringify({ error: "gone" }), { status: 410, headers: { "Content-Type": "application/json" } }));
