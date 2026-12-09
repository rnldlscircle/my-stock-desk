// 공개 사이트용 실시간 종목 조회 (Cloudflare Worker, 무료 요금제로 충분)
// Yahoo·Google News는 브라우저 직접 요청(CORS)을 막아서, 이 Worker가 대신 받아 지표까지 계산해 돌려줌.
// 응답 형식은 로컬 서버의 /api/lookup(src/watchlist.js lookup)과 같아서 사이트 화면을 그대로 재사용.
//   GET /lookup?symbol=TSLA
// 배포: tools/quote-proxy 에서  npx wrangler deploy   (README의 "실시간 검색" 참고)
import { computeTech } from '../../src/technical.js';

const ALLOW_ORIGINS = ['https://rnldlscircle.github.io', 'http://localhost:8010', 'http://127.0.0.1:8010'];
const SYMBOL_RE = /^[A-Z0-9^][A-Z0-9.\-=^]{0,14}$/;
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36' };

const SECTOR_ETF = {
  Technology: ['XLK', '기술 섹터'], 'Communication Services': ['XLC', '커뮤니케이션 섹터'],
  'Consumer Cyclical': ['XLY', '임의소비재 섹터'], 'Consumer Defensive': ['XLP', '필수소비재 섹터'],
  Healthcare: ['XLV', '헬스케어 섹터'], 'Financial Services': ['XLF', '금융 섹터'], Energy: ['XLE', '에너지 섹터'],
  Industrials: ['XLI', '산업재 섹터'], 'Basic Materials': ['XLB', '소재 섹터'], 'Real Estate': ['XLRE', '부동산 섹터'], Utilities: ['XLU', '유틸리티 섹터'],
};
const isKr = (s) => /\.(KS|KQ)$/.test(s);
const cleanName = (n = '') => n.replace(/,?\s+(Inc\.?|Corp\.?|Corporation|Holdings?|Co\.?,? Ltd\.?|Ltd\.?|plc|N\.V\.|S\.A\.|Company|Technologies|Group)\b.*$/i, '').trim() || n;
const pct = (a, b) => (a != null && b ? +(((a - b) / b) * 100).toFixed(2) : null);

async function getJson(url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(6000) }); // 한 곳이 느려도 전체가 붙잡히지 않게
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

/** 약 13개월 일봉 + 시세 메타 */
async function chart(symbol) {
  try {
    const j = await getJson(`https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=13mo&interval=1d&includePrePost=false`);
    const res = j.chart?.result?.[0];
    if (!res) return { meta: null, rows: [] };
    const q = res.indicators?.quote?.[0] ?? {};
    const rows = (res.timestamp ?? []).map((t, i) => ({
      d: new Date((t + (res.meta?.gmtoffset ?? 0)) * 1000).toISOString().slice(0, 10),
      c: q.close?.[i] != null ? +q.close[i].toFixed(4) : null, h: q.high?.[i] ?? null, l: q.low?.[i] ?? null, v: q.volume?.[i] ?? 0,
    })).filter((r) => r.c != null);
    return { meta: res.meta, rows };
  } catch { return { meta: null, rows: [] }; }
}
/** 비교 지수·섹터 ETF 차트는 여러 종목이 같이 쓰므로 30분간 저장해 재사용 */
async function sharedChart(symbol) {
  const key = new Request(`https://cache.local/chart/v1/${symbol}`);
  const hit = await caches.default.match(key);
  if (hit) return hit.json();
  const c = await chart(symbol);
  if (c.rows.length) await caches.default.put(key, new Response(JSON.stringify(c), { headers: { 'cache-control': 'public, max-age=1800' } }));
  return c;
}
const liveRows = (h = [], last) => (h.length && last != null ? [...h.slice(0, -1), { ...h.at(-1), c: last }] : h);

/** 업종(비교 기준 선택용) · 종목 유형 */
async function searchInfo(symbol) {
  try {
    const j = await getJson(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=5&newsCount=0`);
    return (j.quotes ?? []).find((x) => x.symbol === symbol) ?? {};
  } catch { return {}; }
}

/** Google News 최근 헤드라인 (감성 분석 없음) */
async function news(query, lang) {
  try {
    const p = lang === 'ko' ? { hl: 'ko', gl: 'KR', ceid: 'KR:ko' } : { hl: 'en-US', gl: 'US', ceid: 'US:en' };
    const r = await fetch('https://news.google.com/rss/search?' + new URLSearchParams({ q: `${query} when:7d`, ...p }), { headers: UA });
    const xml = await r.text();
    const dec = (s = '') => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
      const tag = (t) => dec(it.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`))?.[1]);
      const raw = tag('title'); const cut = raw.lastIndexOf(' - ');
      const d = new Date(tag('pubDate'));
      return { id: raw, title: cut > 0 ? raw.slice(0, cut) : raw, source: cut > 0 ? raw.slice(cut + 3) : '', lang, link: tag('link'), publishedAt: isNaN(d) ? null : d.toISOString() };
    }).filter((x) => x.publishedAt && /^https?:\/\//.test(x.link))
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 12);
  } catch { return []; }
}

