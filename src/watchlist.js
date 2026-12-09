// 종목 검색 · 즉석 조회 · 관심종목 추가/제거 (로컬 서버 serve.js 에서 사용)
import fs from 'node:fs';
import path from 'node:path';
import { yf, ROOT, readJson } from './lib.js';
import { history, liveRows, makeItem } from './market.js';
import { fetchFeed } from './news.js';
import { yahooEvents } from './calendar.js';

const CONFIG_FILE = path.join(ROOT, 'config.json');
const readConfig = () => readJson(CONFIG_FILE);

// 업종 → 비교 기준 ETF (상대강도용)
const SECTOR_ETF = {
  Technology: ['XLK', '기술 섹터'], 'Communication Services': ['XLC', '커뮤니케이션 섹터'],
  'Consumer Cyclical': ['XLY', '임의소비재 섹터'], 'Consumer Defensive': ['XLP', '필수소비재 섹터'],
  Healthcare: ['XLV', '헬스케어 섹터'], 'Financial Services': ['XLF', '금융 섹터'], Energy: ['XLE', '에너지 섹터'],
  Industrials: ['XLI', '산업재 섹터'], 'Basic Materials': ['XLB', '소재 섹터'], 'Real Estate': ['XLRE', '부동산 섹터'], Utilities: ['XLU', '유틸리티 섹터'],
};
const isKr = (s) => /\.(KS|KQ)$/.test(s);
const cleanName = (n = '') => n.replace(/,?\s+(Inc\.?|Corp\.?|Corporation|Holdings?|Co\.?,? Ltd\.?|Ltd\.?|plc|N\.V\.|S\.A\.|Company|Technologies|Group)\b.*$/i, '').trim() || n;

/** 종목명·티커 검색 (Yahoo) */
export async function search(q) {
  const r = await yf.search(q, { quotesCount: 10, newsCount: 0 });
  return (r.quotes ?? [])
    .filter((x) => x.symbol && ['EQUITY', 'ETF'].includes(x.quoteType))
    .map((x) => ({ symbol: x.symbol, name: x.shortname ?? x.longname ?? x.symbol, exchange: x.exchDisp ?? x.exchange, type: x.quoteType }))
    .slice(0, 8);
}

/** 업종·밸류에이션·애널리스트 의견 */
async function profile(symbol) {
  try {
    const r = await yf.quoteSummary(symbol, { modules: ['assetProfile', 'financialData', 'defaultKeyStatistics', 'summaryDetail'] });
    const fd = r.financialData ?? {}, sd = r.summaryDetail ?? {};
    return {
      sector: r.assetProfile?.sector ?? null, industry: r.assetProfile?.industry ?? null,
      marketCap: sd.marketCap ?? null, per: sd.trailingPE ?? null, fwdPer: sd.forwardPE ?? null,
      target: fd.targetMeanPrice ?? null, targetHigh: fd.targetHighPrice ?? null, targetLow: fd.targetLowPrice ?? null,
      rec: fd.recommendationKey ?? null, analysts: fd.numberOfAnalystOpinions ?? null,
      shortPct: r.defaultKeyStatistics?.shortPercentOfFloat ?? null,
    };
  } catch { return {}; }
}
function benchFor(symbol, prof, type) {
  if (isKr(symbol)) return symbol.endsWith('.KQ') ? ['^KQ11', '코스닥'] : ['^KS11', '코스피'];
  if (type === 'ETF') return ['SPY', 'S&P500 ETF'];
  return SECTOR_ETF[prof.sector] ?? ['SPY', 'S&P500 ETF'];
}

