// 뉴스 수집(Google News RSS) → Claude로 호재/악재 분류 → 산업별 다이제스트
import path from 'node:path';
import Parser from 'rss-parser';
import { config, DATA, STATE, readJson, writeJson, hashId, nowIso, askClaude, notify, alertOnce } from './lib.js';

const parser = new Parser({ timeout: 20000 });
const DB_FILE = path.join(STATE, 'news-db.json');
const KEEP_DAYS = 10;

function rssUrl(query, lang, window = '2d') {
  const p = lang === 'ko'
    ? { hl: 'ko', gl: 'KR', ceid: 'KR:ko' }
    : { hl: 'en-US', gl: 'US', ceid: 'US:en' };
  return 'https://news.google.com/rss/search?' + new URLSearchParams({ q: `${query} when:${window}`, ...p });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchFeed(query, lang, window, retry = 1) {
  try {
    await sleep(700); // Google News 요청 간격 (429 방지)
    const feed = await parser.parseURL(rssUrl(query, lang, window));
    return feed.items.map((it) => {
      const raw = it.title ?? '';
      const cut = raw.lastIndexOf(' - ');
      const title = cut > 0 ? raw.slice(0, cut) : raw;
      const source = cut > 0 ? raw.slice(cut + 3) : '';
      return {
        id: hashId(title.toLowerCase().replace(/\W+/g, '')),
        title, source, lang,
        link: it.link,
        publishedAt: it.isoDate ?? new Date(it.pubDate).toISOString(),
      };
    });
  } catch (e) {
    if (retry > 0) { await sleep(5000); return fetchFeed(query, lang, window, retry - 1); }
    console.warn(`  RSS 실패 [${query}/${lang}]: ${e.message}`);
    return [];
  }
}

// ---------- 1) 수집 ----------
async function collect(db) {
  const jobs = [
    ...config.holdings.flatMap((h) => [
      { key: `h:${h.ticker}`, q: h.queryEn, lang: 'en', win: '2d', max: 25 },
      { key: `h:${h.ticker}`, q: h.queryKo, lang: 'ko', win: '2d', max: 15 },
    ]),
    ...config.industries.flatMap((i) => [
      { key: `i:${i.id}`, q: i.queryEn, lang: 'en', win: '1d', max: 15 },
      { key: `i:${i.id}`, q: i.queryKo, lang: 'ko', win: '1d', max: 10 },
    ]),
  ];
  let added = 0;
  for (const j of jobs) {
    const items = (await fetchFeed(j.q, j.lang, j.win))
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .slice(0, j.max);
    for (const it of items) {
      const k = `${j.key}:${it.id}`;
      if (db.items[k]) continue;
      db.items[k] = { ...it, key: j.key, collectedAt: nowIso(), analyzed: false };
      added++;
    }
  }
  const cutoff = Date.now() - KEEP_DAYS * 864e5;
  for (const [k, v] of Object.entries(db.items)) if (Date.parse(v.publishedAt) < cutoff) delete db.items[k];
  console.log(`  새 기사 ${added}건 (보관 ${Object.keys(db.items).length}건)`);
}

// ---------- 2) 보유종목 기사 호재/악재 분류 ----------
const ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['ref', 'relevant', 'sentiment', 'impact', 'category', 'summary_ko', 'dup_of', 'event_type', 'event_date', 'event_title'],
        properties: {
          ref: { type: 'string' },
          relevant: { type: 'boolean' },
          sentiment: { type: 'string', enum: ['positive', 'negative', 'neutral'] },
          impact: { type: 'string', enum: ['high', 'medium', 'low'] },
          category: { type: 'string', enum: ['실적', '수주·계약', '제품·기술', '규제·정책', '경영·지배구조', '애널리스트', '주가·수급', '업황·거시', '기타'] },
          summary_ko: { type: 'string' },
          dup_of: { type: 'string' },
          event_type: { type: 'string', enum: ['없음', '실적발표', '주주총회', '투자자행사', '제품·출시', '규제·판결', '기타'] },
          event_date: { type: 'string' },
          event_title: { type: 'string' },
        },
      },
    },
  },
};