/** Google News가 막히면(클라우드 서버 IP 차단) Yahoo 뉴스로 대체 */
async function yahooNews(symbol) {
  try {
    const j = await getJson(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=0&newsCount=12`);
    return (j.news ?? []).filter((n) => /^https?:\/\//.test(n.link ?? '')).map((n) => ({
      id: n.uuid, title: n.title, source: n.publisher ?? '', lang: 'en', link: n.link,
      publishedAt: new Date((n.providerPublishTime ?? 0) * 1000).toISOString(),
    })).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  } catch { return []; }
}

/** 국내 종목 뉴스: 네이버 증권 종목 뉴스 (Google News가 막힐 때) */
async function naverNews(symbol) {
  try {
    const j = await getJson(`https://m.stock.naver.com/api/news/stock/${symbol.slice(0, 6)}?pageSize=12&page=1`);
    return j.flatMap((g) => g.items ?? []).filter((n) => /^https?:\/\//.test(n.mobileNewsUrl ?? '')).map((n) => {
      const t = n.datetime ?? '';
      return { id: n.id, title: (n.titleFull ?? n.title ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'), source: n.officeName ?? '', lang: 'ko', link: n.mobileNewsUrl,
        publishedAt: new Date(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(8, 10)}:${t.slice(10, 12)}:00+09:00`).toISOString() };
    }).slice(0, 12);
  } catch { return []; }
}

async function lookup(symbol) {
  // 1차: 서로 기다릴 필요 없는 요청은 한꺼번에 (Google News는 Cloudflare에서 막혀 있어 제외 → 미국 Yahoo, 국내 네이버)
  const [{ meta, rows }, info, spx, heads] = await Promise.all([
    chart(symbol), searchInfo(symbol), sharedChart('^GSPC'), isKr(symbol) ? naverNews(symbol) : yahooNews(symbol),
  ]);
  if (!meta?.regularMarketPrice) throw new Error(`'${symbol}' 시세를 찾을 수 없어요`);
  const type = meta.instrumentType ?? info.quoteType ?? 'EQUITY';
  const [bSym, bName] = isKr(symbol) ? (symbol.endsWith('.KQ') ? ['^KQ11', '코스닥'] : ['^KS11', '코스피'])
    : type === 'ETF' ? ['SPY', 'S&P500 ETF'] : SECTOR_ETF[info.sector] ?? ['SPY', 'S&P500 ETF'];
  const name = meta.shortName ?? meta.longName ?? info.shortname ?? symbol;
  const b = await sharedChart(bSym); // 2차: 업종을 알아야 정해지는 비교 기준
  const last = meta.regularMarketPrice;
  // 전일 종가: 마지막 봉이 오늘 거래분이면 그 앞 봉, 아니면 마지막 봉
  const lastDay = new Date((meta.regularMarketTime + (meta.gmtoffset ?? 0)) * 1000).toISOString().slice(0, 10);
  const prev = rows.at(-1)?.d === lastDay ? rows.at(-2)?.c : rows.at(-1)?.c;
  const changePct = pct(last, prev);
  const live = liveRows(rows, last);
  return {
    symbol, label: name, name, price: last, changePct,
    weekPct: rows.length > 5 ? pct(last, rows.at(-6).c) : null,
    monthPct: rows.length > 20 ? pct(last, rows.at(-21).c) : null,
    marketState: null, currency: meta.currency ?? null,
    spark: rows.slice(-30).map(({ d, c }) => ({ d, c })),
    tech: computeTech(live, { withChart: true, changePct, bench: { symbol: bSym, name: bName, rows: liveRows(b.rows, b.meta?.regularMarketPrice) }, spx: liveRows(spx.rows, spx.meta?.regularMarketPrice) }),
    quoteType: type, exchange: meta.fullExchangeName ?? meta.exchangeName ?? info.exchDisp ?? null,
    high52: meta.fiftyTwoWeekHigh ?? null, low52: meta.fiftyTwoWeekLow ?? null,
    profile: type === 'ETF' ? {} : { sector: info.sectorDisp ?? info.sector ?? null, industry: info.industryDisp ?? info.industry ?? null },
    benchmark: bSym, benchmarkName: bName, news: heads, events: [],
    fetchedAt: new Date().toISOString(), via: 'worker',
  };
}

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('origin') ?? '';
    const cors = { 'access-control-allow-origin': ALLOW_ORIGINS.includes(origin) ? origin : ALLOW_ORIGINS[0], vary: 'origin' };
    const send = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...cors, ...extra } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: { ...cors, 'access-control-allow-methods': 'GET' } });
    const url = new URL(req.url);
    if (req.method !== 'GET' || url.pathname !== '/lookup') return send(404, { error: 'not found' });
    // 다른 사이트에서 이 Worker를 무료 시세 API로 쓰지 못하게 (브라우저 요청 기준)
    if (origin && !ALLOW_ORIGINS.includes(origin)) return send(403, { error: 'origin not allowed' });
    const symbol = (url.searchParams.get('symbol') ?? '').trim().toUpperCase();
    if (!SYMBOL_RE.test(symbol)) return send(400, { error: '티커 형식이 아니에요' });

    const cache = caches.default;
    const key = new Request(`https://cache.local/v4/lookup/${symbol}`);
    const hit = await cache.match(key);
    if (hit) { const r = new Response(hit.body, hit); for (const [k, v] of Object.entries(cors)) r.headers.set(k, v); return r; }
    try {
      const data = await lookup(symbol);
      const res = send(200, data, { 'cache-control': 'public, max-age=600' });
      ctx.waitUntil(cache.put(key, res.clone()));
      return res;
    } catch (e) {
      return send(200, { error: e.message });
    }
  },
};
