// 기술적 지표: 이동평균, RSI, MACD, 52주 범위, 거래량, 크로스 → 추세 점수와 신호
const p6 = (x) => (x == null || !Number.isFinite(x) ? null : +x.toPrecision(6));
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : +x.toFixed(2));
const pct = (a, b) => (a != null && b ? r2(((a - b) / b) * 100) : null);

/** 단순 이동평균 시리즈 (앞부분은 null) */
export function smaSeries(vals, n) {
  const out = Array(vals.length).fill(null);
  let sum = 0;
  for (let i = 0; i < vals.length; i++) {
    sum += vals[i];
    if (i >= n) sum -= vals[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}
function emaSeries(vals, n) {
  const k = 2 / (n + 1);
  const out = [];
  vals.forEach((v, i) => out.push(i === 0 ? v : v * k + out[i - 1] * (1 - k)));
  return out;
}
/** Wilder RSI */
function rsiSeries(vals, n = 14) {
  const out = Array(vals.length).fill(null);
  if (vals.length <= n) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = vals[i] - vals[i - 1]; d > 0 ? (g += d) : (l -= d); }
  g /= n; l /= n;
  out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < vals.length; i++) {
    const d = vals[i] - vals[i - 1];
    g = (g * (n - 1) + Math.max(d, 0)) / n;
    l = (l * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}

/** Wilder ATR (고가·저가 없으면 종가 변화로 대체) */
function atrSeries(rows, n = 14) {
  const tr = rows.map((r, i) => {
    const pc = i ? rows[i - 1].c : r.c;
    const hi = r.h ?? r.c, lo = r.l ?? r.c;
    return Math.max(hi - lo, Math.abs(hi - pc), Math.abs(lo - pc));
  });
  const out = Array(rows.length).fill(null);
  if (rows.length <= n) return out;
  let a = tr.slice(1, n + 1).reduce((s, x) => s + x, 0) / n;
  out[n] = a;
  for (let i = n + 1; i < rows.length; i++) { a = (a * (n - 1) + tr[i]) / n; out[i] = a; }
  return out;
}

/** 상대강도: 종목/기준 비율의 기간 변화율(%p). 날짜로 맞춰서 계산 */
function relStrength(rows, benchRows) {
  if (!benchRows?.length) return null;
  const bMap = new Map(benchRows.map((r) => [r.d, r.c]));
  const pairs = rows.filter((r) => bMap.has(r.d)).map((r) => ({ d: r.d, c: r.c, b: bMap.get(r.d) }));
  if (pairs.length < 25) return null;
  // 마지막 봉은 실시간 가격이 반영된 종목 쪽에 맞춰 기준도 최신값 사용
  const lastB = benchRows.at(-1).c;
  if (pairs.at(-1).d !== rows.at(-1).d) pairs.push({ d: rows.at(-1).d, c: rows.at(-1).c, b: lastB });
  const ratio = pairs.map((p) => p.c / p.b);
  const chg = (n) => (ratio.length > n ? r2((ratio.at(-1) / ratio.at(-1 - n) - 1) * 100) : null);
  const ret = (arr, n) => (arr.length > n ? r2((arr.at(-1) / arr.at(-1 - n) - 1) * 100) : null);
  return {
    rs1m: chg(21), rs3m: chg(63), rs6m: chg(126),
    self3m: ret(pairs.map((p) => p.c), 63), bench3m: ret(pairs.map((p) => p.b), 63),
    pairs,
  };
}

/** 두 시리즈의 최근 교차(a가 b를 위로 = up) 찾기 */
function lastCross(a, b, lookback) {
  for (let i = a.length - 1; i > 0 && i >= a.length - lookback; i--) {
    if ([a[i], b[i], a[i - 1], b[i - 1]].some((x) => x == null)) return null;
    if (a[i - 1] <= b[i - 1] && a[i] > b[i]) return { dir: 'up', daysAgo: a.length - 1 - i };
    if (a[i - 1] >= b[i - 1] && a[i] < b[i]) return { dir: 'down', daysAgo: a.length - 1 - i };
  }
  return null;
}
const when = (d) => (d === 0 ? '오늘' : `${d}거래일 전`);

/**
 * rows: [{d, c, v}] 오래된 → 최신 (1년 이상 권장)
 * withChart: 보유종목용 차트 시리즈 포함 여부
 */
export function computeTech(rows, { withChart = false, bench = null, spx = null, changePct = null } = {}) {
  if (rows.length < 30) return null;
  const c = rows.map((r) => r.c);
  const last = c.at(-1);
  const ma20 = smaSeries(c, 20), ma50 = smaSeries(c, 50), ma200 = smaSeries(c, 200);
  const rsi = rsiSeries(c, 14);
  const e12 = emaSeries(c, 12), e26 = emaSeries(c, 26);
  const macd = c.map((_, i) => e12[i] - e26[i]);
  const sig = emaSeries(macd, 9);
  const hist = macd.map((m, i) => m - sig[i]);

  const yr = rows.slice(-252);
  const high52 = Math.max(...yr.map((r) => r.c)), low52 = Math.min(...yr.map((r) => r.c));
  const vols = rows.map((r) => r.v).filter((v) => v > 0);
  const volRatio = vols.length > 21 ? r2(vols.at(-1) / (vols.slice(-21, -1).reduce((a, b) => a + b, 0) / 20)) : null;

  const t = {
    ma20: r2(ma20.at(-1)), ma50: r2(ma50.at(-1)), ma200: r2(ma200.at(-1)),
    vsMa20: pct(last, ma20.at(-1)), vsMa50: pct(last, ma50.at(-1)), vsMa200: pct(last, ma200.at(-1)),
    rsi: r2(rsi.at(-1)),
    macd: { line: r2(macd.at(-1)), signal: r2(sig.at(-1)), hist: r2(hist.at(-1)) },
    high52: r2(high52), low52: r2(low52),
    pos52: high52 > low52 ? Math.round(((last - low52) / (high52 - low52)) * 100) : null,
    offHigh: pct(last, high52),
    volRatio,
  };

  // 변동성: ATR(14)과 오늘 움직임이 평소의 몇 배인지
  const atr = atrSeries(rows, 14);
  t.atr = r2(atr.at(-1));
  t.atrPct = atr.at(-1) != null ? r2((atr.at(-1) / last) * 100) : null;
  t.moveVsAtr = t.atrPct && changePct != null ? r2(Math.abs(changePct) / t.atrPct) : null;

  // 거래량: 최근 20일 상승일 거래량 / 하락일 거래량 (1보다 크면 매수세 우위)
  const recent = rows.slice(-21);
  let upV = 0, dnV = 0;
  recent.forEach((r, i) => { if (!i || !r.v) return; r.c >= recent[i - 1].c ? (upV += r.v) : (dnV += r.v); });
  t.upDownVol = dnV ? r2(upV / dnV) : null;

  // 상대강도: 업종 기준 ETF, S&P 500
  if (bench) {
    const rs = relStrength(rows, bench.rows);
    if (rs) {
      const { pairs, ...rest } = rs;
      t.rs = { symbol: bench.symbol, name: bench.name, ...rest };
      if (withChart) t._rsPairs = pairs;
    }
  }
  if (spx) {
    const rs = relStrength(rows, spx);
    if (rs) t.rsSpx = { rs1m: rs.rs1m, rs3m: rs.rs3m };
  }

  // 추세 점수 (-6 ~ +6): 가격·이평 배열·MACD 방향
  const checks = [
    [last, ma20.at(-1)], [last, ma50.at(-1)], [last, ma200.at(-1)],
    [ma20.at(-1), ma50.at(-1)], [ma50.at(-1), ma200.at(-1)], [hist.at(-1), 0],
  ].filter(([a, b]) => a != null && b != null);
  const raw = checks.reduce((s, [a, b]) => s + (a > b ? 1 : a < b ? -1 : 0), 0);
  t.score = checks.length ? Math.round((raw / checks.length) * 6) : 0; // 지표가 빠져도 같은 척도로
  t.trend = t.score >= 4 ? 'strong-up' : t.score >= 2 ? 'up' : t.score <= -4 ? 'strong-down' : t.score <= -2 ? 'down' : 'side';

  // 신호 (pos = 긍정, neg = 부정, neu = 참고)
  const s = [];
  const gc = lastCross(ma50, ma200, 20);
  if (gc) s.push(gc.dir === 'up' ? ['pos', `골든크로스 50·200일선 (${when(gc.daysAgo)})`] : ['neg', `데드크로스 50·200일선 (${when(gc.daysAgo)})`]);
  const sc = lastCross(ma20, ma50, 10);
  if (sc) s.push(sc.dir === 'up' ? ['pos', `20일선이 50일선 상향 돌파 (${when(sc.daysAgo)})`] : ['neg', `20일선이 50일선 하향 이탈 (${when(sc.daysAgo)})`]);
  const pc = lastCross(c, ma200, 5);
  if (pc) s.push(pc.dir === 'up' ? ['pos', `200일선 회복 (${when(pc.daysAgo)})`] : ['neg', `200일선 이탈 (${when(pc.daysAgo)})`]);
  const mc = lastCross(hist, Array(hist.length).fill(0), 3);
  if (mc) s.push(mc.dir === 'up' ? ['pos', `MACD 시그널 상향 돌파 (${when(mc.daysAgo)})`] : ['neg', `MACD 시그널 하향 돌파 (${when(mc.daysAgo)})`]);
  if (t.rsi >= 70) s.push(['neg', `RSI ${Math.round(t.rsi)} 과매수 구간`]);
  else if (t.rsi <= 30) s.push(['pos', `RSI ${Math.round(t.rsi)} 과매도 구간 (반등 여지)`]);
  if (t.pos52 >= 95) s.push(['pos', '52주 신고가 부근']);
  else if (t.pos52 <= 5) s.push(['neg', '52주 신저가 부근']);
  if (t.volRatio >= 2) s.push(['neu', `거래량 평소의 ${t.volRatio.toFixed(1)}배`]);
  if (t.rs?.rs3m >= 10) s.push(['pos', `${t.rs.name} 대비 3개월 ${t.rs.rs3m.toFixed(1)}%p 강세`]);
  else if (t.rs?.rs3m <= -10) s.push(['neg', `${t.rs.name} 대비 3개월 ${Math.abs(t.rs.rs3m).toFixed(1)}%p 약세`]);
  if (t.moveVsAtr >= 2) s.push(['neu', `오늘 움직임이 평소 변동폭의 ${t.moveVsAtr.toFixed(1)}배`]);
  t.signals = s.map(([type, text]) => ({ type, text }));
  t.freshCross = gc && gc.daysAgo <= 1 ? gc.dir : null; // 알림용: 막 발생한 골든/데드크로스

  if (withChart) {
    const from = Math.max(0, rows.length - 130);
    const vAvg = smaSeries(rows.map((r) => r.v || 0), 20);
    const rsMap = new Map((t._rsPairs ?? []).map((p) => [p.d, p.c / p.b]));
    t.chart = rows.slice(from).map((r, j) => {
      const i = from + j;
      return { d: r.d, o: p6(r.o), h: p6(r.h), l: p6(r.l), c: r.c, a20: r2(ma20[i]), a50: r2(ma50[i]), a200: r2(ma200[i]), v: r.v || 0, va: Math.round(vAvg[i] ?? 0), rs: rsMap.has(r.d) ? +rsMap.get(r.d).toPrecision(6) : null };
    });
    t.histSeries = hist.slice(-60).map(r2);
    t.rsiSeries = rsi.slice(-60).map(r2);
  }
  delete t._rsPairs;
  return t;
}
