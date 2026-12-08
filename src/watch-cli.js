// GitHub Actions(watch.yml)에서 관심종목 추가/제거/보유표시를 처리
// 입력은 환경변수로만 받음(워크플로 스크립트 주입 방지) → 엄격히 검증 후 watchlist.js 호출
import fs from 'node:fs';
import { addWatch, removeWatch, setOwned } from './watchlist.js';

const act = process.env.WATCH_ACTION ?? '';
let sym = (process.env.WATCH_SYMBOL ?? '').trim().toUpperCase();
const name = (process.env.WATCH_NAME ?? '').replace(/[\u0000-\u001f<>"'`\\]/g, '').trim().slice(0, 30);

const out = (k, v) => process.env.GITHUB_OUTPUT && fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
const fail = (msg) => { console.error(`✖ ${msg}`); process.exit(1); };

if (!['add', 'remove', 'owned', 'unowned'].includes(act)) fail(`알 수 없는 작업: ${act}`);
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
