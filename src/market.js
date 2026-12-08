// 시세 수집: 지수·환율·금리·원자재, 미국/국내 섹터, 관심산업 ETF, 보유종목
import path from 'node:path';
import { config, yf, DATA, writeJson, nowIso, pMap, notify, alertOnce, kst } from './lib.js';

const pct = (a, b) => (a != null && b ? +(((a - b) / b) * 100).toFixed(2) : null);

/** 최근 ~45일 일봉 → 스파크라인, 주간·월간 등락률 */
async function history(symbol) {
  try {
    const period1 = new Date(Date.now() - 45 * 864e5);
    const { quotes } = await yf.chart(symbol, { period1, interval: '1d' });
    const rows = quotes.filter((q) => q.close != null).map((q) => ({ d: q.date.toISOString().slice(0, 10), c: +q.close.toFixed(4) }));
    return rows.slice(-30);
  } catch (e) {
    console.warn(`  차트 실패 ${symbol}: ${e.message}`);
    return [];
  }
}

export async function runMarket() {
  console.log('▶ 시세 수집');
  const industryEtfs = config.industries.flatMap((i) => [
    { symbol: i.etf, label: `${i.name} (미국 ETF)`, industry: i.id },
    ...(i.krEtf ? [{ symbol: i.krEtf, label: `${i.name} (국내 ETF)`, industry: i.id }] : []),
  ]);
  const holdings = config.holdings.map((h) => ({ symbol: h.ticker, label: h.name }));
  const groups = { overview: config.overview, usSectors: config.usSectors, krSectors: config.krSectors, themes: industryEtfs, holdings };

  const symbols = [...new Set(Object.values(groups).flat().map((x) => x.symbol))];
  const quotes = await yf.quote(symbols);
  const qMap = Object.fromEntries(quotes.map((q) => [q.symbol, q]));
  const hist = Object.fromEntries(await pMap(symbols, async (s) => [s, await history(s)], 6));

  const build = (item) => {
    const q = qMap[item.symbol] ?? {};
    const h = hist[item.symbol] ?? [];
    const last = q.regularMarketPrice ?? h.at(-1)?.c;
    return {
      ...item,
      name: q.shortName ?? q.longName ?? item.symbol,
      price: last ?? null,
      changePct: q.regularMarketChangePercent != null ? +q.regularMarketChangePercent.toFixed(2) : null,
      weekPct: h.length > 5 ? pct(last, h.at(-6).c) : null,
      monthPct: h.length > 20 ? pct(last, h.at(-21).c) : null,
      marketState: q.marketState ?? null,
      currency: q.currency ?? null,
      spark: h,
    };
  };

  const out = { updatedAt: nowIso() };
  for (const [k, list] of Object.entries(groups)) out[k] = list.map(build);
  out.marketState = { us: qMap['^GSPC']?.marketState ?? null, kr: qMap['^KS11']?.marketState ?? null };
  writeJson(path.join(DATA, 'market.json'), out);
  console.log(`  ${symbols.length}개 종목 저장`);

  // 보유종목 급등락 알림 (하루 1회)
  const today = kst().date;
  for (const h of out.holdings) {
    if (h.changePct == null || Math.abs(h.changePct) < config.alerts.priceMovePct) continue;
    if (!alertOnce(`${today}:${h.symbol}:price`)) continue;
    const arrow = h.changePct > 0 ? '🔺급등' : '🔻급락';
    await notify(`${arrow} *${h.label} (${h.symbol})* ${h.changePct > 0 ? '+' : ''}${h.changePct}% · $${h.price}`);
  }
  return out;
}