const cache = new Map(); // 10분 캐시
/** 아무 종목이나 즉석 조회: 시세·지표·차트·일정·최근 헤드라인(감성 분석 없음) */
export async function lookup(symbol) {
  symbol = symbol.toUpperCase();
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit.data;

  const [q] = await yf.quote([symbol]);
  if (!q?.regularMarketPrice) throw new Error(`'${symbol}' 시세를 찾을 수 없어요`);
  const prof = q.quoteType === 'ETF' ? {} : await profile(symbol);
  const [bSym, bName] = benchFor(symbol, prof, q.quoteType);
  const [h, bh, spx] = await Promise.all([history(symbol), history(bSym), history('^GSPC')]);
  const [bq] = await yf.quote([bSym]);
  const sq = (await yf.quote(['^GSPC']))[0];
  const name = q.shortName ?? q.longName ?? symbol;
  const item = makeItem({ symbol, label: name }, q, h, {
    withChart: true,
    bench: { symbol: bSym, name: bName, rows: liveRows(bh, bq?.regularMarketPrice) },
    spx: liveRows(spx, sq?.regularMarketPrice),
  });
  const qn = isKr(symbol) ? cleanName(name) : `"${cleanName(name)}" stock`;
  const news = (await fetchFeed(qn, isKr(symbol) ? 'ko' : 'en', '7d', 0))
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 12);
  const events = await yahooEvents({ ticker: symbol, name: cleanName(name) });
  const data = {
    ...item, quoteType: q.quoteType, exchange: q.fullExchangeName ?? q.exchange,
    high52: q.fiftyTwoWeekHigh ?? null, low52: q.fiftyTwoWeekLow ?? null,
    profile: prof, benchmark: bSym, benchmarkName: bName, news, events,
    fetchedAt: new Date().toISOString(),
  };
  cache.set(symbol, { at: Date.now(), data });
  return data;
}

// ---------- 관심종목 추가/제거 (config.json 갱신) ----------
/** 작은 객체 배열은 한 줄씩 유지하는 JSON 포맷 (사람이 고치기 쉽게) */
function fmt(v, ind = '') {
  const flat = (o) => o && typeof o === 'object' && !Array.isArray(o) && Object.values(o).every((x) => x === null || typeof x !== 'object' || (Array.isArray(x) && x.every((y) => typeof y !== 'object')));
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    if (v.every((x) => typeof x !== 'object' || x === null)) return JSON.stringify(v).replace(/,/g, ', ');
    if (v.every(flat)) return `[\n${v.map((o) => `${ind}  { ${Object.entries(o).map(([k, x]) => `${JSON.stringify(k)}: ${JSON.stringify(x)}`).join(', ')} }`).join(',\n')}\n${ind}]`;
    return `[\n${v.map((x) => ind + '  ' + fmt(x, ind + '  ')).join(',\n')}\n${ind}]`;
  }
  if (v && typeof v === 'object') {
    return `{\n${Object.entries(v).map(([k, x]) => `${ind}  ${JSON.stringify(k)}: ${fmt(x, ind + '  ')}`).join(',\n')}\n${ind}}`;
  }
  return JSON.stringify(v);
}
export const saveConfig = (cfg) => fs.writeFileSync(CONFIG_FILE, fmt(cfg) + '\n');
export { readConfig };

// ---------- 팀원별 종목 ----------
// config.holdings = 전체 분석 종목(종목 정보·검색어, 팀원 전체 합집합 → 시세·뉴스는 한 번만 수집)
// config.members  = [{ name, stocks: [{ ticker, owned }] }]  팀원별 내 종목·보유 여부
function needMember(cfg, member) {
  const m = (cfg.members ?? []).find((x) => x.name === member);
  if (!m) throw new Error(`팀원 이름이 아니에요: ${member}`);
  m.stocks ??= [];
  return m;
}

/** 팀원 목록에 종목 추가. 처음 보는 종목이면 종목 정보도 등록(fresh=true → 뉴스 분석 필요) */
export async function addWatch({ symbol, name, member }) {
  symbol = symbol.toUpperCase();
  const cfg = readConfig();
  const m = needMember(cfg, member);
  if (m.stocks.some((s) => s.ticker === symbol)) return { ok: true, already: true };
  let fresh = false;
  if (!cfg.holdings.some((h) => h.ticker === symbol)) {
    const [q] = await yf.quote([symbol]);
    if (!q?.regularMarketPrice) throw new Error(`'${symbol}' 시세를 찾을 수 없어요`);
    const prof = q.quoteType === 'ETF' ? {} : await profile(symbol);
    const [bSym, bName] = benchFor(symbol, prof, q.quoteType);
    const en = cleanName(q.shortName ?? q.longName ?? symbol);
    const display = (name || en).trim();
    cfg.holdings.push({
      ticker: symbol, name: display, benchmark: bSym, benchmarkName: bName,
      queryEn: isKr(symbol) ? `"${en}"` : `"${en}" stock`,
      queryKo: display,
    });
    fresh = true;
  }
  m.stocks.push({ ticker: symbol, owned: false });
  saveConfig(cfg);
  cache.delete(symbol);
  return { ok: true, added: symbol, member, fresh };
}

