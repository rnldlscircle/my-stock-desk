// 데일리(미장 마감/국장 마감)·위클리 브리핑 생성
import path from 'node:path';
import { config, DATA, readJson, writeJson, nowIso, askClaude, notify, kst } from './lib.js';

const TYPES = {
  'us-close': { name: '미장 마감 브리핑', window: 1, focus: '간밤 미국 증시 마감 결과와 보유종목 움직임, 오늘 국장에 미칠 영향' },
  'kr-close': { name: '국장 마감 브리핑', window: 1, focus: '오늘 한국 증시 마감 결과와 관심 산업 흐름, 오늘 밤 미장에서 볼 포인트' },
  weekly: { name: '위클리 리포트', window: 7, focus: '이번 주 시장·섹터 흐름 정리, 보유종목별 한 주 이슈 평가, 다음 주 일정과 체크포인트' },
};

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'summary', 'market_points', 'holdings', 'industries', 'watch'],
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    market_points: { type: 'array', items: { type: 'string' } },
    holdings: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['ticker', 'signal', 'comment'],
        properties: {
          ticker: { type: 'string' },
          signal: { type: 'string', enum: ['positive', 'negative', 'neutral'] },
          comment: { type: 'string' },
        },
      },
    },
    industries: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'comment'],
        properties: { id: { type: 'string' }, comment: { type: 'string' } },
      },
    },
    watch: { type: 'array', items: { type: 'string' } },
  },
};

const fmt = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x}%`);

function buildContext(type) {
  const m = readJson(path.join(DATA, 'market.json'), {});
  const n = readJson(path.join(DATA, 'news.json'), {});
  const t = TYPES[type];
  const chg = (x) => (type === 'weekly' ? `주간 ${fmt(x.weekPct)}` : `일간 ${fmt(x.changePct)} / 주간 ${fmt(x.weekPct)}`);
  const since = Date.now() - t.window * 864e5;

  const out = [];
  out.push('# 시장 지표', ...(m.overview ?? []).map((x) => `- ${x.label}: ${x.price} (${chg(x)})`));
  out.push('# 미국 섹터 ETF', ...(m.usSectors ?? []).map((x) => `- ${x.label}(${x.symbol}): ${chg(x)}`));
  out.push('# 국내 업종 ETF', ...(m.krSectors ?? []).map((x) => `- ${x.label}: ${chg(x)}`));
  out.push('# 팀원 분석 종목 (팀원 전체 합집합)');
  const perTicker = config.holdings.length > 12 ? 6 : 12; // 종목이 많아지면 종목당 기사 수를 줄여 입력 비용 관리
  for (const h of config.holdings) {
    const q = (m.holdings ?? []).find((x) => x.symbol === h.ticker) ?? {};
    out.push(`## ${h.name} (${h.ticker}) $${q.price} ${chg(q)}`);
    const t = q.tech;
    if (t) {
      const TR = { 'strong-up': '강한 상승추세', up: '상승추세', side: '횡보·전환', down: '하락추세', 'strong-down': '강한 하락추세' };
      out.push(`- [기술적] ${TR[t.trend]}(점수 ${t.score}/6) · 20일선 대비 ${fmt(t.vsMa20)} · 50일선 ${fmt(t.vsMa50)} · 200일선 ${fmt(t.vsMa200)} · RSI ${t.rsi} · 52주 범위 위치 ${t.pos52}% · 평소 하루 변동폭(ATR) ±${t.atrPct}%${t.rs ? ` · ${t.rs.name} 대비 3개월 상대강도 ${fmt(t.rs.rs3m)}p` : ''}${t.signals.length ? ' · 신호: ' + t.signals.map((s) => s.text).join(', ') : ''}`);
    }
    const items = (n.holdings?.[h.ticker]?.items ?? []).filter((i) => Date.parse(i.publishedAt) >= since).slice(0, perTicker);
    out.push(...(items.length ? items.map((i) => `- [${i.sentiment}/${i.impact}/${i.category}] ${i.summary}`) : ['- (해당 기간 주요 기사 없음)']));
  }
  out.push('# 관심 산업');
  for (const ind of config.industries) {
    const d = n.industryDigest?.[ind.id];
    const etf = (m.themes ?? []).find((x) => x.symbol === ind.etf);
    out.push(`## id=${ind.id} ${ind.name} — ${ind.etf} ${etf ? chg(etf) : ''}`);
    if (d) out.push(`- 톤: ${d.tone} / ${d.headline}`, ...d.points.map((p) => `- ${p.text}`));
  }
  // 다가오는 일정 (watch 작성용)
  const cal = readJson(path.join(DATA, 'calendar.json'), { events: [] });
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  const until = new Date(Date.now() + (type === 'weekly' ? 21 : 14) * 864e5).toISOString().slice(0, 10);
  const upcoming = cal.events.filter((e) => e.date >= today && e.date <= until && !e.result);
  out.push('# 다가오는 일정 (한국시간)', ...(upcoming.length ? upcoming.map((e) => `- ${e.date} ${e.title}${e.estimate ? ' (날짜 추정)' : ''} — ${e.detail}`) : ['- (없음)']));
  return out.join('\n');
}

