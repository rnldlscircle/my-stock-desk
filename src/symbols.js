// 종목 검색용 전체 상장 목록 → site/data/symbols.json
// 공개 사이트(서버 없음)에서도 종목명·티커·한글명으로 검색할 수 있도록 브라우저가 이 파일을 내려받아 검색
//  - 미국: 나스닥 공식 상장 목록(nasdaqlisted / otherlisted: NASDAQ·NYSE·NYSE American·Arca·Cboe)
//  - 국내: KRX 상장법인 목록(KIND, 한글 회사명) → 코스피 .KS / 코스닥 .KQ
//  - 인기 미국 종목 한글 별칭(테슬라, 엔비디아 …)
import path from 'node:path';
import fs from 'node:fs';
import { DATA, nowIso } from './lib.js';

const FILE = path.join(DATA, 'symbols.json');

// 인기 미국 종목 한글 이름 (Yahoo·나스닥 목록에는 한글명이 없어서 직접 매핑)
const KO = {
  AAPL: '애플', MSFT: '마이크로소프트', NVDA: '엔비디아', GOOGL: '알파벳 구글', GOOG: '알파벳 구글(C)', AMZN: '아마존', META: '메타 페이스북',
  TSLA: '테슬라', AVGO: '브로드컴', TSM: 'TSMC 대만반도체', ORCL: '오라클', AMD: 'AMD 에이엠디', INTC: '인텔', QCOM: '퀄컴', MU: '마이크론',
  ARM: 'ARM 암홀딩스', ASML: 'ASML', SMCI: '슈퍼마이크로', MRVL: '마벨', TXN: '텍사스인스트루먼트', AMAT: '어플라이드머티어리얼즈', LRCX: '램리서치',
  KLAC: 'KLA', ADBE: '어도비', CRM: '세일즈포스', NOW: '서비스나우', PLTR: '팔란티어', SNOW: '스노우플레이크', CRWD: '크라우드스트라이크',
  PANW: '팔로알토', NET: '클라우드플레어', DDOG: '데이터독', SHOP: '쇼피파이', UBER: '우버', ABNB: '에어비앤비', NFLX: '넷플릭스', DIS: '디즈니',
  SPOT: '스포티파이', RBLX: '로블록스', U: '유니티', COIN: '코인베이스', HOOD: '로빈후드', MSTR: '마이크로스트래티지', SOFI: '소파이', PYPL: '페이팔',
  SQ: '블록', XYZ: '블록', V: '비자', MA: '마스터카드', AXP: '아메리칸익스프레스', JPM: 'JP모건', BAC: '뱅크오브아메리카', GS: '골드만삭스',
  MS: '모건스탠리', WFC: '웰스파고', C: '씨티그룹', BRK_B: '버크셔해서웨이', WMT: '월마트', COST: '코스트코', TGT: '타겟', HD: '홈디포',
  DLTR: '달러트리', DG: '달러제너럴', MCD: '맥도날드', SBUX: '스타벅스', KO: '코카콜라', PEP: '펩시코', NKE: '나이키', LULU: '룰루레몬',
  PG: 'P&G 프록터앤갬블', JNJ: '존슨앤드존슨', PFE: '화이자', MRK: '머크', LLY: '일라이릴리', NVO: '노보노디스크', ABBV: '애브비', UNH: '유나이티드헬스',
  MRNA: '모더나', ISRG: '인튜이티브서지컬', XOM: '엑슨모빌', CVX: '셰브론', OXY: '옥시덴탈', BA: '보잉', LMT: '록히드마틴', RTX: 'RTX 레이시온',
  NOC: '노스럽그러먼', GD: '제너럴다이내믹스', GE: 'GE 에어로스페이스', CAT: '캐터필러', DE: '디어', F: '포드', GM: '제너럴모터스', RIVN: '리비안',
  LCID: '루시드', NIO: '니오', BABA: '알리바바', PDD: 'PDD 테무', JD: '징둥', BIDU: '바이두', CPNG: '쿠팡', IONQ: '아이온큐', RGTI: '리게티',
  QBTS: '디웨이브', RKLB: '로켓랩', ASTS: 'AST 스페이스모바일', OKLO: '오클로', SMR: '뉴스케일파워', CCJ: '카메코', CEG: '컨스텔레이션에너지',
  VST: '비스트라', NEE: '넥스트에라', MP: 'MP머티리얼즈', AMPX: '앰프리어스', ALB: '앨버말', FCX: '프리포트맥모란', NEM: '뉴몬트', VRT: '버티브',
  ANET: '아리스타', DELL: '델', HPE: 'HPE 휴렛팩커드엔터프라이즈', IBM: 'IBM', CSCO: '시스코', T: 'AT&T', VZ: '버라이즌', TMUS: 'T모바일',
  SPY: 'S&P500 ETF', VOO: 'S&P500 ETF 뱅가드', QQQ: '나스닥100 ETF', QQQM: '나스닥100 ETF', TQQQ: '나스닥 3배 레버리지', SQQQ: '나스닥 3배 인버스',
  SOXL: '반도체 3배 레버리지', SOXX: '반도체 ETF', SMH: '반도체 ETF', SCHD: '배당 ETF 슈드', JEPI: '커버드콜 ETF', TLT: '미국 장기채 ETF',
  DIA: '다우존스 ETF', IWM: '러셀2000 ETF', ARKK: '아크 혁신 ETF', GLD: '금 ETF', SLV: '은 ETF', URA: '우라늄 원전 ETF', LIT: '리튬 배터리 ETF',
  REMX: '희토류 ETF', ITA: '방산 ETF', XLK: '기술 섹터 ETF', XLE: '에너지 섹터 ETF', XLF: '금융 섹터 ETF', XLV: '헬스케어 섹터 ETF',
};

