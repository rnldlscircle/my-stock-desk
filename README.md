# 내 주식 데스크

미장·국장 시황, 보유·관심종목 호재/악재, 기술적 추세, 실적 일정, 관심 산업 동향을 매일 자동으로 정리하는 개인 대시보드.

## 화면 (탭)
- **개요·일정** — 오늘의 브리핑 요약, 주요 이슈, 내 종목, 미니 달력 / 월간 일정 달력(실적·배당·주총·매크로), 실적 성적표
- **차트·지표** — 종목별 가격·이동평균(20/50/200)·거래량, RSI·MACD·52주 위치·ATR·상대강도·매수/매도 거래량비, 추세 점수 / 지수·섹터 추세 스캐너
- **뉴스·이슈** — 종목별 호재/악재 기사, 전체 뉴스 피드(검색·필터)
- **시장·산업** — 섹터 히트맵, 관심 산업 동향
- **브리핑** — 미장 마감 / 국장 마감 / 위클리 리포트
- **종목 검색·관심종목** — 아무 종목 조회, 관심종목 추가·제거(로컬 서버에서), 사이트 내 키워드 검색

## 구조
- `config.json` — **분석 종목(보유 owned:true / 관심 owned:false)·관심 산업·지표·직접 입력 일정**
- `src/market.js` — Yahoo Finance 시세, ATR 기준 급등락·골든/데드크로스 알림
- `src/technical.js` — 기술적 지표 계산 (코드로 계산, API 비용 없음)
- `src/news.js` — Google News 수집 → Claude로 호재/악재·영향도·요약·중복 묶기·예정 일정 추출, 산업 다이제스트
- `src/calendar.js` — 실적 발표(예정·결과)·배당·뉴스 추출 일정·직접 입력·매크로 → 달력 데이터
- `src/briefing.js` — 브리핑 생성
- `src/watchlist.js` + `serve.js` — 로컬 서버 API (검색·즉석 조회·관심종목 추가/제거)
- `site/` — 정적 대시보드 (data/*.json 을 읽어 표시)
- `state/` — 뉴스 DB, 추출 일정, 알림 발송 기록, API 사용량
- `.github/workflows/` — 클라우드 자동 실행(update.yml) · 사이트 배포(pages.yml)

## 로컬 실행
```
npm install
node src/run.js update     # 시세 + 뉴스 분석 + 일정
node src/run.js us-close   # + 미장 마감 브리핑 (kr-close, weekly 동일)
node src/run.js market     # 시세·지표·일정만 (API 비용 없음)
미리보기.bat               # http://localhost:8010 (검색·관심종목 API 포함)
```
환경변수: `ANTHROPIC_API_KEY` (필수), `SLACK_WEBHOOK_URL` (선택, 알림)

투자 판단의 참고 자료이며, 자동 분류·지표에는 오류가 있을 수 있습니다.