export async function runBriefing(type) {
  const t = TYPES[type];
  if (!t) throw new Error(`알 수 없는 브리핑 유형: ${type}`);
  console.log(`▶ ${t.name} 생성`);
  const k = kst();

  const b = await askClaude({
    task: 'briefing',
    label: t.name,
    system: `당신은 한국인 개인투자자 팀(8명, 미국 주식 위주·한국 주식 병행)의 공용 리서치 비서입니다.
주어진 시장 데이터와 뉴스 분석만 근거로, 매일 아침·저녁에 읽는 짧은 브리핑을 한국어로 씁니다.
- 숫자는 주어진 데이터만 사용하고 추측한 수치를 만들지 마세요.
- 매수/매도 권유가 아니라 "무엇이 일어났고 왜 중요한지"를 정리하세요.
- title: 그날 시장을 압축한 제목(25자 내외). summary: 2~3문장 시장 총평(팀 공통이므로 특정 개인 종목 위주로 쓰지 말 것).
- market_points: 시장·섹터 핵심 3~5개. holdings: 주어진 분석 종목 전부(빠짐없이)에 대해 signal과 1~2문장 코멘트. 팀원마다 자기 종목 코멘트만 보므로 코멘트끼리 서로 참조하지 마세요.
  뉴스가 핵심이고, [기술적] 줄은 추세가 뉴스와 같은 방향인지 엇갈리는지 짧게 덧붙이는 용도로만 쓰세요.
- industries: 관심 산업 전부(id 그대로)에 대해 한 문장. watch: 다음에 지켜볼 일정·지표·이슈 2~4개.`,
    schema: SCHEMA,
    prompt: `브리핑 유형: ${t.name} (${k.date} KST)\n초점: ${t.focus}\n\n${buildContext(type)}`,
  });

  const file = path.join(DATA, 'briefings.json');
  const list = readJson(file, []);
  const entry = { id: `${k.date}-${type}`, type, typeName: t.name, date: k.date, createdAt: nowIso(), ...b };
  const next = [entry, ...list.filter((x) => x.id !== entry.id)].slice(0, 60);
  writeJson(file, next);

  const icon = { positive: '🔴▲', negative: '🔵▼', neutral: '⚪' };
  await notify([
    `📊 *${t.name} · ${k.date}*`,
    `*${b.title}*`,
    b.summary,
    '',
    ...b.holdings.map((h) => `${icon[h.signal]} *${h.ticker}* ${h.comment}`),
    '',
    '👀 ' + b.watch.join(' / '),
  ].join('\n'));
  return entry;
}
