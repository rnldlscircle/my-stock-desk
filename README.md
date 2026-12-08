# 내 주식 데스크

미장·국장 시황, 보유종목 호재/악재, 관심 산업 동향을 매일 자동으로 정리하는 개인 대시보드.

## 구조
- `config.json` — **보유종목·관심 산업·지표 목록** (종목 추가/삭제는 여기만 수정)
- `src/market.js` — Yahoo Finance 시세, 급등락 알림
- `src/news.js` — Google News 수집 → Claude로 호재/악재·영향도·한 줄 요약, 같은 사건 묶기, 산업 다이제스트
- `src/briefing.js` — 미장 마감 / 국장 마감 / 위클리 브리핑
- `site/` — 정적 대시보드 (data/*.json 을 읽어 표시)
- `state/` — 뉴스 DB, 알림 발송 기록, API 사용량
- `.github/workflows/update.yml` — 클라우드 자동 실행 일정

## 로컬 실행
```
npm install
node src/run.js update     # 시세 + 뉴스 분석
node src/run.js us-close   # + 미장 마감 브리핑 (kr-close, weekly 동일)
node src/run.js market     # 시세만 (API 비용 없음)
미리보기.bat               # http://localhost:8010
```
환경변수: `ANTHROPIC_API_KEY` (필수), `SLACK_WEBHOOK_URL` (선택, 알림)
