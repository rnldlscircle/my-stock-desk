// 일정 캘린더: 실적 발표(예정·지난 결과) · 배당 · 뉴스에서 추출한 일정 · 직접 입력 · 매크로
import path from 'node:path';
import { config, yf, DATA, STATE, readJson, writeJson, nowIso, pMap, notify, alertOnce, kst } from './lib.js';

const EVENTS_FILE = path.join(STATE, 'events.json');
const TYPE_NAME = { earnings: '실적 발표', dividend: '배당', meeting: '주주총회', event: '기업 행사', macro: '매크로', other: '기타' };
const FROM_KO = { 실적발표: 'earnings', 주주총회: 'meeting', 투자자행사: 'event', '제품·출시': 'event', '규제·판결': 'event', 배당: 'dividend', 기타: 'other' };

/** ISO → 한국시간 날짜·시각 */
function toKst(d) {
  const s = new Date(d).toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }); // "2026-12-08 13:45:00"
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
}
/** 미국 실적 발표 시각(UTC) → 장 전/장 후 */
function session(d) {
  const h = new Date(d).getUTCHours();
  return h < 14 ? '장 시작 전' : h >= 20 ? '장 마감 후' : '장중';
}
const money = (v) => (v == null ? '–' : v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${v.toLocaleString()}`);
const eps = (v) => (v == null ? '–' : `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`);

export async function yahooEvents(h) {
  const out = [];
  try {
    const r = await yf.quoteSummary(h.ticker, { modules: ['calendarEvents', 'earnings'] });
    const ce = r.calendarEvents ?? {};
    const e = ce.earnings ?? {};
    // 다음 실적 발표 (컨센서스 포함)
    for (const d of (e.earningsDate ?? []).slice(0, 1)) {
      const k = toKst(d);
      out.push({
        date: k.date, time: e.isEarningsDateEstimate ? null : k.time,
        ticker: h.ticker, type: 'earnings',
        title: `${h.name} ${[r.earnings?.earningsChart?.currentQuarterEstimateDate, r.earnings?.earningsChart?.currentQuarterEstimateYear].filter(Boolean).join('')} 실적 발표`.replace(/\s+/g, ' '),
        detail: [
          e.isEarningsDateEstimate ? '날짜 추정(회사 미확정)' : `미국 ${session(d)} · 한국시간 ${k.time}`,
          `EPS 예상 ${eps(e.earningsAverage)} (${eps(e.earningsLow)}~${eps(e.earningsHigh)})`,
          e.revenueAverage ? `매출 예상 ${money(e.revenueAverage)}` : null,
        ].filter(Boolean).join(' · '),
        estimate: !!e.isEarningsDateEstimate, source: 'Yahoo',
      });
    }
    // 지난 실적 (최근 4분기 결과)
    for (const q of r.earnings?.earningsChart?.quarterly ?? []) {
      if (!q.reportedDate) continue;
      const k = toKst(q.reportedDate);
      const sp = q.surprisePct != null ? +q.surprisePct : null;
      out.push({
        date: k.date, time: k.time, ticker: h.ticker, type: 'earnings',
        title: `${h.name} ${q.calendarQuarter ?? q.date} 실적`,
        detail: `EPS ${eps(q.actual)} vs 예상 ${eps(q.estimate)}${sp != null ? ` (서프라이즈 ${sp > 0 ? '+' : ''}${sp.toFixed(1)}%)` : ''}`,
        result: q.actual != null && q.estimate != null ? (q.actual > q.estimate ? 'beat' : q.actual < q.estimate ? 'miss' : 'inline') : null,
        estimate: false, source: 'Yahoo',
      });
    }
    // 배당
    if (ce.exDividendDate) out.push({ date: toKst(ce.exDividendDate).date, ticker: h.ticker, type: 'dividend', title: `${h.name} 배당락일`, detail: '이 날 전까지 보유해야 배당 대상', source: 'Yahoo' });
    if (ce.dividendDate) out.push({ date: toKst(ce.dividendDate).date, ticker: h.ticker, type: 'dividend', title: `${h.name} 배당 지급일`, detail: '', source: 'Yahoo' });
  } catch (err) {
    console.warn(`  일정 실패 ${h.ticker}: ${err.message}`);
  }
  return out;
}

/** 뉴스 분류 때 추출된 일정 → state/events.json 에 누적 (기사 DB는 10일 뒤 지워지므로) */
function newsEvents() {
  const store = readJson(EVENTS_FILE, {});
  const db = readJson(path.join(STATE, 'news-db.json'), { items: {} });
  const nameOf = Object.fromEntries(config.holdings.map((h) => [h.ticker, h.name]));
  for (const v of Object.values(db.items)) {
    if (!v.event || !v.key?.startsWith('h:')) continue;
    const ticker = v.key.slice(2);
    const type = FROM_KO[v.event.type] ?? 'other';
    const key = `${ticker}:${v.event.date}:${type}`;
    store[key] ??= {
      date: v.event.date, ticker, type, title: `${nameOf[ticker] ?? ticker} ${v.event.title}`,
      detail: `기사: ${v.title}`, link: v.link, source: '뉴스 추출', addedAt: nowIso(),
    };
  }
  // 1년 지난 일정 정리
  const cutoff = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  for (const [k, e] of Object.entries(store)) if (e.date < cutoff) delete store[k];
  writeJson(EVENTS_FILE, store);
  return Object.values(store).filter((e) => nameOf[e.ticker]); // 관심종목에서 제거된 종목은 숨김
}

export async function runCalendar() {
  console.log('▶ 일정 수집');
  const yahoo = (await pMap(config.holdings, yahooEvents, 4)).flat();
  const news = newsEvents().filter((n) =>
    // Yahoo 실적 일정과 3일 이내로 겹치는 뉴스 실적 일정은 중복으로 보고 제외
    !(n.type === 'earnings' && yahoo.some((y) => y.ticker === n.ticker && y.type === 'earnings' && Math.abs(Date.parse(y.date) - Date.parse(n.date)) <= 3 * 864e5)));
  const nameOf = Object.fromEntries(config.holdings.map((h) => [h.ticker, h.name]));
  const manual = (config.events?.manual ?? []).map((e) => ({
    ...e, type: FROM_KO[e.type] ?? (TYPE_NAME[e.type] ? e.type : 'other'),
    title: e.ticker && nameOf[e.ticker] && !e.title.includes(nameOf[e.ticker]) ? `${nameOf[e.ticker]} ${e.title}` : e.title,
    detail: e.note ?? '', source: '직접 입력',
  }));
  const macro = (config.events?.macro ?? []).map((e) => ({ ...e, ticker: null, type: 'macro', detail: e.note ?? '', source: '매크로' }));

  const events = [...yahoo, ...news, ...manual, ...macro]
    .map((e, i) => ({ id: `${e.date}-${e.ticker ?? 'm'}-${e.type}-${i}`, typeName: TYPE_NAME[e.type], ...e }))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
  writeJson(path.join(DATA, 'calendar.json'), { updatedAt: nowIso(), events });
  console.log(`  일정 ${events.length}건 (Yahoo ${yahoo.length} · 뉴스 ${news.length} · 직접 ${manual.length} · 매크로 ${macro.length})`);

  // 실적 발표 임박 알림
  const today = kst().date;
  const days = config.alerts.earningsRemindDays ?? 1;
  for (const e of events) {
    if (e.type !== 'earnings' || e.result || !e.ticker) continue;
    const diff = Math.round((Date.parse(e.date) - Date.parse(today)) / 864e5);
    if (diff < 0 || diff > days || !alertOnce(`earn:${e.ticker}:${e.date}`)) continue;
    await notify(`📅 *${e.title}* ${diff === 0 ? '오늘' : `D-${diff}`} (${e.date}${e.time ? ` ${e.time} KST` : ''})\n${e.detail}`);
  }
  return events;
}