// 국내 종목 흔히 부르는 이름 (KRX 공식명과 다른 경우)
const KR_ALIAS = {
  '005380': '현대차', '000660': '하이닉스 SK하이닉스', '035420': '네이버', '005490': '포스코', '207940': '삼바 삼성바이오',
  '373220': 'LG엔솔 엘지에너지솔루션', '005930': '삼전', '012330': '모비스', '035720': '카톡', '034020': '두산에너지',
  '009150': '삼성전기', '086790': '하나금융', '105560': 'KB금융 국민은행', '055550': '신한금융 신한은행', '066570': 'LG전자 엘지전자',
  '003550': 'LG 엘지', '051910': '엘지화학', '096770': 'SK이노', '017670': 'SKT 에스케이텔레콤', '030200': 'KT', '032830': '삼성생명',
  '010130': '고려아연', '012450': '한화에어로', '042660': '한화오션 대우조선', '329180': '현대중공업 HD현대중공업', '247540': '에코프로비엠',
};

const EXCH = { N: 'N', A: 'A', P: 'P', Z: 'Z', V: 'V' }; // NYSE · NYSE American · Arca · Cboe BZX · IEX
const SKIP_NAME = /\b(warrants?|rights?|units?)\b|\bwt\b/i;
const cleanUs = (n) => n
  .replace(/\s+-\s+.*$/, '')
  .replace(/\s+(Common Stock|Ordinary Shares|Class [A-Z] (Common|Ordinary) (Stock|Shares)|Common Shares|American Depositary Shares.*|Depositary Shares.*|Shares of Beneficial Interest)\s*$/i, '')
  .trim();

async function text(url, enc = 'utf-8') {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (stock-desk symbol list)' } });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return new TextDecoder(enc).decode(await r.arrayBuffer());
}

async function usSymbols() {
  const rows = [];
  const nas = (await text('https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt')).split('\n').slice(1);
  for (const line of nas) {
    const [sym, name, , test, , , etf] = line.split('|');
    if (!sym || test !== 'N' || line.startsWith('File Creation') || SKIP_NAME.test(name)) continue;
    rows.push([sym, cleanUs(name), 'Q', etf === 'Y' ? 1 : 0]);
  }
  const oth = (await text('https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt')).split('\n').slice(1);
  for (const line of oth) {
    const [sym, name, ex, , etf, , test] = line.split('|');
    if (!sym || test !== 'N' || line.startsWith('File Creation') || SKIP_NAME.test(name) || /[$]/.test(sym)) continue;
    rows.push([sym.replace(/\./g, '-'), cleanUs(name), EXCH[ex] ?? ex, etf === 'Y' ? 1 : 0]); // BRK.B → BRK-B (Yahoo 표기)
  }
  return rows;
}

async function krSymbols() {
  const rows = [];
  for (const [mkt, sfx] of [['stockMkt', 'KS'], ['kosdaqMkt', 'KQ']]) {
    const html = await text(`https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13&marketType=${mkt}`, 'euc-kr');
    for (const tr of html.split(/<tr[^>]*>/i).slice(1)) {
      const td = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
      const [name, , code] = td;
      if (name && /^[0-9A-Z]{6}$/.test(code ?? '')) rows.push([`${code}.${sfx}`, name, sfx, 0]);
    }
  }
  return rows;
}

/** 목록 갱신. 실패해도 대시보드 업데이트는 계속되도록 예외를 삼키고 기존 파일 유지 */
export async function runSymbols({ force = false } = {}) {
  try {
    const age = fs.existsSync(FILE) ? Date.now() - fs.statSync(FILE).mtimeMs : Infinity;
    if (!force && age < 6 * 864e5) return; // 일주일에 한 번이면 충분
    console.log('▶ 종목 검색 목록 갱신');
    const [us, kr] = await Promise.all([usSymbols(), krSymbols()]);
    const seen = new Set();
    const rows = [...us, ...kr].filter(([s]) => !seen.has(s) && seen.add(s)).map((r) => {
      const ko = KO[r[0].replace('-', '_')] ?? KR_ALIAS[r[0].slice(0, 6)];
      return ko ? [...r, ko] : r;
    });
    if (rows.length < 5000) throw new Error(`목록이 너무 적어요(${rows.length}건) · 원본 형식 변경 의심`);
    // 1만 5천 행이라 들여쓰기 없이 한 행씩 저장 → 용량 절약 (git 변경 비교도 행 단위로 보기 쉬움)
    const body = rows.map((r) => JSON.stringify(r)).join(',\n');
    fs.writeFileSync(FILE, `{"updatedAt":${JSON.stringify(nowIso())},"cols":["symbol","name","exchange","etf","ko"],"rows":[\n${body}\n]}\n`);
    console.log(`  미국 ${us.length} · 국내 ${kr.length} · 한글 별칭 ${rows.filter((r) => r[4]).length}`);
  } catch (e) {
    console.warn('  ⚠ 종목 목록 갱신 실패(기존 목록 유지):', e.message);
  }
}

if (process.argv[1]?.endsWith('symbols.js')) await runSymbols({ force: true });
