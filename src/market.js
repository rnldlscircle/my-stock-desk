// 시세 수집: 지수·환율·금리·원자재, 미국/국내 섹터, 관심산업 ETF, 분석 종목 + 기술적 지표
import path from 'node:path';
import { config, yf, DATA, writeJson, nowIso, pMap, notify, alertOnce, kst } from './lib.js';
import { computeTech } from './technical.js';

const pct = (a, b) => (a != null && b ? +(((a - b) / b) * 100).toFixed(2) : null);

/** 약 13개월 일봉 (200일선·52주 범위 계산용) */
export async function history(symbol) {
  try {
    const period1 = new Date(Date.now() - 400 * 864e5);
    const { quotes } = await yf.chart(symbol, { period1, interval: '1d' });
    return quotes
      .filter((q) => q.close != null)
      .map((q) => ({ d: q.date.toISOString().slice(0, 10), c: +q.close.toFixed(4), h: q.high ?? null, l: q.low ?? null, v: q.volume ?? 0 }));
  } catch (e) {
    console.warn(`  차트 실패 ${symbol}: ${e.message}`);
    return [];
  }
}

/** 마지막 봉을 실시간 가격으로 맞춰 지표가 현재가 기준이 되도록 */
export const liveRows = (h = [], last) => (h.length && last != null ? [...h.slice(0, -1), { ...h.at(-1), c: last }] : h);

/**
 * 시세 + 일봉 → 화면용 종목 객체
 * opts.bench: { symbol, name, rows }  opts.spx: rows  opts.withChart: 보유·관심종목용 차트 포함
 */
export function makeItem(item, q = {}, h = [], { bench = null, spx = null, withChart = false } = {}) {
  const last = q.regularMarketPrice ?? h.at(-1)?.c;
  const changePct = q.regularMarketChangePercent != null ? +q.regularMarketChangePercent.toFixed(2) : null;
  return {
    ...item,
    name: q.shortName ?? q.longName ?? item.symbol,
    price: last ?? null,
    changePct,
    weekPct: h.length > 5 ? pct(last, h.at(-6).c) : null,
    monthPct: h.length > 20 ? pct(last, h.at(-21).c) : null,
    marketState: q.marketState ?? null,
    currency: q.currency ?? null,
    spark: h.slice(-30).map(({ d, c }) => ({ d, c })),
    tech: computeTech(liveRows(h, last), { withChart, changePct, bench, spx }),
  };
}

export async function runMarket() {
  console.log('▶ 시세 수집');
  const industryEtfs = config.industries.flatMap((i) => [
    { symbol: i.etf, label: `${i.name} (미국 ETF)`, industry: i.id },
    ...(i.krEtf ? [{ symbol: i.krEtf, label: `${i.name} (국내 ETF)`, industry: i.id }] : []),
  ]);
  const holdings = config.holdings.map((h) => ({ symbol: h.ticker, label: h.name, owned: h.owned !== false }));
  const groups = { overview: config.overview, usSectors: config.usSectors, krSectors: config.krSectors, themes: industryEtfs, holdings };

  const benchSyms = config.holdings.map((h) => h.benchmark).filter(Boolean);
  const allSyms = [...new Set([...Object.values(groups).flat().map((x) => x.symbol), ...benchSyms, '^GSPC'])];
  const quotes = await yf.quote(allSyms);
  const qMap = Object.fromEntries(quotes.map((q) => [q.symbol, q]));
  const hist = Object.fromEntries(await pMap(allSyms, async (s) => [s, await history(s)], 6));
  const live = (s) => liveRows(hist[s], qMap[s]?.regularMarketPrice);

  const out = { updatedAt: nowIso() };
  for (const [k, list] of Object.entries(groups)) {
    out[k] = list.map((x) => {
      if (k !== 'holdings') return makeItem(x, qMap[x.symbol], hist[x.symbol]);
      const hc = config.holdings.find((c) => c.ticker === x.symbol);
      return makeItem(x, qMap[x.symbol], hist[x.symbol], {
        withChart: true,
        bench: hc?.benchmark ? { symbol: hc.benchmark, name: hc.benchmarkName ?? hc.benchmark, rows: live(hc.benchmark) } : null,
        spx: live('^GSPC'),
      });
    });
  }
  out.marketState = { us: qMap['^GSPC']?.marketState ?? null, kr: qMap['^KS11']?.marketState ?? null };
  writeJson(path.join(DATA, 'market.json'), out);
  console.log(`  ${allSyms.length}개 종목 저장`);

  // 분석 종목 알림: 급등락(종목별 평소 변동폭 ATR 기준) · 골든/데드크로스 (하루 1회)
  const today = kst().date;
  const { atrMultiple = 2, minMovePct = 3 } = config.alerts;
  for (const h of out.holdings) {
    const atrPct = h.tech?.atrPct;
    const limit = Math.max(minMovePct, atrPct ? atrPct * atrMultiple : 5);
    if (h.changePct != null && Math.abs(h.changePct) >= limit && alertOnce(`${today}:${h.symbol}:price`)) {
      const times = atrPct ? ` (평소 하루 변동폭 ±${atrPct.toFixed(1)}%의 ${(Math.abs(h.changePct) / atrPct).toFixed(1)}배)` : '';
      await notify(`${h.changePct > 0 ? '🔺급등' : '🔻급락'} *${h.label} (${h.symbol})* ${h.changePct > 0 ? '+' : ''}${h.changePct}% · ${h.price}${times}`);
    }
    const x = h.tech?.freshCross;
    if (x && alertOnce(`${today}:${h.symbol}:cross:${x}`)) {
      await notify(`${x === 'up' ? '✨ 골든크로스' : '☠️ 데드크로스'} *${h.label} (${h.symbol})* 50일선이 200일선을 ${x === 'up' ? '상향' : '하향'} 돌파`);
    }
  }
  return out;
}