const ITEM_SYSTEM = `당신은 미국 주식을 보유한 한국인 개인투자자를 돕는 애널리스트입니다.
뉴스 헤드라인을 보고 해당 종목 주가에 미칠 영향을 판단합니다.

판단 기준:
- relevant: 기사가 그 종목의 사업·실적·주가에 실질적으로 관한 것이면 true. 단순 종목 나열, 광고성 "지금 살 주식 3선", 무관한 동명 기사는 false.
- sentiment: 주가에 호재면 positive, 악재면 negative, 판단이 어렵거나 사실 전달이면 neutral. 헤드라인의 어조가 아니라 사업적 의미로 판단하세요. (예: "목표가 하향에도 매수 유지"는 대체로 neutral~negative)
- impact: 실적·대형 계약·규제·경영진 변화처럼 주가를 크게 움직일 만하면 high, 애널리스트 의견·제품 소식은 medium, 일반 시황성 기사는 low.
- summary_ko: 투자자가 한눈에 이해할 한국어 한 문장(40자 내외). 헤드라인을 직역하지 말고 "무엇이 왜 중요한지"를 쓰세요.
- dup_of: 같은 종목의 같은 사건(같은 공시·계약·발표)을 다룬 기사가 여럿이면, 가장 정보가 풍부한 하나를 대표로 정해 dup_of를 빈 문자열로 두고 나머지는 대표 기사의 ref를 넣으세요. 중복이 아니면 빈 문자열.
- event_*: 기사가 앞으로 열릴 구체적인 일정(실적 발표일, 주주총회, 투자자의 날, 제품 출시, 판결·승인 결정일 등)을 날짜와 함께 언급할 때만 채우세요.
  event_date는 YYYY-MM-DD(기사 날짜 기준으로 계산), event_title은 한국어 짧은 제목(20자 내외).
  날짜가 명시되지 않았거나 이미 지난 일이면 event_type="없음", event_date="", event_title="".
모든 입력 기사에 대해 ref를 그대로 돌려주세요.`;

async function analyzeHoldings(db) {
  const pending = Object.entries(db.items)
    .filter(([, v]) => v.key.startsWith('h:') && !v.analyzed)
    .sort((a, b) => b[1].publishedAt.localeCompare(a[1].publishedAt))
    .slice(0, 100);
  if (!pending.length) { console.log('  분류할 새 기사 없음'); return []; }

  const nameOf = Object.fromEntries(config.holdings.map((h) => [h.ticker, `${h.name}(${h.ticker})`]));
  const lines = pending.map(([k, v], n) => `[${n}] 종목=${nameOf[v.key.slice(2)]} | ${v.title} (${v.source}, ${v.publishedAt.slice(0, 10)})`);
  const res = await askClaude({
    task: 'classify',
    label: `종목 기사 ${pending.length}건 분류`,
    system: ITEM_SYSTEM,
    schema: ITEM_SCHEMA,
    prompt: `다음 기사들을 분류하세요. ref에는 대괄호 안 번호를 문자열로 넣으세요.\n\n${lines.join('\n')}`,
  });

  const fresh = [];
  for (const r of res.items) {
    const entry = pending[Number(r.ref)];
    if (!entry) continue;
    Object.assign(entry[1], {
      analyzed: true, relevant: r.relevant, sentiment: r.sentiment,
      impact: r.impact, category: r.category, summary: r.summary_ko,
      dupOf: r.dup_of && pending[Number(r.dup_of)] && r.dup_of !== r.ref ? pending[Number(r.dup_of)][1].id : null,
      event: r.relevant && r.event_type !== '없음' && /^\d{4}-\d{2}-\d{2}$/.test(r.event_date)
        ? { type: r.event_type, date: r.event_date, title: r.event_title } : null,
    });
    fresh.push(entry[1]);
  }
  for (const [, v] of pending) v.analyzed = true; // 응답에서 빠진 항목도 재분류 루프 방지
  console.log(`  분류 완료 ${fresh.length}건`);
  return fresh;
}

// ---------- 3) 산업별 다이제스트 ----------
const DIGEST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['industries'],
  properties: {
    industries: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'tone', 'headline_ko', 'points'],
        properties: {
          id: { type: 'string' },
          tone: { type: 'string', enum: ['positive', 'negative', 'mixed', 'neutral'] },
          headline_ko: { type: 'string' },
          points: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['text_ko', 'ref'],
              properties: { text_ko: { type: 'string' }, ref: { type: 'string' } },
            },
          },
        },
      },
    },
  },
};

