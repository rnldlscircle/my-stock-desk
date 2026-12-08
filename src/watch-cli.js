// GitHub Actions(watch.yml)에서 관심종목 추가/제거/보유표시/분석을 처리
// 입력 경로 2가지: ① 이슈 제목 "watch add TSLA 테슬라" (WATCH_TITLE) ② 수동/토큰 실행 입력값 (WATCH_ACTION 등)
// 모든 입력은 환경변수로만 받음(워크플로 스크립트 주입 방지) → 엄격히 검증 후 watchlist.js 호출
import fs from 'node:fs';
import { addWatch, removeWatch, setOwned } from './watchlist.js';

const out = (k, v) => process.env.GITHUB_OUTPUT && fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
const fail = (msg) => { console.error(`✖ ${msg}`); process.exit(1); };

let act, sym, name;
const title = process.env.WATCH_TITLE;
if (title) {
  const m = title.trim().match(/^watch\s+(add|remove|owned|unowned|analyze)\s+(\S+)(?:\s+(.+))?$/i);
  if (!m) fail(`요청 형식이 아니에요: ${title.slice(0, 60)}`);
  [act, sym, name] = [m[1].toLowerCase(), m[2], m[3] ?? ''];
} else {
  [act, sym, name] = [process.env.WATCH_ACTION ?? '', process.env.WATCH_SYMBOL ?? '', process.env.WATCH_NAME ?? ''];
}
sym = sym.trim().toUpperCase();
name = name.replace(/[\u0000-\u001f<>"'`\\]/g, '').trim().slice(0, 30);

if (!['add', 'remove', 'owned', 'unowned', 'analyze'].includes(act)) fail(`알 수 없는 작업: ${act}`);
if (act === 'analyze') { console.log('✔ 뉴스 분석 요청'); out('symbol', 'ALL'); out('mode', 'update'); process.exit(0); }
if (!/^[A-Z0-9][A-Z0-9.\-=^]{0,14}$/.test(sym)) fail(`티커 형식이 올바르지 않아요: ${sym}`);
if (/^\d{6}$/.test(sym)) sym += '.KS';

try {
  let r;
  if (act === 'add') {
    try { r = await addWatch({ symbol: sym, name }); }
    catch (e) {
      // 국내 종목코드: 코스피(.KS)에 없으면 코스닥(.KQ)으로 재시도
      if (!sym.endsWith('.KS')) throw e;
      sym = sym.replace(/\.KS$/, '.KQ');
      r = await addWatch({ symbol: sym, name });
    }
  } else if (act === 'remove') r = removeWatch(sym);
  else r = setOwned(sym, act === 'owned');
  console.log(`✔ ${act} ${sym}`, JSON.stringify(r));
  out('symbol', sym);
  // 새 종목은 뉴스·Claude 분석까지 바로, 나머지는 시세·지표만 다시 계산(비용 없음)
  out('mode', act === 'add' && !r.already ? 'update' : 'market');
} catch (e) { fail(e.message); }
