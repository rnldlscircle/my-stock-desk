// 공용 유틸: 경로, JSON 입출력, Yahoo 클라이언트, Claude 호출, Slack 알림
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import YahooFinance from 'yahoo-finance2';
import Anthropic from '@anthropic-ai/sdk';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const DATA = path.join(ROOT, 'site', 'data'); // 웹에 공개되는 결과물
export const STATE = path.join(ROOT, 'state');        // 내부 상태(뉴스 DB, 알림 기록, 사용량)

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
}

export const config = readJson(path.join(ROOT, 'config.json'));
export const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

export const hashId = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
export const nowIso = () => new Date().toISOString();

/** 한국시간 기준 날짜/시각 문자열 */
export function kst(date = new Date()) {
  const k = new Date(date.getTime() + 9 * 3600e3);
  return { date: k.toISOString().slice(0, 10), hour: k.getUTCHours(), day: k.getUTCDay() };
}

/** 동시 실행 수를 제한한 map */
export async function pMap(list, fn, limit = 5) {
  const out = new Array(list.length);
  let i = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (i < list.length) { const idx = i++; out[idx] = await fn(list[idx], idx); }
  }));
  return out;
}

// ---------- Claude ----------
let _client;
const client = () => (_client ??= new Anthropic());

/**
 * JSON 스키마로 출력 형식을 고정해 Claude를 호출한다.
 * task(classify/digest/briefing)별로 config.json에서 모델을 고른다.
 * Opus 계열은 fallbacks: 안전 분류기가 거절하면 서버가 다른 모델로 자동 재시도 (Haiku는 미지원).
 */
export async function askClaude({ task, system, prompt, schema, label }) {
  const { model, effort } = config.claude.tasks[task];
  const fallback = model.includes('opus') ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {};
  const res = await client().beta.messages.create({
    model,
    max_tokens: 16000,
    ...fallback,
    output_config: { effort, format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content: prompt }],
  });
  recordUsage(`${label} · ${model}`, model, res.usage);
  if (res.stop_reason === 'refusal') throw new Error(`Claude 응답 거절 (${label})`);
  if (res.stop_reason === 'max_tokens') throw new Error(`응답이 잘림 (${label})`);
  const text = res.content.find((b) => b.type === 'text')?.text;
  return JSON.parse(text);
}

function recordUsage(label, model, usage) {
  const file = path.join(STATE, 'usage.json');
  const u = readJson(file, { months: {} });
  const month = kst().date.slice(0, 7);
  const m = (u.months[month] ??= { calls: 0, inputTokens: 0, outputTokens: 0, usd: 0 });
  const inTok = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  const outTok = usage.output_tokens ?? 0;
  const [pIn, pOut] = config.claude.pricePerM[model] ?? [4, 20];
  m.calls += 1;
  m.inputTokens += inTok;
  m.outputTokens += outTok;
  m.usd = +(m.usd + inTok / 1e6 * pIn + outTok / 1e6 * pOut).toFixed(4);
  writeJson(file, u);
  console.log(`  [claude] ${label}: in ${inTok} / out ${outTok} tokens`);
}

// ---------- Slack ----------
/** SLACK_WEBHOOK_URL 이 설정돼 있으면 전송, 없으면 콘솔에만 출력 */
export async function notify(text) {
  const url = process.env.SLACK_WEBHOOK_URL;
  if (!url) { console.log('  [알림 미전송: SLACK_WEBHOOK_URL 없음]\n' + text.replace(/^/gm, '    ')); return; }
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
  if (!r.ok) console.warn('  Slack 전송 실패', r.status);
}

/** 같은 알림을 하루에 한 번만 보내기 위한 기록 */
export function alertOnce(key) {
  const file = path.join(STATE, 'alerts-sent.json');
  const sent = readJson(file, {});
  if (sent[key]) return false;
  sent[key] = nowIso();
  // 14일 지난 기록 정리
  const cutoff = Date.now() - 14 * 864e5;
  for (const [k, v] of Object.entries(sent)) if (Date.parse(v) < cutoff) delete sent[k];
  writeJson(file, sent);
  return true;
}