async function digestIndustries(db, prev) {
  const refs = [];
  const blocks = config.industries.map((ind) => {
    const items = Object.values(db.items)
      .filter((v) => v.key === `i:${ind.id}`)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .slice(0, 14);
    const lines = items.map((it) => { refs.push(it); return `  [${refs.length - 1}] ${it.title} (${it.source})`; });
    return `## id=${ind.id} / ${ind.name}\n${lines.join('\n') || '  (기사 없음)'}`;
  });

  const res = await askClaude({
    task: 'digest',
    label: `산업 다이제스트 ${config.industries.length}개`,
    system: `당신은 한국인 개인투자자에게 산업 동향을 요약해주는 애널리스트입니다.
각 산업의 최근 헤드라인을 보고:
- tone: 그 산업 주식 전반에 우호적이면 positive, 비우호적이면 negative, 엇갈리면 mixed, 특별한 재료가 없으면 neutral
- headline_ko: 오늘 이 산업의 핵심을 한 문장(50자 내외)으로
- points: 투자자가 알아야 할 핵심 이슈 2~4개. text_ko는 한국어 한 문장, ref는 근거 기사 번호(문자열). 같은 사건을 다룬 기사는 하나로 묶으세요.
기사가 없는 산업은 tone=neutral, points는 빈 배열로 두세요.`,
    schema: DIGEST_SCHEMA,
    prompt: blocks.join('\n\n'),
  });

  const out = {};
  for (const d of res.industries) {
    out[d.id] = {
      tone: d.tone,
      headline: d.headline_ko,
      points: d.points.map((p) => ({ text: p.text_ko, link: refs[Number(p.ref)]?.link ?? null, source: refs[Number(p.ref)]?.source ?? '' })),
      updatedAt: nowIso(),
    };
  }
  return { ...prev, ...out };
}

// ---------- 실행 ----------
export async function runNews({ digest = true } = {}) {
  console.log('▶ 뉴스 수집·분석');
  const db = readJson(DB_FILE, { items: {} });
  const prevOut = readJson(path.join(DATA, 'news.json'), {});
  await collect(db);

  let fresh = [];
  let digests = prevOut.industryDigest ?? {};
  try {
    fresh = await analyzeHoldings(db);
    if (digest) digests = await digestIndustries(db, digests);
  } catch (e) {
    console.error('  Claude 분석 실패:', e.message);
  }
  writeJson(DB_FILE, db);

  // 공개용 news.json
  const all = Object.values(db.items);
  const holdings = {};
  for (const h of config.holdings) {
    const items = all
      .filter((v) => v.key === `h:${h.ticker}` && v.analyzed && v.relevant && !v.dupOf)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .map(({ id, title, source, link, publishedAt, lang, sentiment, impact, category, summary }) => ({
        title, source, link, publishedAt, lang, sentiment, impact, category, summary,
        related: all.filter((v) => v.key === `h:${h.ticker}` && v.dupOf === id).length,
      }));
    const since = Date.now() - 864e5;
    const recent = items.filter((i) => Date.parse(i.publishedAt) >= since);
    holdings[h.ticker] = {
      counts24h: {
        positive: recent.filter((i) => i.sentiment === 'positive').length,
        negative: recent.filter((i) => i.sentiment === 'negative').length,
        neutral: recent.filter((i) => i.sentiment === 'neutral').length,
      },
      items: items.slice(0, 40),
    };
  }
  const industries = {};
  for (const ind of config.industries) {
    industries[ind.id] = all
      .filter((v) => v.key === `i:${ind.id}`)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .slice(0, 8)
      .map(({ title, source, link, publishedAt, lang }) => ({ title, source, link, publishedAt, lang }));
  }
  writeJson(path.join(DATA, 'news.json'), { updatedAt: nowIso(), holdings, industries, industryDigest: digests });

  // 강한 악재 알림
  const nameOf = Object.fromEntries(config.holdings.map((h) => [h.ticker, h.name]));
  for (const it of fresh) {
    if (!it.relevant || it.dupOf || it.sentiment !== 'negative' || !config.alerts.negativeImpact.includes(it.impact)) continue;
    if (!alertOnce(`neg:${it.id}`)) continue;
    const t = it.key.slice(2);
    await notify(`⚠️ *악재 감지 · ${nameOf[t]} (${t})*\n${it.summary}\n<${it.link}|${it.title}> — ${it.source}`);
  }
  return { fresh };
}