/** 팀원 목록에서 제거. 아무도 안 보는 종목이 되면 분석 대상에서도 빼서 비용 절약 */
export function removeWatch(symbol, member) {
  symbol = symbol.toUpperCase();
  const cfg = readConfig();
  const m = needMember(cfg, member);
  const before = m.stocks.length;
  m.stocks = m.stocks.filter((s) => s.ticker !== symbol);
  if (m.stocks.length === before) return { ok: true, missing: true };
  const stillUsed = cfg.members.some((x) => (x.stocks ?? []).some((s) => s.ticker === symbol));
  if (!stillUsed) cfg.holdings = cfg.holdings.filter((h) => h.ticker !== symbol);
  saveConfig(cfg);
  return { ok: true, removed: symbol, member, untracked: !stillUsed };
}

/**
 * 팀원 목록의 원본 = Cloudflare D1 (사이트에서 누르면 즉시 저장됨).
 * 업데이트 시작 시 그 목록을 받아 config.members 로 맞추고, 처음 보는 종목은 종목 정보 등록, 아무도 안 보는 종목은 분석에서 제외.
 * 실패하면(네트워크 등) 기존 config 그대로 진행.
 */
export async function syncMembersFromRemote() {
  const cfg = readConfig();
  if (!cfg.quoteApi) return { skipped: true };
  let remote;
  try {
    const r = await fetch(`${cfg.quoteApi.replace(/\/$/, '')}/members`, { signal: AbortSignal.timeout(15000) });
    remote = await r.json();
    if (!Array.isArray(remote.members)) throw new Error(remote.error ?? '형식 오류');
  } catch (e) { console.warn('  ⚠ 팀원 목록 동기화 실패(기존 목록 사용):', e.message); return { error: e.message }; }

  const used = new Set(remote.members.flatMap((m) => m.stocks.map((s) => s.ticker)));
  const added = [], removed = [];
  for (const t of used) {
    if (cfg.holdings.some((h) => h.ticker === t)) continue;
    try {
      const [q] = await yf.quote([t]);
      if (!q?.regularMarketPrice) throw new Error('시세 없음');
      const prof = q.quoteType === 'ETF' ? {} : await profile(t);
      const [bSym, bName] = benchFor(t, prof, q.quoteType);
      const en = cleanName(q.shortName ?? q.longName ?? t);
      const display = (remote.names?.[t] || en).trim();
      cfg.holdings.push({ ticker: t, name: display, benchmark: bSym, benchmarkName: bName, queryEn: isKr(t) ? `"${en}"` : `"${en}" stock`, queryKo: display });
      added.push(t);
    } catch (e) { console.warn(`  ⚠ ${t} 등록 실패: ${e.message}`); }
  }
  cfg.holdings = cfg.holdings.filter((h) => used.has(h.ticker) || !removed.push(h.ticker));
  cfg.members = remote.members.map(({ name, stocks }) => ({ name, stocks: stocks.filter((s) => cfg.holdings.some((h) => h.ticker === s.ticker)) }));
  saveConfig(cfg);
  console.log(`▶ 팀원 목록 동기화: 분석 종목 ${cfg.holdings.length}개${added.length ? ` · 새로 추가 ${added.join(', ')}` : ''}${removed.length ? ` · 제외 ${removed.join(', ')}` : ''}`);
  return { added, removed };
}

export function setOwned(symbol, owned, member) {
  const cfg = readConfig();
  const s = needMember(cfg, member).stocks.find((x) => x.ticker === symbol.toUpperCase());
  if (!s) throw new Error(`${member}님의 종목이 아니에요`);
  s.owned = !!owned;
  saveConfig(cfg);
  return { ok: true };
}
