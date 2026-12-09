// 실행 진입점
//   node src/run.js update     시세 + 뉴스 분석 (산업 다이제스트 포함)
//   node src/run.js us-close   시세 + 뉴스 + 미장 마감 브리핑
//   node src/run.js kr-close   시세 + 뉴스 + 국장 마감 브리핑
//   node src/run.js weekly     시세 + 뉴스 + 위클리 리포트
//   node src/run.js market     시세만 (API 비용 없음)
import { runMarket } from './market.js';
import { runNews } from './news.js';
import { runBriefing } from './briefing.js';
import { runCalendar } from './calendar.js';
import { runSymbols } from './symbols.js';
import { syncMembersFromRemote, readConfig as readConfigFile } from './watchlist.js';
import path from 'node:path';
import { config, DATA, STATE, readJson, writeJson, nowIso } from './lib.js';

const mode = process.argv[2] ?? 'update';
const t0 = Date.now();

/** 화면에서 쓰는 메타정보(종목·산업 목록, 이번 달 API 사용량) */
function writeMeta() {
  const usage = readJson(path.join(STATE, 'usage.json'), { months: {} });
  writeJson(path.join(DATA, 'meta.json'), {
    updatedAt: nowIso(),
    holdings: config.holdings.map(({ ticker, name, benchmark, benchmarkName }) => ({ ticker, name, benchmark, benchmarkName })),
    members: (config.members ?? []).map(({ name, stocks = [] }) => ({ name, stocks })), // 팀원별 내 종목·보유 여부
    quoteApi: config.quoteApi ?? null, // 공개 사이트 실시간 조회(Cloudflare Worker) 주소
    form: config.form ?? null, // 관심종목 요청 Google 폼(미리 채운 링크용)
    industries: config.industries.map(({ id, name, etf, krEtf, recommended }) => ({ id, name, etf, krEtf, recommended })),
    model: Object.entries(config.claude.tasks)
      .map(([k, v]) => `${{ classify: '분류', digest: '산업요약', briefing: '브리핑' }[k]} ${v.model.replace('claude-', '')}`)
      .join(' · '),
    usage: usage.months,
  });
}

try {
  // 팀원 목록 원본(Cloudflare D1) → config 반영. 다른 모듈이 같은 config 객체를 보므로 제자리에서 갱신
  const sync = await syncMembersFromRemote();
  if (!sync.skipped && !sync.error) { const fresh = readConfigFile(); config.holdings = fresh.holdings; config.members = fresh.members; }
  await runMarket();
  if (mode !== 'market') await runNews();
  await runCalendar(); // 뉴스에서 추출한 일정까지 반영하려고 뉴스 다음에 실행
  await runSymbols({ force: mode === 'weekly' }); // 종목 검색 목록: 주 1회(실패해도 계속)
  if (['us-close', 'kr-close', 'weekly'].includes(mode)) await runBriefing(mode);
  writeMeta();
  console.log(`✔ 완료 (${mode}, ${((Date.now() - t0) / 1000).toFixed(1)}초)`);
} catch (e) {
  console.error('✖ 실패:', e);
  process.exitCode = 1;
}
