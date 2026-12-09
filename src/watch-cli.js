// GitHub Actions(watch.yml)에서 팀원별 관심종목 추가/제거/보유표시/분석을 처리
// 입력 경로: ① Google 폼 → Apps Script → 실행 입력값(WATCH_ACTION/SYMBOL/NAME/MEMBER)
//           ② 저장소 주인 이슈 제목 "watch add TSLA 테슬라 @조경원" (WATCH_TITLE)
// 모든 입력은 환경변수로만 받음(워크플로 스크립트 주입 방지) → 엄격히 검증 후 watchlist.js 호출
import fs from 'node:fs';
import { addWatch, removeWatch, setOwned, readConfig } from './watchlist.js';

const out = (k, v) => process.env.GITHUB_OUTPUT && fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
const fail = (msg) => { console.error(`✖ ${msg}`); process.exit(1); };

let act, sym, name, member;
const title = process.env.WATCH_TITLE;
if (title) {
  const m = title.trim().match(/^watch\s+(add|remove|owned|unowned|analyze)\s+(\S+)(.*)$/i);
  if (!m) fail(`요청 형식이 아니에요: ${title.slice(0, 60)}`);
  const rest = m[3].trim();
  const at = rest.match(/(?:^|\s)@(\S+)$/);
  [act, sym, name, member] = [m[1].toLowerCase(), m[2], (at ? rest.slice(0, at.index) : rest).trim(), at?.[1] ?? '조경원'];
} else {
  [act, sym, name, member] = ['ACTION', 'SYMBOL', 'NAME', 'MEMBER'].map((k) => process.env[`WATCH_${k}`] ?? '');
  member ||= '조경원';
}
sym = sym.trim().toUpperCase();
name = name.replace(/[\u0000-\u001f<>"'`\\@]/g, '').trim().slice(0, 30);
member = member.trim();

if (!['add', 'remove', 'owned', 'unowned', 'analyze'].includes(act)) fail(`알 수 없는 작업: ${act}`);
if (act === 'analyze') { console.log('✔ 뉴스 분석 요청'); out('symbol', 'ALL'); out('mode', 'update'); process.exit(0); }
if (!(readConfig().members ?? []).some((x) => x.name === member)) fail(`팀원 이름이 아니에요: ${member}`);
if (!/^[A-Z0-9][A-Z0-9.\-=^]{0,14}$/.test(sym)) fail(`티커 형식이 올바르지 않아요: ${sym}`);
if (/^\d{6}$/.test(sym)) sym += '.KS';

try {
  let r;
  if (act === 'add') {
    try { r = await addWatch({ symbol: sym, name, member }); }
    catch (e) {
      // 국내 종목코드: 코스피(.KS)에 없으면 코스닥(.KQ)으로 재시도
      if (!sym.endsWith('.KS') || /팀원/.test(e.message)) throw e;
      sym = sym.replace(/\.KS$/, '.KQ');
      r = await addWatch({ symbol: sym, name, member });
    }
  } else if (act === 'remove') r = removeWatch(sym, member);
  else r = setOwned(sym, act === 'owned', member);
  console.log(`✔ ${member} · ${act} ${sym}`, JSON.stringify(r));
  out('symbol', sym);
  out('member', member);
  // 처음 분석하는 종목만 뉴스·Claude 분석까지, 나머지는 시세·지표·목록만 갱신(비용 없음)
  out('mode', r.fresh ? 'update' : 'market');
} catch (e) { fail(e.message); }
