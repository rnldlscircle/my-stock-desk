// 내 주식 데스크 – 정적 JSON(data/*.json)을 읽어 탭형 대시보드를 그린다
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
// 외부 링크는 http(s)만 허용 (javascript: 등 차단)
const safeUrl = (u = '') => (/^https?:\/\//i.test(String(u).trim()) ? esc(String(u).trim()) : '#');
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cls = (x) => (x == null ? 'flat' : x > 0.05 ? 'up' : x < -0.05 ? 'down' : 'flat');
const sgn = (x, d = 2) => (x == null ? '–' : `${x > 0 ? '+' : ''}${x.toFixed(d)}%`);
const arrow = (x) => (x == null ? '' : x > 0.05 ? '▲' : x < -0.05 ? '▼' : '−');
const SENT = { positive: '▲ 호재', negative: '▼ 악재', neutral: '● 중립', mixed: '◆ 혼조' };
const IMPACT = { high: '영향 큼', medium: '영향 중', low: '영향 작음' };
const TYPE_ORDER = ['us-close', 'kr-close', 'weekly'];
const GROUPS = {
  overview: [['home', '🏠 개요'], ['calendar', '📅 일정 달력']],
  chart: [['tech', '📈 종목 차트'], ['scan', '🧭 추세 스캐너 · 지표 설명']],
  news: [['holdings', '💼 종목 이슈'], ['feed', '📰 뉴스 피드']],
  market: [['sectors', '🔥 섹터 히트맵'], ['industries', '🏭 관심 산업']],
  briefing: [['briefing', '📝 브리핑']],
  search: [['search', '🔎 종목 검색']],
  investors: [['inv', '📌 프로젝트 개요'], ['inv-druck', '🌍 드러켄밀러'], ['inv-minervini', '📈 미너비니'], ['inv-livermore', '🎩 리버모어']],
};
const VIEWS = Object.values(GROUPS).flat().map(([v]) => v);
const groupOf = (v) => Object.keys(GROUPS).find((g) => GROUPS[g].some(([x]) => x === v));
const EV_ICON = { earnings: '📊', dividend: '💵', meeting: '🏛️', event: '🎤', macro: '🌐', other: '📌' };
const TREND = { 'strong-up': '⏫ 강한 상승추세', up: '↗ 상승추세', side: '↔ 횡보·전환', down: '↘ 하락추세', 'strong-down': '⏬ 강한 하락추세' };
const trendChip = (t) => (t ? `<span class="trend ${t.trend}" title="추세 점수 ${t.score > 0 ? '+' : ''}${t.score} / 6">${TREND[t.trend]}</span>` : '');

const S = {
  market: null, news: null, briefs: [], meta: null, cal: null,
  api: false, sel: null, kw: null, lookups: {}, busy: false,
  member: new URLSearchParams(location.search).get('u') || localStorage.getItem('member') || null,
  lastSub: {}, calMonth: null, calDay: null, calTick: 'all', calType: 'all',
  filter: 'all', heat: 'changePct', briefType: null,
  techRange: 130, scan: { group: 'all', key: 'score', asc: false },
  feed: { scope: 'all', sent: 'all', days: 1, kw: '' },
};

// ---------- 포맷 ----------
function fmtPrice(item) {
  const p = item?.price;
  if (p == null) return '–';
  const digits = p >= 1000 ? 0 : p >= 1 ? 2 : 4;
  const s = p.toLocaleString('ko-KR', { maximumFractionDigits: digits, minimumFractionDigits: Math.min(digits, 2) });
  if (item.unit === '%') return s + '%';
  if (item.unit === '원') return s + '원';
  const isIdx = item.symbol?.startsWith('^');
  if (item.unit === '$' || (item.currency === 'USD' && !isIdx)) return '$' + s;
  if (item.currency === 'KRW' && !isIdx) return s + '원';
  return s;
}
const kstTime = (iso) => new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtVol = (v) => (v >= 1e8 ? `${(v / 1e8).toFixed(1)}억주` : v >= 1e4 ? `${Math.round(v / 1e4).toLocaleString()}만주` : `${v}주`);
function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return '방금 전';
  if (m < 60) return `${m}분 전`;
  if (m < 1440) return `${Math.round(m / 60)}시간 전`;
  return `${Math.round(m / 1440)}일 전`;
}

// ---------- 툴팁 · 토스트 ----------
const tip = $('#tip');
function showTip(e, html) {
  tip.innerHTML = html; tip.style.display = 'block';
  const r = tip.getBoundingClientRect();
  let x = e.clientX + 14, y = e.clientY + 14;
  if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
}
const hideTip = () => (tip.style.display = 'none');
let toastT;
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 3200);
}

// ---------- 스파크라인 (단일 시리즈, 호버 크로스헤어) ----------
function sparkline(item, h = 40) {
  const pts = item?.spark ?? [];
  if (pts.length < 2) return '<svg class="spark"></svg>';
  const w = 200, pad = 3;
  const vals = pts.map((p) => p.c);
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const X = (i) => (i / (pts.length - 1)) * w;
  const Y = (v) => pad + (1 - (v - min) / span) * (h - pad * 2);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.c).toFixed(1)}`).join('');
  const trend = vals.at(-1) - vals[0];
  const color = trend > 0 ? 'var(--up)' : trend < 0 ? 'var(--down)' : 'var(--flat)';
  const gid = 'g' + Math.random().toString(36).slice(2, 8);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" data-sym="${esc(item.symbol)}">
    <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".22"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <path d="${d}L${w},${h}L0,${h}Z" fill="url(#${gid})"/>
    <line x1="0" x2="${w}" y1="${Y(vals[0])}" y2="${Y(vals[0])}" stroke="var(--border)" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/>
    <path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    <line class="xh" x1="0" x2="0" y1="0" y2="${h}" stroke="var(--text-sub)" stroke-width="1" vector-effect="non-scaling-stroke" visibility="hidden"/>
    <rect width="${w}" height="${h}" fill="transparent"/>
  </svg>`;
}
function bindSparks(root, lookup) {
  root.querySelectorAll('svg.spark[data-sym]').forEach((svg) => {
    const item = lookup(svg.dataset.sym);
    if (!item?.spark?.length) return;
    const xh = svg.querySelector('.xh');
    svg.addEventListener('mousemove', (e) => {
      const r = svg.getBoundingClientRect();
      const n = item.spark.length - 1;
      const i = Math.max(0, Math.min(n, Math.round(((e.clientX - r.left) / r.width) * n)));
      const p = item.spark[i];
      const x = (i / n) * 200;
      xh.setAttribute('x1', x); xh.setAttribute('x2', x); xh.setAttribute('visibility', 'visible');
      const ch = ((p.c - item.spark[0].c) / item.spark[0].c) * 100;
      showTip(e, `<b>${esc(item.label)}</b>${p.d}<br><span class="num">${fmtPrice({ ...item, price: p.c })}</span> <span class="${cls(ch)}">(${sgn(ch)} 기간 시작 대비)</span>`);
    });
    svg.addEventListener('mouseleave', () => { xh.setAttribute('visibility', 'hidden'); hideTip(); });
  });
}

// ---------- 공통 데이터 헬퍼 ----------
// ---------- 팀원 ----------
// 팀원마다 고정 색(칩) · 종목 정보는 공통(meta.holdings), 내 종목·보유 여부는 팀원별(meta.members)
const MEMBER_HUE = { 최종익: 212, 조경원: 28, 윤혜주: 150, 강예지: 330, 김경림: 268, 신채연: 95, 장윤서: 190, 홍지선: 0 };
const hueOf = (n) => MEMBER_HUE[n] ?? ([...String(n)].reduce((a, c) => a + c.charCodeAt(0), 0) * 47) % 360;
const mchip = (n) => `<span class="mchip" style="--h:${hueOf(n)}">${esc(n)}</span>`;
// 팀원 목록 원본 = Cloudflare D1 (누르면 즉시 저장) → S.live 가 있으면 그걸, 없으면 마지막 업데이트 기준(meta)
const membersList = () => S.live?.members ?? S.meta?.members ?? [];
const memberStocks = (n) => membersList().find((m) => m.name === n)?.stocks ?? [];
const holdingsList = () => {
  const reg = S.meta?.holdings ?? (S.market?.holdings ?? []).map((q) => ({ ticker: q.symbol, name: q.label }));
  if (!S.meta?.members) return reg; // 팀원 구조 이전 데이터 호환
  return memberStocks(S.member).map((x) => ({ ...(reg.find((r) => r.ticker === x.ticker) ?? { ticker: x.ticker, name: S.live?.names?.[x.ticker] ?? x.ticker, fresh: true }), owned: x.owned }));
};
// 일정: 내 종목 일정 + 공통(매크로 등 종목 없는 일정)
const myEvents = () => (S.cal?.events ?? []).filter((e) => !e.ticker || holdingsList().some((h) => h.ticker === e.ticker));

function renderMemberBar() {
  const bar = $('#member-bar'); if (!bar) return;
  const cur = S.member, mine = holdingsList(), own = mine.filter((h) => h.owned).length;
  const picker = (where) => `<div class="mpick ${where}">
      <button class="mpick-btn" data-mp="toggle" aria-haspopup="listbox" aria-expanded="false" title="팀원 전환">${cur ? mchip(cur) : '<span class="mchip none">팀원 선택</span>'}<span class="caret">▾</span></button>
      <div class="mpick-menu" role="listbox" aria-label="팀원 선택">
        ${membersList().map((m) => `<button class="mpick-opt ${m.name === cur ? 'on' : ''}" data-mp="${esc(m.name)}" role="option" aria-selected="${m.name === cur}">${mchip(m.name)}<small>${m.stocks.length ? `종목 ${m.stocks.length}` : '비어 있음'}</small>${m.name === cur ? '<b class="ck">✓</b>' : ''}</button>`).join('')}
      </div></div>`;
  bar.innerHTML = `<span class="mb-label">👤 누구의 대시보드?</span>${picker('big')}
    <span class="mb-sum">${cur ? (mine.length ? `종목 ${mine.length}개 · 보유 ${own} · 관심 ${mine.length - own}` : '아직 종목이 없어요 · 🔎 종목 검색에서 관심종목을 추가해 보세요') : '본인 이름을 고르면 내 종목만 모든 탭에 보여요 (이 기기에 기억돼요)'}</span>`;
  $('#member-chip').innerHTML = membersList().length ? picker('small') : '';
}
function setMember(name) {
  setTimeout(ensureLookups, 0);
  S.member = name; localStorage.setItem('member', name);
  const u = new URL(location.href); u.searchParams.set('u', name); history.replaceState(null, '', u);
  S.sel = null; S.calTick = 'all'; S.feed.scope = 'all';
  renderAll();
  toast(`👤 ${name}님의 대시보드로 전환했어요`);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-mp]');
  $$('.mpick.open').forEach((p) => { if (!b || !p.contains(b)) p.classList.remove('open'); });
  if (!b) return;
  const p = b.closest('.mpick');
  if (b.dataset.mp === 'toggle') { p.classList.toggle('open'); b.setAttribute('aria-expanded', p.classList.contains('open')); return; }
  p.classList.remove('open');
  if (b.dataset.mp !== S.member) setMember(b.dataset.mp);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $$('.mpick.open').forEach((p) => p.classList.remove('open')); });
function needMember() {
  if (S.member && membersList().some((m) => m.name === S.member)) return true;
  toast('👤 먼저 개요 맨 위에서 본인 이름을 선택해 주세요');
  location.hash = 'home';
  setTimeout(() => $('#member-bar .mpick')?.classList.add('open'), 120);
  return false;
}
// 정기 수집 데이터에 아직 없는 종목(방금 추가)은 실시간 조회 결과로 대신 채움 (형식이 같음)
const quoteOf = (t) => (S.market?.holdings ?? []).find((x) => x.symbol === t) ?? (S.lookups[t]?.price != null ? S.lookups[t] : {});
const newsOf = (t) => S.news?.holdings?.[t] ?? { counts24h: { positive: 0, negative: 0, neutral: 0 }, items: [] };
const sentBar = (c) => {
  const tot = c.positive + c.negative + c.neutral;
  return `<div class="sbar" aria-hidden="true">${tot ? `<span class="p" style="flex:${c.positive}"></span><span class="z" style="flex:${c.neutral}"></span><span class="n" style="flex:${c.negative}"></span>` : '<span class="z" style="flex:1"></span>'}</div>`;
};
function allHoldingItems() {
  return holdingsList().flatMap((h) => newsOf(h.ticker).items.map((i) => ({ ...i, ticker: h.ticker, tname: h.name })));
}

// ---------- 라우팅 (탭) ----------
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  const g = groupOf(v);
  S.lastSub[g] = v;
  $$('.view').forEach((el) => el.classList.toggle('active', el.id === `view-${v}`));
  $$('#tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.group === g));
  const subs = GROUPS[g];
  $('#subtabs').innerHTML = subs.length > 1 ? subs.map(([id, l]) => `<button class="subtab ${id === v ? 'active' : ''}" data-view="${id}">${l}</button>`).join('') : '';
  window.scrollTo({ top: 0 });
}
$('#tabs').addEventListener('click', (e) => { const g = e.target.closest('.tab')?.dataset.group; if (g) location.hash = S.lastSub[g] ?? GROUPS[g][0][0]; });
$('#subtabs').addEventListener('click', (e) => { const v = e.target.closest('.subtab')?.dataset.view; if (v) location.hash = v; });
addEventListener('hashchange', route);
function goTo(view, cardId) {
  location.hash = view;
  setTimeout(() => {
    const el = document.getElementById(cardId); if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600);
  }, 60);
}

// ---------- 헤더 · 지수 띠 ----------
function renderHeader() {
  const m = S.market, n = S.news;
  const latest = [m?.updatedAt, n?.updatedAt].filter(Boolean).sort().at(-1);
  $('#updated').textContent = latest ? `마지막 업데이트 ${kstTime(latest)} · ${ago(latest)}` : '데이터 없음';
  const st = (s) => (s === 'REGULAR' ? ['open', '정규장'] : /^PRE/.test(s ?? '') ? ['ext', '프리마켓'] : /^POST/.test(s ?? '') ? ['ext', '애프터마켓'] : ['', '장 마감']);
  const [uc, ut] = st(m?.marketState?.us), [kc, kt] = st(m?.marketState?.kr);
  $('#market-state').innerHTML = `<span class="chip ${uc}"><span class="dot"></span>🇺🇸 ${ut}</span><span class="chip ${kc}"><span class="dot"></span>🇰🇷 ${kt}</span>`;

  const list = m?.overview ?? [];
  const root = $('#ticker');
  root.innerHTML = list.map((x, i) => `<div class="tk" data-i="${i}">
      <span class="tk-name">${esc(x.label)}</span>
      <div class="tk-row"><span class="tk-val num">${fmtPrice(x)}</span><span class="tk-chg num ${cls(x.changePct)}">${arrow(x.changePct)} ${sgn(x.changePct)}</span></div>
    </div>`).join('');
  root.querySelectorAll('.tk').forEach((el) => {
    const x = list[+el.dataset.i];
    el.addEventListener('mousemove', (e) => showTip(e, `<b>${esc(x.label)}</b>일간 <span class="${cls(x.changePct)}">${sgn(x.changePct)}</span> · 주간 <span class="${cls(x.weekPct)}">${sgn(x.weekPct)}</span> · 월간 <span class="${cls(x.monthPct)}">${sgn(x.monthPct)}</span>`));
    el.addEventListener('mouseleave', hideTip);
  });
}

// ---------- 홈 ----------
function renderHome() {
  // 브리핑 히어로
  const b = S.briefs[0];
  const hname = Object.fromEntries(holdingsList().map((h) => [h.ticker, h.name]));
  $('#home-brief').innerHTML = b ? `
    <div class="hero-meta"><span class="tag">${esc(b.typeName)}</span><span>${b.date} · ${ago(b.createdAt)} 생성</span></div>
    <div class="hero-title">${esc(b.title)}</div>
    <p class="hero-sum">${esc(b.summary)}</p>
    <div class="sig-row">${b.holdings.filter((h) => isTracked(h.ticker)).map((h) => `<span class="sig" data-t="${esc(h.ticker)}"><span class="badge ${h.signal}">${SENT[h.signal]}</span><b>${esc(h.ticker)}</b></span>`).join('')}</div>
    ${b.watch?.length ? `<div class="watch-box"><b>👀 오늘의 체크포인트</b><ul>${b.watch.slice(0, 3).map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
    <button class="btn-link" onclick="location.hash='briefing'">브리핑 전체 보기 →</button>`
    : '<p class="empty">아직 생성된 브리핑이 없습니다. 미장 마감(07:00), 국장 마감(16:00), 토요일 위클리 리포트가 자동으로 만들어집니다.</p>';
  $$('#home-brief .sig').forEach((el) => {
    const h = b.holdings.find((x) => x.ticker === el.dataset.t);
    el.addEventListener('mousemove', (e) => showTip(e, `<b>${esc(h.ticker)} ${esc(hname[h.ticker] ?? '')}</b><div style="max-width:300px">${esc(h.comment)}</div>`));
    el.addEventListener('mouseleave', hideTip);
  });

  // 주요 이슈: 영향 큼 → 중, 최신순
  const since = Date.now() - 48 * 3600e3;
  const rank = { high: 0, medium: 1, low: 2 };
  const issues = allHoldingItems()
    .filter((i) => Date.parse(i.publishedAt) >= since && i.sentiment !== 'neutral' && i.impact !== 'low')
    .sort((a, b) => rank[a.impact] - rank[b.impact] || Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .slice(0, 8);
  $('#home-issues').innerHTML = issues.length ? issues.map((i) => `
    <a class="issue ${i.sentiment}" href="${safeUrl(i.link)}" target="_blank" rel="noopener" title="${esc(i.title)}">
      <span class="bar"></span>
      <div>
        <div class="issue-meta"><span class="tag tk">${esc(i.ticker)}</span><span class="badge ${i.sentiment}">${SENT[i.sentiment]}</span>${i.impact === 'high' ? '<span class="tag hi">⚡ 영향 큼</span>' : ''}<span>${esc(i.category)}</span>·<span>${esc(i.source)}</span>·<span>${ago(i.publishedAt)}</span></div>
        <div class="issue-title">${esc(i.summary)}</div>
      </div>
    </a>`).join('') : '<p class="empty">최근 48시간 동안 눈에 띄는 호재·악재가 없습니다.</p>';

  // 내 종목 요약
  const hroot = $('#home-holdings');
  hroot.innerHTML = holdingsList().length ? '' : `<p class="empty">${S.member ? '아직 종목이 없어요. <a href="#search">🔎 종목 검색</a>에서 관심종목을 추가해 보세요.' : '맨 위에서 본인 이름을 선택하면 내 종목이 보여요.'}</p>`;
  hroot.innerHTML += holdingsList().map((h) => {
    const q = quoteOf(h.ticker), c = newsOf(h.ticker).counts24h;
    return `<a class="mh" href="#holdings" data-t="${esc(h.ticker)}">
      <div class="mh-name"><b>${esc(h.ticker)}</b> ${trendChip(q.tech)}<small>${esc(h.name)}</small></div>
      ${sparkline({ ...q, label: h.name }, 30)}
      <div class="mh-px num"><div class="p">${fmtPrice(q)}</div><div class="c ${cls(q.changePct)}">${arrow(q.changePct)} ${sgn(q.changePct)}</div></div>
      <div class="mh-sent"><span class="up">호재 ${c.positive}</span>${sentBar(c)}<span class="down">악재 ${c.negative}</span></div>
    </a>`;
  }).join('');
  hroot.querySelectorAll('.mh').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); goTo('tech', `t-${el.dataset.t}`); }));
  bindSparks(hroot, (s) => { const q = quoteOf(s); return q.symbol && { ...q, label: holdingsList().find((h) => h.ticker === s)?.name ?? s }; });

  // 섹터 상승/하락 상위
  const all = [...(S.market?.usSectors ?? []).map((x) => ({ ...x, flag: '🇺🇸' })), ...(S.market?.krSectors ?? []).map((x) => ({ ...x, flag: '🇰🇷' }))].filter((x) => x.changePct != null);
  const sorted = [...all].sort((a, b) => b.changePct - a.changePct);
  const row = (x) => `<div class="mv"><span>${x.flag} ${esc(x.label)}<small>${esc(x.symbol.replace('.KS', ''))}</small></span><b class="num ${cls(x.changePct)}">${sgn(x.changePct)}</b></div>`;
  $('#home-movers').innerHTML = all.length ? `<div class="movers">
      <div><h4>▲ 강세 TOP 4</h4>${sorted.slice(0, 4).map(row).join('')}</div>
      <div><h4>▼ 약세 TOP 4</h4>${sorted.slice(-4).reverse().map(row).join('')}</div>
    </div>` : '<p class="empty">시세 대기 중</p>';

  // 산업 온도
  const iroot = $('#home-industries');
  iroot.innerHTML = (S.meta?.industries ?? []).map((ind) => {
    const d = S.news?.industryDigest?.[ind.id];
    return `<a class="im" href="#industries" data-id="${ind.id}">
      <div class="im-top"><span>${ind.recommended ? '⭐ ' : ''}${esc(ind.name)}</span>${d ? `<span class="badge ${d.tone}">${SENT[d.tone]}</span>` : ''}</div>
      <div class="im-head">${esc(d?.headline ?? '요약 대기 중')}</div>
    </a>`;
  }).join('');
  iroot.querySelectorAll('.im').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); goTo('industries', `i-${el.dataset.id}`); }));
}

// ---------- 종목 검색 · 관심종목 ----------
const apiGet = (p) => fetch(p).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? r.status); return j; });
const apiSend = (method, p, body) => fetch(p, { method, headers: { 'content-type': 'application/json', 'x-desk': '1' }, body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? r.status); return j; });
const isTracked = (s) => holdingsList().some((h) => h.ticker === s);

// ---------- 폰(공개 사이트)에서 관심종목 관리: GitHub Actions(watch.yml) 원격 실행 ----------
// 토큰은 이 기기 브라우저(localStorage)에만 저장. 권한은 이 저장소의 Actions 실행뿐.
const GH_REPO = location.hostname.endsWith('.github.io')
  ? `${location.hostname.split('.')[0]}/${location.pathname.split('/')[1]}` : 'rnldlscircle/my-stock-desk';
S.gh = localStorage.getItem('gh-token') || null;
S.pending = JSON.parse(localStorage.getItem('gh-pending') || 'null');
const canWatch = () => true; // 로컬 서버 → 토큰 → GitHub 이슈 요청서 순으로 자동 선택
const ghFetch = (p, opt = {}) => fetch(`https://api.github.com/repos/${GH_REPO}${p}`, {
  ...opt, headers: { accept: 'application/vnd.github+json', ...(S.gh ? { authorization: `Bearer ${S.gh}` } : {}), 'x-github-api-version': '2022-11-28', ...(opt.body ? { 'content-type': 'application/json' } : {}) },
});
const ACT_KO = { add: '추가', remove: '제거', owned: '보유 표시', unowned: '보유 해제', analyze: '뉴스 분석' };

async function ghDispatch(act, sym, name) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const [wf, inputs] = act === 'analyze'
    ? ['update.yml', { mode: 'update' }]
    : ['watch.yml', { action: act, symbol: sym, name: name ?? '', member: S.member ?? '조경원', request_id: id }];
  const r = await ghFetch(`/actions/workflows/${wf}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main', inputs }) });
  if (r.status === 401) throw new Error('토큰이 만료됐거나 올바르지 않아요. 아래 "폰에서 관리" 설정에서 다시 등록해 주세요.');
  if (r.status === 403 || r.status === 404) throw new Error('토큰 권한이 부족해요 (이 저장소의 Actions: Read and write 필요).');
  if (!r.ok) throw new Error(`GitHub 응답 ${r.status}`);
  S.pending = { id, act, sym, member: S.member, wf, at: Date.now() };
  localStorage.setItem('gh-pending', JSON.stringify(S.pending));
  pollPending();
}

// 토큰 없이: 제목이 채워진 GitHub 이슈 작성 화면을 열고, 사용자가 Submit → watch.yml이 처리 후 자동으로 닫음
function issueRequest(act, sym, name) {
  const title = ['watch', act, act === 'analyze' ? 'ALL' : sym, name, act === 'analyze' ? '' : `@${S.member}`].filter(Boolean).join(' ');
  const body = '내 주식 데스크에서 자동으로 만든 요청서예요.\n**Submit new issue** 를 누르면 1~2분 뒤 사이트에 반영되고, 이 이슈는 자동으로 닫혀요.\n\n(제목은 고치지 마세요)';
  window.open(`https://github.com/${GH_REPO}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`, '_blank', 'noopener');
  S.pending = { act, sym: act === 'analyze' ? '' : sym, member: S.member, wf: 'watch.yml', mode: 'issue', title: title.toLowerCase(), at: Date.now() };
  localStorage.setItem('gh-pending', JSON.stringify(S.pending));
  toast('📝 GitHub 요청서가 열렸어요 → 초록색 Submit 버튼을 누르고 이 앱으로 돌아오세요');
  pollT = setTimeout(pollPending, 20e3);
  renderSearch(); renderTech();
}

// Google 폼(팀원 누구나): 팀원·작업·티커·이름·요청번호가 채워진 폼을 열고, 제출 → Apps Script가 watch.yml 실행
function formRequest(act, sym, name) {
  const f = S.meta.form;
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const u = new URL(f.url);
  u.searchParams.set('usp', 'pp_url');
  const val = { member: S.member, action: f.labels?.[act] ?? act, ticker: sym, name: name ?? '', request: id };
  for (const [k, entry] of Object.entries(f.entries ?? {})) if (val[k]) u.searchParams.set(entry, val[k]);
  window.open(u.toString(), '_blank', 'noopener');
  S.pending = { id, act, sym, member: S.member, wf: 'watch.yml', mode: 'form', at: Date.now() };
  localStorage.setItem('gh-pending', JSON.stringify(S.pending));
  toast('📝 Google 폼이 열렸어요 → 내용 확인 후 [제출]을 누르고 이 앱으로 돌아오세요');
  pollT = setTimeout(pollPending, 20e3);
  renderSearch(); renderTech();
}

let pollT = null;
function finishPending(msg) {
  S.pending = null; localStorage.removeItem('gh-pending'); clearTimeout(pollT);
  if (msg) toast(msg);
  renderSearch(); renderTech();
}
async function pollPending() {
  clearTimeout(pollT);
  const p = S.pending; if (!p) return;
  renderSearch(); renderTech();
  if (Date.now() - p.at > 15 * 60e3) return finishPending('⚠ 15분이 지나도 끝나지 않았어요. GitHub Actions 화면에서 확인해 주세요.');
  try {
    const since = new Date(p.at - 60e3).toISOString();
    const ev = p.mode === 'issue' ? 'issues' : 'workflow_dispatch';
    const r = await ghFetch(`/actions/workflows/${p.wf}/runs?event=${ev}&per_page=10&created=%3E%3D${since}`);
    const runs = (await r.json()).workflow_runs ?? [];
    const run = p.mode === 'issue' ? runs.find((x) => x.display_title?.toLowerCase().startsWith(p.title))
      : p.wf === 'watch.yml' ? runs.find((x) => x.display_title?.includes(p.id)) : runs[0]; // 최신순
    // 요청서를 제출하지 않고 돌아온 경우: 7분 동안 실행이 없으면 대기 해제
    if (!run && p.mode && Date.now() - p.at > 7 * 60e3) return finishPending(`ℹ ${p.mode === 'form' ? '폼이' : '요청서가'} 제출되지 않은 것 같아요. 다시 하려면 버튼을 한 번 더 눌러 주세요`);
    if (run?.status === 'completed') {
      if (run.conclusion !== 'success') {
        return finishPending(p.act === 'add' ? `⚠ ${p.sym} 추가 실패 · 티커가 맞는지 확인해 주세요 (국내는 종목코드 6자리)` : `⚠ ${ACT_KO[p.act]} 실패 (${run.conclusion})`);
      }
      // 배포 직후엔 GitHub Pages 캐시(최대 10분)로 예전 데이터가 올 수 있어 반영될 때까지 재확인
      await load();
      const tracked = memberStocks(p.member ?? S.member).some((h) => h.ticker === p.sym || h.ticker === p.sym.replace(/\.KS$/, '.KQ'));
      const done = p.act === 'add' ? tracked : p.act === 'remove' ? !tracked : true;
      if (done || Date.now() - p.at > 12 * 60e3) {
        if (p.act === 'add' && !isTracked(p.sym) && isTracked(p.sym.replace(/\.KS$/, '.KQ'))) S.sel = p.sym.replace(/\.KS$/, '.KQ');
        return finishPending(done ? `✅ ${p.sym} ${ACT_KO[p.act]} 반영 완료` : '✅ 실행 완료 · 화면 반영이 늦으면 잠시 후 새로고침해 주세요');
      }
    }
  } catch { /* 일시적 네트워크 오류는 다음 확인 때 재시도 */ }
  pollT = setTimeout(pollPending, S.gh ? 15e3 : 20e3); // 토큰 없으면 공개 API 한도(시간당 60회) 고려
}
// GitHub 화면에서 돌아오면 바로 진행 상황 확인
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.pending) pollPending(); });

function renderGhSetup() {
  const el = $('#gh-setup'); if (!el) return;
  if (S.api || (S.meta?.form && !S.gh)) { el.innerHTML = ''; return; } // PC 로컬 서버·Google 폼 사용 중이면 토큰 안내 불필요
  el.innerHTML = S.gh
    ? `<div class="gh-on">📱 이 기기에서 관심종목 관리 <b>켜짐</b> <span class="hint">· 추가/제거는 GitHub에서 1~2분 걸려 반영돼요</span>
        <button class="btn-ghost sm" id="gh-off">이 기기에서 끄기</button></div>`
    : `<details class="gh-box"><summary>⚡ (선택) 요청서 없이 버튼 한 번으로 끝내기 · 토큰 등록</summary>
        <p class="hint">토큰 없이도 관심종목 추가·제거는 돼요(GitHub 요청서에서 Submit). 그 단계까지 없애고 싶을 때만 아래처럼 토큰을 등록하세요.</p>
        <ol>
          <li>GitHub → Settings → Developer settings → <b>Fine-grained tokens</b> → Generate new token
            <a class="more" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">바로 열기 ↗</a></li>
          <li>Repository access: <b>Only select repositories → ${esc(GH_REPO.split('/')[1])}</b></li>
          <li>Permissions → Repository permissions → <b>Actions: Read and write</b> (다른 권한은 건드리지 않기)</li>
          <li>Expiration은 1년 정도로 · 만든 토큰을 아래에 붙여넣기</li>
        </ol>
        <div class="gh-form"><input id="gh-token" type="password" placeholder="github_pat_…" autocomplete="off"><button class="btn-watch" id="gh-save">저장</button></div>
        <p class="hint">토큰은 이 기기 브라우저에만 저장되고, 할 수 있는 일은 이 저장소의 자동 실행(관심종목 변경·분석)뿐이에요. 코드·API 키에는 접근할 수 없어요.</p>
      </details>`;
}
document.addEventListener('click', async (e) => {
  if (e.target.id === 'gh-off') { if (!confirm('이 기기에서 관심종목 관리를 끌까요? (저장된 토큰 삭제)')) return; localStorage.removeItem('gh-token'); S.gh = null; renderSearch(); renderTech(); }
  if (e.target.id !== 'gh-save') return;
  const t = $('#gh-token').value.trim();
  if (!/^(github_pat_|ghp_)\w+$/.test(t)) return toast('⚠ 토큰 형식이 아니에요 (github_pat_… 로 시작)');
  S.gh = t;
  try {
    const r = await ghFetch('/actions/workflows/watch.yml');
    if (!r.ok) throw new Error(r.status === 401 ? '토큰이 올바르지 않아요' : '이 저장소에 대한 Actions 권한이 없어요');
    localStorage.setItem('gh-token', t); toast('✅ 연결됐어요. 이제 이 기기에서 관심종목을 추가·제거할 수 있어요');
  } catch (err) { S.gh = null; toast(`⚠ ${err.message}`); }
  renderSearch(); renderTech();
});
const REC = { strong_buy: '강력 매수', buy: '매수', hold: '보유', underperform: '비중 축소', sell: '매도', none: '–' };

function knownSymbols() {
  const m = S.market ?? {};
  const grp = { holdings: '분석 중', overview: '지수·매크로', usSectors: '미국 섹터', krSectors: '국내 업종', themes: '테마 ETF' };
  const seen = new Set();
  return Object.keys(grp).flatMap((k) => (m[k] ?? []).map((x) => ({ symbol: x.symbol, name: x.label, sub: x.name, group: grp[k] })))
    .filter((x) => !seen.has(x.symbol) && seen.add(x.symbol));
}
let suggT, suggSeq = 0;
// ---- 공개 사이트용 종목 검색: 전체 상장 목록(data/symbols.json, 미국+국내 약 1.5만)을 처음 검색할 때 한 번 내려받아 브라우저에서 검색
const EXL = { Q: 'NASDAQ', N: 'NYSE', A: 'NYSE American', P: 'NYSE Arca', Z: 'Cboe', V: 'IEX', KS: '코스피', KQ: '코스닥' };
let symLoad = null;
const loadSymbols = () => (symLoad ??= fetch('data/symbols.json').then((r) => r.json()).then((j) => {
  S.syms = j.rows.map(([symbol, name, ex, etf, ko]) => ({ symbol, name, ex, etf, ko, k: `${symbol} ${name} ${ko ?? ''}`.toLowerCase(), base: symbol.replace(/\.K[SQ]$/, '').toLowerCase() }));
}).catch(() => { symLoad = null; }));
function searchSymbols(q) {
  if (!S.syms) return [];
  const lq = q.trim().toLowerCase(); if (!lq) return [];
  const score = (x) => (x.base === lq ? 0 : x.ko?.toLowerCase() === lq || x.name.toLowerCase() === lq ? 1 : x.base.startsWith(lq) ? 2
    : x.ko?.toLowerCase().includes(lq) ? 3 : x.name.toLowerCase().startsWith(lq) ? 4 : x.k.includes(lq) ? 5 : 9);
  return S.syms.filter((x) => x.k.includes(lq)).map((x) => [score(x), x]).filter(([sc]) => sc < 9)
    .sort((a, b) => a[0] - b[0] || a[1].symbol.length - b[1].symbol.length).slice(0, 8)
    .map(([, x]) => ({ symbol: x.symbol, name: x.ko ? `${x.ko} · ${x.name}` : x.name, pick: x.ko?.split(' ')[0] ?? x.name, exchange: EXL[x.ex] ?? x.ex, type: x.etf ? 'ETF' : 'EQUITY' }));
}
function suggest(q) {
  const box = $('#sugg');
  q = q.trim();
  if (!q) { box.innerHTML = ''; box.classList.remove('open'); return; }
  const lq = q.toLowerCase();
  const local = knownSymbols().filter((x) => [x.symbol, x.name, x.sub].some((v) => v?.toLowerCase().includes(lq))).slice(0, 6);
  const draw = (remote = [], loading = false) => {
    const rem = remote.filter((r) => !local.some((l) => l.symbol === r.symbol));
    box.innerHTML = [
      ...local.map((x) => `<button class="sg" data-s="${esc(x.symbol)}"><b>${esc(x.symbol)}</b><span>${esc(x.name)}</span><em class="${x.group === '분석 중' ? 'on' : ''}">${x.group}</em></button>`),
      ...rem.map((x) => `<button class="sg" data-s="${esc(x.symbol)}" data-n="${esc(x.pick ?? x.name)}"><b>${esc(x.symbol)}</b><span>${esc(x.name)}</span><em>${esc(x.exchange ?? '')} · ${x.type === 'ETF' ? 'ETF' : '주식'}</em></button>`),
      // 로컬 서버가 없으면 Yahoo 검색을 못 하므로, 티커처럼 생긴 입력은 그대로 열 수 있게
      !S.api && /^[A-Za-z]{1,5}(\.[A-Za-z]{1,2})?$|^\d{6}$/.test(q) && ![...local, ...rem].some((x) => x.symbol.toLowerCase() === lq || x.symbol.toLowerCase() === `${lq}.ks` || x.symbol.toLowerCase() === `${lq}.kq`)
        ? `<button class="sg" data-s="${esc(/^\d{6}$/.test(q) ? q + '.KS' : q.toUpperCase())}"><b>${esc(q.toUpperCase())}</b><span>티커로 열기</span><em>관심종목 추가 가능</em></button>` : '',
      loading ? `<div class="sg-note">${S.api ? 'Yahoo에서' : '전체 종목 목록에서'} 찾는 중…</div>` : '',
      `<button class="sg kw" data-k="${esc(q)}">📄 사이트 안에서 “${esc(q)}” 검색 <span>기사 · 브리핑 · 일정</span></button>`,
    ].join('');
    box.classList.add('open');
  };
  if (!S.api) { // 공개 사이트: 전체 상장 목록에서 검색
    const my = ++suggSeq;
    if (S.syms) draw(searchSymbols(q));
    else { draw([], true); loadSymbols().then(() => { if (my === suggSeq) draw(searchSymbols(q)); }); }
    return;
  }
  draw([], S.api);
  clearTimeout(suggT);
  const my = ++suggSeq;
  suggT = setTimeout(async () => {
    try { const r = await apiGet(`/api/search?q=${encodeURIComponent(q)}`); if (my === suggSeq) draw(r); } catch { if (my === suggSeq) draw([]); }
  }, 250);
}
$('#sq').addEventListener('input', (e) => suggest(e.target.value));
$('#sq').addEventListener('focus', (e) => e.target.value && suggest(e.target.value));
$('#sq').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('#sugg').classList.remove('open');
  if (e.key !== 'Enter') return;
  const first = $('#sugg .sg[data-s]');
  const v = e.target.value.trim();
  if (first && first.dataset.s.toLowerCase() === v.toLowerCase()) first.click();
  else if (/^[A-Za-z]{1,5}$|^\d{6}(\.K[SQ])?$/.test(v)) pickSymbol(/^\d{6}$/.test(v) ? v + '.KS' : v.toUpperCase());
  else first ? first.click() : pickKeyword(v);
});
$('#sugg').addEventListener('click', (e) => {
  const b = e.target.closest('.sg'); if (!b) return;
  b.dataset.k ? pickKeyword(b.dataset.k) : pickSymbol(b.dataset.s, b.dataset.n);
});
document.addEventListener('click', (e) => { if (!e.target.closest('.sbox')) $('#sugg').classList.remove('open'); });
$('#gsearch').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !e.target.value.trim()) return;
  location.hash = 'search';
  $('#sq').value = e.target.value; e.target.value = '';
  setTimeout(() => { $('#sq').focus(); suggest($('#sq').value); }, 50);
});

const pendingLookups = new Set();
function pickSymbol(sym, name) {
  S.sel = sym; S.kw = null; S.selName = name;
  $('#sq').value = sym; $('#sugg').classList.remove('open');
  if (location.hash !== '#search') location.hash = 'search';
  renderSearch();
}
function pickKeyword(k) {
  S.kw = k; S.sel = null; $('#sq').value = k; $('#sugg').classList.remove('open'); renderSearch();
}
// 실시간 조회: 로컬 서버가 있으면 /api/lookup, 공개 사이트는 Cloudflare Worker(meta.quoteApi)
const quoteApi = () => (/^https:\/\//.test(S.meta?.quoteApi ?? '') ? S.meta.quoteApi.replace(/\/$/, '') : null);
const canLookup = () => S.api || !!quoteApi();
async function fetchLookup(sym) {
  try {
    if (S.api) S.lookups[sym] = await apiGet(`/api/lookup?symbol=${encodeURIComponent(sym)}`);
    else {
      const r = await fetch(`${quoteApi()}/lookup?symbol=${encodeURIComponent(sym)}`);
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      S.lookups[sym] = d;
    }
  }
  catch (e) { S.lookups[sym] = { error: e.message }; }
  if (S.sel === sym) renderSearch();
}

function watchButtons(sym, name, opt = {}) {
  const html = watchButtonsRaw(sym, name, opt);
  return canWatch() ? html : html.replace(/data-act="(remove|owned|add)"/g, 'data-act="setup"'); // 권한 없으면 누를 때 설정 안내
}
function watchButtonsRaw(sym, name, { compact = false } = {}) {
  if (isTracked(sym)) {
    const h = holdingsList().find((x) => x.ticker === sym);
    const dis = S.busy || S.pending ? 'disabled' : '';
    if (compact) return `<button class="btn-watch on sm" data-act="remove" data-s="${esc(sym)}" title="관심종목에서 제거" ${dis}>★ 제거</button>
      <button class="btn-ghost sm" data-act="owned" data-s="${esc(sym)}" data-v="${h.owned ? 0 : 1}" title="${h.owned ? '보유 해제 (관심종목으로)' : '보유 종목으로 표시'}" ${dis}>${h.owned ? '보유 해제' : '보유 표시'}</button>`;
    return `<button class="btn-watch on" data-act="remove" data-s="${esc(sym)}" ${dis}>★ 관심종목 제거</button>
      <button class="btn-ghost" data-act="owned" data-s="${esc(sym)}" data-v="${h.owned ? 0 : 1}" ${dis}>${h.owned ? '보유 해제' : '보유로 표시'}</button>`;
  }
  return `<input class="name-in" id="add-name" value="${esc(name ?? '')}" placeholder="표시 이름 (예: 엔비디아)" title="화면에 보일 이름 · 한글 뉴스 검색어로도 쓰여요">
    <button class="btn-watch" data-act="add" data-s="${esc(sym)}" ${S.busy || S.pending ? 'disabled' : ''}>☆ 관심종목 추가</button>`;
}
function openSetup() {
  if (location.hash !== '#search') location.hash = 'search';
  setTimeout(() => {
    renderSearch();
    const d = $('#gh-setup details'); if (d) d.open = true;
    ($('#gh-setup') ?? $('#watch-list'))?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, 80);
  toast('📱 이 기기에서 관심종목 관리를 먼저 켜 주세요 (처음 한 번, 아래 안내대로 토큰 등록)');
}
/** 관심종목 즉시 반영: Cloudflare Worker → D1 저장 → 내 화면 바로 갱신 (폼·GitHub 대기 없음) */
async function liveWatch(action, sym, name) {
  S.busy = true; renderSearch(); renderTech();
  const label = ACT_KO[action] ?? action;
  try {
    const r = await fetch(`${quoteApi()}/watch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ member: S.member, action, symbol: sym, name }) });
    const d = await r.json();
    if (d.error) throw new Error(d.error);
    S.live = { members: d.members, names: d.names };
    if (action === 'add') { S.sel = d.symbol; ensureLookups(); }
    toast(action === 'add' ? `⭐ ${d.symbol} 추가 완료 · 차트·지표는 바로, 호재/악재 뉴스 분석은 다음 정기 업데이트부터` : `✅ ${d.symbol} ${label} 완료`);
  } catch (e) { toast(`⚠ ${label} 실패: ${e.message}`); }
  S.busy = false; renderAll();
}
/** 방금 추가돼 정기 수집 데이터가 없는 내 종목은 실시간 조회로 채움 */
let lookupRender;
function ensureLookups() {
  if (!canLookup()) return;
  for (const h of holdingsList()) {
    if ((S.market?.holdings ?? []).some((x) => x.symbol === h.ticker) || S.lookups[h.ticker] || pendingLookups.has(h.ticker)) continue;
    pendingLookups.add(h.ticker);
    fetchLookup(h.ticker).finally(() => { pendingLookups.delete(h.ticker); clearTimeout(lookupRender); lookupRender = setTimeout(renderAll, 150); });
  }
}
async function watchAction(act, sym, extra) {
  if (await checkVersion()) return; // 새 버전이 나왔으면 먼저 새로고침 (예전 방식으로 처리되지 않게)
  if (act === 'setup' || !canWatch()) return openSetup();
  if (act !== 'analyze' && !needMember()) return;
  if (S.busy) return;
  if (S.pending) return toast(`⏳ 이전 요청(${S.pending.sym ?? ''} ${ACT_KO[S.pending.act]})을 반영하는 중이에요. 끝난 뒤 다시 눌러 주세요`);
  if (act === 'remove' && !confirm(`${sym}을(를) ${S.member}님 종목에서 제거할까요?\n다른 팀원 목록에는 영향이 없어요.`)) return;
  if (quoteApi() && act !== 'analyze') return liveWatch(act === 'owned' ? (extra === '1' ? 'owned' : 'unowned') : act, sym, act === 'add' ? extra : '');
  if (!S.api) { // 공개 사이트(폰·PC): GitHub에서 실행
    if (act === 'owned') act = extra === '1' ? 'owned' : 'unowned';
    if (act === 'analyze' && !confirm('뉴스 수집 + Claude 호재/악재 분석을 실행할까요? (1~2분, 약 $0.01)')) return;
    // 토큰 없음 → Google 폼(팀원 누구나) / 폼 미설정·뉴스분석은 GitHub 요청서. await 전에 열어야 팝업 차단 안 됨
    if (!S.gh) return S.meta?.form && act !== 'analyze' ? formRequest(act, sym, act === 'add' ? extra : '') : issueRequest(act, sym, act === 'add' ? extra : '');
    try {
      await ghDispatch(act, sym, act === 'add' ? extra : '');
      toast(`📤 ${sym ?? ''} ${ACT_KO[act]} 요청 보냄 · GitHub에서 처리 후 1~2분 뒤 자동 반영돼요`);
    } catch (e) { toast(`⚠ ${e.message}`); }
    return;
  }
  S.busy = true; renderSearch(); renderTech();
  try {
    if (act === 'add') {
      toast(`⏳ ${sym} 추가 중… 시세·지표·일정 계산`);
      const r = await apiSend('POST', '/api/watch', { symbol: sym, name: extra, member: S.member });
      await load();
      toast(r?.pushed ? `⭐ ${sym} 추가 완료 · 공개 사이트·앱에도 몇 분 안에 반영돼요` : `⭐ ${sym} 추가 완료 (PC만 반영 · GitHub 동기화 실패${r?.syncError ? ': ' + r.syncError : ''})`);
    } else if (act === 'remove') {
      toast(`⏳ ${sym} 제거 중…`);
      await apiSend('DELETE', `/api/watch?symbol=${encodeURIComponent(sym)}&member=${encodeURIComponent(S.member)}`);
      await load();
      toast(`🗑 ${sym} 분석 종목에서 제거했어요`);
    } else if (act === 'owned') {
      await apiSend('POST', '/api/owned', { symbol: sym, owned: extra === '1', member: S.member });
      await load();
    } else if (act === 'analyze') {
      toast('⏳ 뉴스 수집 + Claude 호재/악재 분석 중… (1~2분, 약 $0.01)');
      await apiSend('POST', '/api/analyze');
      await load();
      toast('✅ 뉴스 분석 완료');
    }
  } catch (e) { toast(`⚠ 실패: ${e.message}`); }
  S.busy = false; renderSearch(); renderTech();
}
$('#view-search').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  if (b.dataset.act === 'view') return pickSymbol(b.dataset.s);
  watchAction(b.dataset.act, b.dataset.s, b.dataset.act === 'add' ? $('#add-name')?.value.trim() : b.dataset.v);
});

function newsList(items, withSent = true) {
  if (!items.length) return '<p class="empty">최근 기사가 없습니다.</p>';
  return `<ul class="items flat">${items.map((i) => `<li>
    <div class="row1">${withSent && i.sentiment ? `<span class="badge ${i.sentiment}">${SENT[i.sentiment]}</span>${i.impact === 'high' ? '<span class="tag hi">⚡ 영향 큼</span>' : ''}<span>${esc(i.category ?? '')}</span>·` : ''}<span>${esc(i.source)}</span>·<span>${ago(i.publishedAt)}</span></div>
    ${i.summary ? `<div class="sum">${esc(i.summary)}</div>` : ''}
    <a class="orig" href="${safeUrl(i.link)}" target="_blank" rel="noopener">${i.lang === 'ko' ? '🇰🇷' : '🇺🇸'} ${esc(i.title)} ↗</a></li>`).join('')}</ul>`;
}
function profileBox(p = {}, d) {
  const cap = (v) => (v >= 1e12 ? `$${(v / 1e12).toFixed(2)}T` : v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v ? `$${(v / 1e6).toFixed(0)}M` : '–');
  const up = p.target && d.price ? ((p.target / d.price - 1) * 100) : null;
  return `<div class="prof">
    <div><span>업종</span><b>${esc(p.sector ?? d.quoteType ?? '–')}</b><small>${esc(p.industry ?? '')}</small></div>
    <div><span>시가총액</span><b>${d.currency === 'KRW' ? '–' : cap(p.marketCap)}</b></div>
    <div><span>PER (현재 / 예상)</span><b>${p.per ? p.per.toFixed(1) : '–'} / ${p.fwdPer ? p.fwdPer.toFixed(1) : '–'}</b></div>
    <div><span>애널리스트 목표가</span><b>${p.target ? fmtPrice({ ...d, price: p.target }) : '–'} ${up != null ? `<small class="${cls(up)}">(${sgn(up, 1)})</small>` : ''}</b><small>${p.analysts ? `${p.analysts}명 · 의견 ${REC[p.rec] ?? p.rec}` : ''}</small></div>
    <div><span>공매도 비율</span><b>${p.shortPct != null ? (p.shortPct * 100).toFixed(1) + '%' : '–'}</b><small>유통주식 대비</small></div>
  </div>`;
}

function renderSearch() {
  const root = $('#search-result');
  const pend = S.pending ? `<div class="gh-pending">⏳ <b>${esc(S.pending.sym ?? '')} ${ACT_KO[S.pending.act]}</b> 반영 중 · GitHub에서 처리하고 있어요 (보통 1~2분, 끝나면 화면이 자동으로 바뀌어요)</div>` : '';
  $('#api-note').innerHTML = pend + (quoteApi()
    ? '⭐ 종목명·티커로 검색 → <b>☆ 관심종목 추가</b>를 누르면 바로 내 목록에 들어가요. 차트·지표는 즉시, 호재/악재 뉴스 분석은 다음 정기 업데이트부터 붙어요.'
    : S.api
    ? '🟢 로컬 서버 연결됨 · 아무 종목이나 실시간 조회하고 관심종목으로 추가할 수 있어요. 국내 종목은 종목코드(예: 005930)로 검색하세요.'
    : S.gh
      ? '📱 이 기기에서 관심종목 관리 켜짐 · 티커(예: NVDA)나 국내 종목코드(예: 005930)를 입력하고 Enter → 관심종목 추가. 처음 보는 종목의 차트·지표는 추가한 뒤에 생겨요.'
      : S.meta?.form
        ? '⭐ 티커(예: NVDA)나 국내 종목코드(예: 005930)를 입력하고 Enter → 관심종목 추가. 버튼을 누르면 Google 폼이 열리고 [제출] 한 번이면 1~2분 뒤 반영돼요.'
        : '⭐ 티커(예: NVDA)나 국내 종목코드(예: 005930)를 입력하고 Enter → 관심종목 추가. 버튼을 누르면 GitHub 요청서가 열리고, Submit 한 번이면 1~2분 뒤 반영돼요 (GitHub 로그인 필요).');
  renderGhSetup();
  renderWatchList();
  if (S.kw) return renderKeyword(root, S.kw);
  if (!S.sel) { root.innerHTML = ''; return; }
  const sym = S.sel;

  // 다른 팀원이 이미 분석 중인 종목이면 시세·지표·뉴스가 있으니 그대로 보여 주고 [☆ 추가] 버튼만 다르게
  const reg = (S.meta?.holdings ?? []).find((x) => x.ticker === sym);
  if (isTracked(sym) || reg) {
    const h = holdingsList().find((x) => x.ticker === sym) ?? { ...reg, owned: false };
    const q = quoteOf(sym), n = newsOf(sym);
    const evs = (S.cal?.events ?? []).filter((e) => e.ticker === sym);
    const upcoming = evs.filter((e) => e.date >= todayKst() && !e.result);
    const past = evs.filter((e) => e.result).slice(-4).reverse();
    const bm = S.briefs.flatMap((b) => b.holdings.filter((x) => x.ticker === sym).map((x) => ({ ...x, b }))).slice(0, 4);
    root.innerHTML = `
      ${isTracked(sym) ? '' : `<div class="gh-pending">👥 다른 팀원이 이미 분석 중인 종목이에요 · <b>☆ 관심종목 추가</b>를 누르면 ${esc(S.member ?? '')}님 목록에도 들어가요</div>`}
      ${techCard(h, q, { idPrefix: 's-', extra: `<span class="wb">${watchButtons(sym, h.name)}</span>` })}
      <div class="search-grid">
        <article class="panel"><div class="panel-head"><h2>📰 호재·악재 기사</h2><span class="hint">최근 24시간 ▲${n.counts24h.positive} ●${n.counts24h.neutral} ▼${n.counts24h.negative}</span></div>
          ${n.items.length ? newsList(n.items.slice(0, 12)) : `<p class="empty">아직 분석된 기사가 없어요. ${canWatch() ? `<button class="btn-link" data-act="analyze" data-s="${esc(sym)}" ${S.busy || S.pending ? 'disabled' : ''}>지금 뉴스 분석 (약 $0.01) →</button>` : '다음 자동 업데이트 때 분석됩니다.'}</p>`}</article>
        <div class="col">
          <article class="panel"><div class="panel-head"><h2>📅 일정</h2><a class="more" href="#calendar">달력 →</a></div>
            ${upcoming.length ? upcoming.map((e) => evRow(e)).join('') : '<p class="empty">예정된 일정 없음</p>'}
            ${past.length ? `<h4 class="sub-h">지난 실적</h4>${past.map((e) => evRow(e)).join('')}` : ''}</article>
          <article class="panel"><div class="panel-head"><h2>📝 브리핑 코멘트</h2></div>
            ${bm.length ? bm.map((x) => `<div class="bm"><div class="hint">${esc(x.b.typeName)} · ${x.b.date} <span class="badge ${x.signal}">${SENT[x.signal]}</span></div><div>${esc(x.comment)}</div></div>`).join('') : '<p class="empty">아직 브리핑에 언급되지 않았어요.</p>'}</article>
        </div>
      </div>`;
    bindTechCharts(root, quoteOf);
    return;
  }

  const d = S.lookups[sym];
  if (!d) {
    if (canLookup() && !pendingLookups.has(sym)) { pendingLookups.add(sym); fetchLookup(sym).finally(() => pendingLookups.delete(sym)); }
    const known = knownSymbols().find((x) => x.symbol === sym);
    root.innerHTML = canLookup()
      ? `<article class="panel"><p class="empty">⏳ ${esc(S.selName ?? sym)} 시세·지표·뉴스를 실시간으로 불러오는 중…</p></article>`
      : known ? `<article class="panel"><p class="empty">${known ? `${esc(known.name)}은(는) 지수·섹터 항목이에요. 추세 스캐너에서 지표를 볼 수 있어요. <a class="more" href="#scan">추세 스캐너 →</a>` : `${esc(sym)}은(는) 아직 분석 중인 종목이 아니에요. 아래 📱 설정을 하면 이 화면에서 바로 관심종목으로 추가할 수 있어요.`}</p></article>`
      : `<article class="panel add-card"><div class="panel-head"><h2>${S.selName ? `${esc(S.selName)} <span class="tag tk">${esc(sym)}</span>` : esc(sym)}</h2><span class="hint">아직 분석 중인 종목이 아니에요</span></div>
          <p class="hint">관심종목으로 추가하면 GitHub에서 종목을 확인한 뒤 시세·차트·지표·일정을 계산하고 최근 뉴스를 호재/악재로 분류해요 (약 $0.01). 티커가 틀리면 추가되지 않아요.${quoteApi() ? ' 누르면 바로 반영돼요.' : S.gh ? '' : S.meta?.form ? ' 버튼을 누르면 Google 폼이 열려요 → 제출.' : ' 버튼을 누르면 GitHub 요청서가 열려요 → Submit.'}</p>
          <div class="wb">${watchButtons(sym, S.selName)}</div></article>`;
    return;
  }
  if (d.error) { root.innerHTML = `<article class="panel"><p class="empty">⚠ ${esc(d.error)}</p></article>`; return; }
  const h = { ticker: sym, name: d.name };
  S.lookups[sym].symbol = sym;
  root.innerHTML = `
    ${techCard(h, d, { idPrefix: 's-', extra: `<span class="wb">${watchButtons(sym, S.selName && /[가-힣]/.test(S.selName) ? S.selName : d.name.replace(/,?\s+(Inc\.?|Corp\.?|Corporation|Co\.?,? Ltd\.?|Ltd\.?|plc)$/i, ''))}</span>` })}
    <article class="panel"><div class="panel-head"><h2>🏢 기업 개요</h2><span class="hint">${esc(d.exchange ?? '')} · 비교 기준 ${esc(d.benchmarkName)} (${esc(d.benchmark)}) · ${ago(d.fetchedAt)} 조회</span></div>${profileBox(d.profile, d)}</article>
    <div class="search-grid">
      <article class="panel"><div class="panel-head"><h2>📰 최근 헤드라인</h2><span class="hint">감성 분석 전 · 관심종목에 추가하면 호재/악재로 분류돼요</span></div>${newsList(d.news, false)}</article>
      <article class="panel"><div class="panel-head"><h2>📅 실적 일정</h2></div>
        ${d.events.length ? [...d.events].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5).map((e) => evRow({ ...e, typeName: '실적 발표' })).join('') : '<p class="empty">일정 정보 없음</p>'}</article>
    </div>`;
  bindTechCharts(root, (s) => (s === sym ? d : quoteOf(s)));
}

function renderKeyword(root, k) {
  const lk = k.toLowerCase();
  const has = (...v) => v.some((x) => x && String(x).toLowerCase().includes(lk));
  const news = allHoldingItems().filter((i) => has(i.title, i.summary, i.category)).slice(0, 30);
  const inds = (S.meta?.industries ?? []).flatMap((ind) => [
    ...(has(S.news?.industryDigest?.[ind.id]?.headline) ? [{ ind, text: S.news.industryDigest[ind.id].headline }] : []),
    ...(S.news?.industryDigest?.[ind.id]?.points ?? []).filter((p) => has(p.text)).map((p) => ({ ind, text: p.text, link: p.link })),
  ]);
  const briefs = S.briefs.flatMap((b) => [
    ...(has(b.title, b.summary) ? [{ b, text: b.summary }] : []),
    ...b.market_points.filter((p) => has(p)).map((p) => ({ b, text: p })),
    ...b.holdings.filter((h) => isTracked(h.ticker) && has(h.comment, h.ticker)).map((h) => ({ b, text: `${h.ticker}: ${h.comment}` })),
    ...b.watch.filter((w) => has(w)).map((w) => ({ b, text: `👀 ${w}` })),
  ]).slice(0, 15);
  const evs = myEvents().filter((e) => has(e.title, e.detail));
  const mark = (s) => esc(s).replace(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`);
  const total = news.length + inds.length + briefs.length + evs.length;
  root.innerHTML = `<article class="panel"><div class="panel-head"><h2>📄 “${esc(k)}” 사이트 내 검색 결과 ${total}건</h2></div>
    ${total ? '' : '<p class="empty">일치하는 내용이 없어요. 종목이라면 티커(예: NVDA)로 검색해 보세요.</p>'}
    ${news.length ? `<h4 class="sub-h">종목 기사 ${news.length}</h4><ul class="items flat">${news.map((i) => `<li><div class="row1"><span class="tag tk">${esc(i.ticker)}</span><span class="badge ${i.sentiment}">${SENT[i.sentiment]}</span><span>${esc(i.source)} · ${ago(i.publishedAt)}</span></div><div class="sum">${mark(i.summary)}</div><a class="orig" href="${safeUrl(i.link)}" target="_blank" rel="noopener">${mark(i.title)} ↗</a></li>`).join('')}</ul>` : ''}
    ${briefs.length ? `<h4 class="sub-h">브리핑 ${briefs.length}</h4>${briefs.map((x) => `<div class="bm"><div class="hint">${esc(x.b.typeName)} · ${x.b.date}</div><div>${mark(x.text)}</div></div>`).join('')}` : ''}
    ${inds.length ? `<h4 class="sub-h">산업 동향 ${inds.length}</h4>${inds.map((x) => `<div class="bm"><div class="hint">🏭 ${esc(x.ind.name)}</div><div>${mark(x.text)}${x.link ? ` <a class="more" href="${safeUrl(x.link)}" target="_blank" rel="noopener">원문 ↗</a>` : ''}</div></div>`).join('')}` : ''}
    ${evs.length ? `<h4 class="sub-h">일정 ${evs.length}</h4>${evs.map((e) => evRow(e)).join('')}` : ''}
  </article>`;
}

function renderWatchList() {
  const list = holdingsList();
  $('#watch-list').innerHTML = list.length ? list.map((h) => {
    const q = quoteOf(h.ticker), c = newsOf(h.ticker).counts24h;
    return `<div class="wl ${S.sel === h.ticker ? 'sel' : ''}">
      <button class="wl-main" data-act="view" data-s="${esc(h.ticker)}"><b>${esc(h.ticker)}</b><span>${esc(h.name)}</span>${h.owned ? '<span class="tag own">보유</span>' : '<span class="tag">관심</span>'}</button>
      <span class="num">${fmtPrice(q)} <small class="${cls(q.changePct)}">${sgn(q.changePct)}</small></span>
      ${trendChip(q.tech)}
      <span class="hint">▲${c.positive} ▼${c.negative}</span>
      <button class="btn-x" data-act="${canWatch() ? 'remove' : 'setup'}" data-s="${esc(h.ticker)}" title="관심종목 제거" ${S.busy || S.pending ? 'disabled' : ''}>✕</button>
    </div>`;
  }).join('') : '<p class="empty">분석 중인 종목이 없어요. 위에서 검색해 관심종목으로 추가하세요.</p>';
}

// ---------- 일정 ----------
const todayKst = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const dayDiff = (d) => Math.round((Date.parse(d) - Date.parse(todayKst())) / 864e5);
function dday(d) {
  const n = dayDiff(d);
  return n === 0 ? '<span class="dday today">D-DAY</span>' : n > 0 ? `<span class="dday ${n <= 7 ? 'soon' : ''}">D-${n}</span>` : `<span class="dday past">${-n}일 전</span>`;
}
const CAL_TYPES = [['all', '전체'], ['earnings', '📊 실적'], ['corp', '🏛️ 주총·행사'], ['dividend', '💵 배당'], ['macro', '🌐 매크로']];
const typeMatch = (e, t) => t === 'all' || (t === 'corp' ? ['meeting', 'event', 'other'].includes(e.type) : e.type === t);
const calEvents = () => myEvents().filter((e) => (S.calTick === 'all' || e.ticker === S.calTick || !e.ticker) && typeMatch(e, S.calType));

function evRow(e, { showDate = true } = {}) {
  const d = new Date(e.date + 'T00:00:00');
  const res = e.result === 'beat' ? '<span class="badge positive">▲ 예상 상회</span>' : e.result === 'miss' ? '<span class="badge negative">▼ 예상 하회</span>' : e.result === 'inline' ? '<span class="badge neutral">● 부합</span>' : '';
  return `<div class="ev ev-${e.type}">
    ${showDate ? `<div class="ev-date"><b>${d.getMonth() + 1}/${d.getDate()}</b><span>${WD[d.getDay()]}</span></div>` : ''}
    <div class="ev-body">
      <div class="ev-meta"><span class="ev-type">${EV_ICON[e.type]} ${esc(e.typeName)}</span>${e.ticker ? `<span class="tag tk">${esc(e.ticker)}</span>` : ''}${e.estimate ? '<span class="tag hi">추정</span>' : ''}${res}${e.time ? `<span>${e.time}</span>` : ''}${e.result ? '' : dday(e.date)}</div>
      <div class="ev-title">${e.link ? `<a href="${safeUrl(e.link)}" target="_blank" rel="noopener">${esc(e.title)} ↗</a>` : esc(e.title)}</div>
      ${e.detail ? `<div class="ev-detail">${esc(e.detail)}</div>` : ''}
      <div class="ev-src">출처 · ${esc(e.source)}</div>
    </div>
  </div>`;
}
/** 달력 칸에 들어갈 짧은 이름: "PLTR 실적 발표(추정)", "MP 실적 ▲상회", "🌐 FOMC 금리 결정 발표" */
function chipLabel(e) {
  const who = e.ticker ? `<b>${esc(e.ticker)}</b> ` : `${EV_ICON[e.type]} `;
  let what;
  if (e.type === 'earnings') {
    what = e.result ? `실적 ${e.result === 'beat' ? '▲상회' : e.result === 'miss' ? '▼하회' : '●부합'}` : `실적 발표${e.estimate ? '(추정)' : ''}`;
  } else {
    const name = holdingsList().find((h) => h.ticker === e.ticker)?.name;
    what = name ? e.title.replace(name, '').trim() : e.title;
  }
  return `${who}${esc(what)}${e.time && !e.result ? ` <span class="ct">${e.time}</span>` : ''}`;
}
/** 개요 화면용 미니 월간 달력 (이번 달) */
function miniCalendar() {
  const t = todayKst();
  const [Y, M] = t.slice(0, 7).split('-').map(Number);
  const byDay = {};
  myEvents().forEach((e) => (byDay[e.date] ??= []).push(e));
  const first = new Date(Y, M - 1, 1);
  const start = new Date(Y, M - 1, 1 - first.getDay());
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    if (i % 7 === 0 && i >= 35 && d.getMonth() !== M - 1) break;
    const key = d.toLocaleDateString('sv-SE');
    const list = byDay[key] ?? [];
    const out = d.getMonth() !== M - 1;
    cells += `<button class="mc ${out ? 'out' : ''} ${key === t ? 'today' : ''} ${list.length ? 'has' : ''} ${d.getDay() === 0 ? 'sun' : d.getDay() === 6 ? 'sat' : ''}" data-d="${key}" ${list.length ? `title="${esc(list.map((e) => e.title).join('\n'))}"` : ''}>
      <span>${d.getDate()}</span><i>${[...new Set(list.map((e) => e.type))].slice(0, 3).map((ty) => `<b class="dot ev-${ty}"></b>`).join('')}</i></button>`;
  }
  return `<div class="mc-title">${Y}년 ${M}월</div><div class="mc-grid">${WD.map((w, i) => `<span class="mc-wd ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</span>`).join('')}${cells}</div>`;
}
function renderUpcoming() {
  const t = todayKst();
  $('#home-minical').innerHTML = miniCalendar();
  $$('#home-minical .mc').forEach((b) => b.addEventListener('click', () => { S.calMonth = b.dataset.d.slice(0, 7); S.calDay = b.dataset.d; location.hash = 'calendar'; renderCalendar(); }));
  const up = myEvents().filter((e) => e.date >= t && !e.result).slice(0, 4);
  $('#home-upcoming').innerHTML = up.length ? up.map((e) => evRow(e)).join('') : '<p class="empty">예정된 일정이 없습니다.</p>';
}
function renderCalendar() {
  if (!S.cal) { $('#cal-grid').innerHTML = '<p class="empty">일정 데이터 대기 중</p>'; return; }
  const t = todayKst();
  S.calMonth ??= t.slice(0, 7);
  const [Y, M] = S.calMonth.split('-').map(Number);
  $('#cal-title').textContent = `${Y}년 ${M}월`;
  $('#cal-tick').innerHTML = [['all', '전체 종목'], ...holdingsList().map((h) => [h.ticker, h.ticker])].map(([k, l]) => `<button class="pill ${S.calTick === k ? 'active' : ''}" data-k="${k}">${esc(l)}</button>`).join('');
  $('#cal-type').innerHTML = CAL_TYPES.map(([k, l]) => `<button class="pill ${S.calType === k ? 'active' : ''}" data-k="${k}">${l}</button>`).join('');

  const evs = calEvents();
  // 일정 있는 달 바로가기 (지난 3개월 ~ 앞으로)
  const fromM = new Date(Date.parse(t) - 92 * 864e5).toISOString().slice(0, 7);
  const months = {};
  evs.filter((e) => e.date.slice(0, 7) >= fromM).forEach((e) => (months[e.date.slice(0, 7)] = (months[e.date.slice(0, 7)] ?? 0) + 1));
  $('#cal-jump').innerHTML = Object.entries(months).sort().map(([m, n]) => `<button class="date-tab ${m === S.calMonth ? 'active' : ''}" data-m="${m}">${+m.slice(5)}월${m.slice(0, 4) !== t.slice(0, 4) ? `<small> '${m.slice(2, 4)}</small>` : ''} <span class="cnt">${n}</span></button>`).join('');
  const byDay = {};
  evs.forEach((e) => (byDay[e.date] ??= []).push(e));
  const first = new Date(Y, M - 1, 1);
  const start = new Date(Y, M - 1, 1 - first.getDay());
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const key = d.toLocaleDateString('sv-SE');
    const list = byDay[key] ?? [];
    const out = d.getMonth() !== M - 1;
    if (i === 35 && out) break; // 6주째가 전부 다음 달이면 생략
    cells.push(`<div class="cal-cell ${out ? 'out' : ''} ${key === t ? 'today' : ''} ${key === S.calDay ? 'sel' : ''} ${d.getDay() === 0 ? 'sun' : d.getDay() === 6 ? 'sat' : ''}" data-d="${key}">
      <div class="cal-num">${d.getDate()}</div>
      ${list.slice(0, 4).map((e) => `<div class="chipev ev-${e.type} ${e.result ? 'done' : ''}" data-id="${esc(e.id)}">${chipLabel(e)}</div>`).join('')}
      ${list.length > 4 ? `<div class="more-ev">+${list.length - 4}개 더</div>` : ''}
    </div>`);
  }
  $('#cal-grid').innerHTML = WD.map((w, i) => `<div class="cal-wd ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</div>`).join('') + cells.join('');
  $$('#cal-grid .chipev').forEach((el) => {
    const e = evs.find((x) => x.id === el.dataset.id);
    el.addEventListener('mousemove', (ev) => showTip(ev, `<b>${EV_ICON[e.type]} ${esc(e.title)}</b>${e.date}${e.time ? ' ' + e.time : ''}${e.estimate ? ' (추정)' : ''}<div style="max-width:300px">${esc(e.detail ?? '')}</div>`));
    el.addEventListener('mouseleave', hideTip);
  });

  // 사이드: 선택한 날 or 다가오는 일정
  const side = S.calDay ? evs.filter((e) => e.date === S.calDay) : evs.filter((e) => e.date >= t && !e.result).slice(0, 10);
  $('#cal-side-title').textContent = S.calDay ? `📌 ${S.calDay.slice(5).replace('-', '/')} (${WD[new Date(S.calDay + 'T00:00:00').getDay()]}) 일정` : '📌 다가오는 일정';
  $('#cal-side-reset').style.display = S.calDay ? '' : 'none';
  $('#cal-side').innerHTML = side.length ? side.map((e) => evRow(e, { showDate: !S.calDay })).join('') : '<p class="empty">일정이 없습니다.</p>';

  // 실적 성적표
  const all = myEvents();
  $('#cal-track').innerHTML = `<table class="track">${holdingsList().map((h) => {
    const past = all.filter((e) => e.ticker === h.ticker && e.type === 'earnings' && e.result).slice(-4);
    const next = all.find((e) => e.ticker === h.ticker && e.type === 'earnings' && !e.result && e.date >= t);
    return `<tr><td><b>${esc(h.ticker)}</b></td>
      <td><div class="sq-row">${past.map((e) => `<span class="sq ${e.result}" title="${esc(e.title)}: ${esc(e.detail)}">${e.result === 'beat' ? '▲' : e.result === 'miss' ? '▼' : '●'}</span>`).join('')}</div></td>
      <td class="hint">${past.filter((e) => e.result === 'beat').length}/${past.length} 상회</td>
      <td>${next ? `다음 ${next.date.slice(5).replace('-', '/')}${next.estimate ? '(추정)' : ''} ${dday(next.date)}` : '<span class="hint">미정</span>'}</td></tr>`;
  }).join('')}</table>`;
}
$('#cal-prev').addEventListener('click', () => { const [y, m] = S.calMonth.split('-').map(Number); S.calMonth = new Date(y, m - 2, 1).toLocaleDateString('sv-SE').slice(0, 7); renderCalendar(); });
$('#cal-next').addEventListener('click', () => { const [y, m] = S.calMonth.split('-').map(Number); S.calMonth = new Date(y, m, 1).toLocaleDateString('sv-SE').slice(0, 7); renderCalendar(); });
$('#cal-jump').addEventListener('click', (e) => { const m = e.target.closest('[data-m]')?.dataset.m; if (m) { S.calMonth = m; S.calDay = null; renderCalendar(); } });
$('#cal-today').addEventListener('click', () => { S.calMonth = todayKst().slice(0, 7); S.calDay = null; renderCalendar(); });
$('#cal-tick').addEventListener('click', (e) => { const k = e.target.closest('.pill')?.dataset.k; if (k) { S.calTick = k; renderCalendar(); } });
$('#cal-type').addEventListener('click', (e) => { const k = e.target.closest('.pill')?.dataset.k; if (k) { S.calType = k; renderCalendar(); } });
$('#cal-grid').addEventListener('click', (e) => { const d = e.target.closest('.cal-cell')?.dataset.d; if (!d) return; S.calDay = S.calDay === d ? null : d; renderCalendar(); });
$('#cal-side-reset').addEventListener('click', () => { S.calDay = null; renderCalendar(); });

// ---------- 내 종목 ----------
function renderHoldings() {
  const root = $('#holding-cards');
  const list = holdingsList();
  root.innerHTML = list.map((h) => {
    const q = quoteOf(h.ticker), n = newsOf(h.ticker), c = n.counts24h;
    const items = n.items.filter((i) => S.filter === 'all' || (S.filter === 'high' ? i.impact === 'high' : i.sentiment === S.filter));
    return `<article class="hcard" id="h-${esc(h.ticker)}">
      <div class="hcard-top">
        <div>
          <div class="hname">${esc(h.name)} <span class="tag tk">${esc(h.ticker)}</span>${trendChip(q.tech)}</div>
          <div class="hprice num">${fmtPrice(q)} <span class="${cls(q.changePct)}" style="font-size:15px">${arrow(q.changePct)} ${sgn(q.changePct)}</span></div>
          <div class="hchg"><span class="chg-pill"><span>주간</span><b class="${cls(q.weekPct)}">${sgn(q.weekPct)}</b></span><span class="chg-pill"><span>월간</span><b class="${cls(q.monthPct)}">${sgn(q.monthPct)}</b></span></div>
        </div>
        ${sparkline({ ...q, label: h.name }, 56)}
      </div>
      ${sentBar(c)}
      <div class="scount"><span>최근 24시간</span><span class="up">▲ 호재 ${c.positive}</span><span>● 중립 ${c.neutral}</span><span class="down">▼ 악재 ${c.negative}</span></div>
      <ul class="items">${items.length ? items.map((i) => `
        <li>
          <div class="row1"><span class="badge ${i.sentiment}">${SENT[i.sentiment]}</span>${i.impact === 'high' ? '<span class="tag hi">⚡ 영향 큼</span>' : `<span>${IMPACT[i.impact]}</span>·`}<span>${esc(i.category)}</span>·<span>${ago(i.publishedAt)}</span>·<span>${esc(i.source)}</span>${i.related ? `<span>· 같은 소식 ${i.related}건 더</span>` : ''}</div>
          <div class="sum">${esc(i.summary)}</div>
          <a class="orig" href="${safeUrl(i.link)}" target="_blank" rel="noopener" title="${esc(i.title)}">${i.lang === 'ko' ? '🇰🇷' : '🇺🇸'} ${esc(i.title)} ↗</a>
        </li>`).join('') : '<li class="empty">해당하는 기사가 없습니다.</li>'}
      </ul>
    </article>`;
  }).join('');
  bindSparks(root, (s) => { const q = quoteOf(s); return q.symbol && { ...q, label: list.find((h) => h.ticker === s)?.name ?? s }; });
}
$('#sent-filter').addEventListener('click', (e) => {
  const f = e.target.closest('.pill')?.dataset.f; if (!f) return;
  S.filter = f;
  $$('#sent-filter .pill').forEach((b) => b.classList.toggle('active', b.dataset.f === f));
  renderHoldings();
});

// ---------- 기술 분석 ----------
const MA = [['a20', '20일선', 'var(--ma20)'], ['a50', '50일선', 'var(--ma50)'], ['a200', '200일선', 'var(--ma200)']];
function priceChart(sym, rows, q = {}) {
  const w = 600, h = 190, pad = 6;
  const candle = rows.some((r) => r.o != null && r.h != null && r.l != null);
  const vals = rows.flatMap((r) => [r.c, r.a20, r.a50, r.a200, ...(candle ? [r.h, r.l] : [])]).filter((v) => v != null);
  let min = Math.min(...vals), max = Math.max(...vals);
  const m = (max - min) * 0.06 || 1; min -= m; max += m;
  // 봉차트는 막대 폭만큼 양끝 여백이 필요 → 칸 중앙에 배치
  const bw = w / rows.length;
  const X = candle ? (i) => i * bw + bw / 2 : (i) => (i / (rows.length - 1)) * w;
  const Y = (v) => pad + (1 - (v - min) / (max - min)) * (h - pad * 2);
  // 한국식 색: 양봉(종가 ≥ 시가) 빨강, 음봉 파랑 · 심지 = 고가~저가
  const candles = () => rows.map((r, i) => {
    if (r.o == null || r.h == null || r.l == null) return '';
    const up = r.c >= r.o, col = up ? 'var(--up)' : 'var(--down)';
    const x = X(i), yt = Y(Math.max(r.o, r.c)), yb = Y(Math.min(r.o, r.c));
    return `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${Y(r.h).toFixed(1)}" y2="${Y(r.l).toFixed(1)}" stroke="${col}" stroke-width="1" vector-effect="non-scaling-stroke"/><rect x="${(x - bw * 0.36).toFixed(1)}" width="${(bw * 0.72).toFixed(1)}" y="${yt.toFixed(1)}" height="${Math.max(yb - yt, 0.8).toFixed(1)}" fill="${col}"/>`;
  }).join('');
  const path = (k) => {
    let d = '', on = false;
    rows.forEach((r, i) => { if (r[k] == null) { on = false; return; } d += `${on ? 'L' : 'M'}${X(i).toFixed(1)},${Y(r[k]).toFixed(1)}`; on = true; });
    return d;
  };
  const ticks = [0.15, 0.5, 0.85].map((f) => max - (max - min) * f);
  const lab = (v) => fmtPrice({ ...q, price: v, symbol: sym });
  return `<div style="position:relative">
    <svg class="pchart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" data-sym="${esc(sym)}">
      ${ticks.map((v) => `<line x1="0" x2="${w}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--border)" stroke-dasharray="2 4" vector-effect="non-scaling-stroke"/>`).join('')}
      ${candle ? candles() : `<path d="${path('c')}" fill="none" stroke="var(--text)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`}
      ${MA.slice().reverse().map(([k, , col]) => `<path d="${path(k)}" fill="none" stroke="${col}" stroke-width="1.4" stroke-opacity="0.9" vector-effect="non-scaling-stroke"/>`).join('')}
      <line class="xh" x1="0" x2="0" y1="0" y2="${h}" stroke="var(--text-sub)" vector-effect="non-scaling-stroke" visibility="hidden"/>
      <rect width="${w}" height="${h}" fill="transparent"/>
    </svg>
    ${ticks.map((v) => `<span style="position:absolute;right:2px;top:calc(${(Y(v) / h) * 100}% - 15px);font-size:10px;color:var(--text-sub)">${lab(v)}</span>`).join('')}
    <div class="gauge-l"><span>${rows[0].d}</span><span>${rows.at(-1).d}</span></div>
  </div>`;
}
/** 가격 차트 아래 거래량 막대 + 20일 평균선. 장중이면 마지막 막대는 흐리게(집계 중) */
function volChart(rows, live) {
  const w = 600, h = 54, n = rows.length;
  const mx = Math.max(...rows.map((r) => Math.max(r.v, r.va))) || 1;
  const bw = w / n;
  const Y = (v) => h - (v / mx) * (h - 2);
  const avg = rows.map((r, i) => `${i ? 'L' : 'M'}${(i * bw + bw / 2).toFixed(1)},${Y(r.va).toFixed(1)}`).join('');
  return `<svg class="vchart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    ${rows.map((r, i) => {
      const up = i ? r.c >= rows[i - 1].c : true;
      const last = i === n - 1 && live;
      return `<rect x="${(i * bw + bw * 0.12).toFixed(1)}" width="${(bw * 0.76).toFixed(1)}" y="${Y(r.v).toFixed(1)}" height="${(h - Y(r.v)).toFixed(1)}" fill="${up ? 'var(--up)' : 'var(--down)'}" opacity="${last ? 0.3 : 0.55}"/>`;
    }).join('')}
    <path d="${avg}" fill="none" stroke="var(--text-sub)" stroke-width="1.5" stroke-dasharray="3 2" vector-effect="non-scaling-stroke"/>
  </svg>`;
}
/** 상대강도 선: 기준 대비 비율을 기간 시작 = 0%로 맞춤 */
function rsLine(rows) {
  const pts = rows.map((r, i) => [i, r.rs]).filter(([, v]) => v != null);
  if (pts.length < 2) return '';
  const base = pts[0][1];
  const vals = pts.map(([i, v]) => [i, (v / base - 1) * 100]);
  const w = 200, h = 30, n = rows.length - 1;
  const lo = Math.min(0, ...vals.map((p) => p[1])), hi = Math.max(0, ...vals.map((p) => p[1])), sp = hi - lo || 1;
  const Y = (v) => 2 + (1 - (v - lo) / sp) * (h - 4);
  const end = vals.at(-1)[1];
  return `<svg class="mini" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <line x1="0" x2="${w}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--border)" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/>
    <path d="${vals.map(([i, v], k) => `${k ? 'L' : 'M'}${((i / n) * w).toFixed(1)},${Y(v).toFixed(1)}`).join('')}" fill="none" stroke="${end >= 0 ? 'var(--up)' : 'var(--down)'}" stroke-width="2" vector-effect="non-scaling-stroke"/>
  </svg>`;
}
function gauge(v, zones = []) {
  return `<div class="gauge">${zones.map(([a, b, c]) => `<span class="zone" style="left:${a}%;width:${b - a}%;background:${c}"></span>`).join('')}${v != null ? `<span class="mk" style="left:${Math.max(0, Math.min(100, v))}%"></span>` : ''}</div>`;
}
function histBars(vals) {
  const w = 200, h = 30, n = vals.length, mx = Math.max(...vals.map((v) => Math.abs(v ?? 0))) || 1;
  const bw = w / n;
  return `<svg class="mini" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><line x1="0" x2="${w}" y1="${h / 2}" y2="${h / 2}" stroke="var(--border)" vector-effect="non-scaling-stroke"/>${vals.map((v, i) => {
    if (v == null) return '';
    const bh = (Math.abs(v) / mx) * (h / 2 - 1);
    return `<rect x="${(i * bw + bw * 0.15).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" y="${(v > 0 ? h / 2 - bh : h / 2).toFixed(1)}" height="${Math.max(bh, 0.5).toFixed(1)}" fill="${v > 0 ? 'var(--up)' : 'var(--down)'}"/>`;
  }).join('')}</svg>`;
}
function scoreTrack(s) {
  // 12칸: 왼쪽 6칸 = 음수, 오른쪽 6칸 = 양수
  return `<div class="score-track">${Array.from({ length: 12 }, (_, i) => {
    const on = s < 0 ? i >= 6 + s && i < 6 : s > 0 ? i >= 6 && i < 6 + s : false;
    return `<i class="${on ? (s > 0 ? 'on-up' : 'on-dn') : ''}"></i>`;
  }).join('')}</div>`;
}
/** 종목 차트·지표 카드 (차트 탭 · 검색 탭 공용). h = { ticker, name, owned }, q = 시세+tech */
function techCard(h, q, { idPrefix = 't-', extra = '' } = {}) {
  const t = q.tech;
  if (!t?.chart) return `<article class="tcard"><div class="tcard-head"><b>${esc(h.name)}</b></div><p class="empty">지표 데이터 대기 중</p></article>`;
  const rows = t.chart.slice(-S.techRange);
  const maVal = { a20: [t.ma20, t.vsMa20], a50: [t.ma50, t.vsMa50], a200: [t.ma200, t.vsMa200] };
  const rsiC = t.rsi >= 70 ? 'rsi-hot' : t.rsi <= 30 ? 'rsi-cold' : '';
  return `<article class="tcard" id="${idPrefix}${esc(h.ticker)}">
      <div class="tcard-head"><b style="font-size:16px">${esc(h.name)}</b><span class="tag tk">${esc(h.ticker)}</span>${h.owned === false ? '<span class="tag">관심</span>' : h.owned ? '<span class="tag own">보유</span>' : ''}${trendChip(t)}${extra}
        <span class="px num">${fmtPrice(q)} <small class="${cls(q.changePct)}" style="font-size:13px">${arrow(q.changePct)} ${sgn(q.changePct)}</small></span></div>
      <div class="score">추세 점수 ${scoreTrack(t.score)}<b class="num ${t.score > 0 ? 'up' : t.score < 0 ? 'down' : ''}">${t.score > 0 ? '+' : ''}${t.score}</b><span>/ 6</span></div>
      <div class="ma-legend">${t.chart.some((r) => r.o != null) ? '<span><i style="background:var(--up);height:8px;width:6px"></i>양봉 <i style="background:var(--down);height:8px;width:6px;margin-left:4px"></i>음봉</span>' : '<span><i style="background:var(--text);height:2px"></i>종가</span>'}${MA.map(([k, l, col]) => `<span><i style="background:${col}"></i>${l} <b class="num">${maVal[k][0] != null ? fmtPrice({ ...q, price: maVal[k][0] }) : '–'}</b> <span class="num ${cls(maVal[k][1])}">${maVal[k][1] != null ? `(${sgn(maVal[k][1], 1)})` : ''}</span></span>`).join('')}</div>
      ${priceChart(h.ticker, rows, q)}
      <div class="vol-head"><span>거래량</span><span><i class="vk up"></i>상승일 <i class="vk down"></i>하락일 <i class="vk avg"></i>20일 평균${q.marketState === 'REGULAR' ? ' · 오늘 막대는 집계 중' : ''}</span></div>
      ${volChart(rows, q.marketState === 'REGULAR' || /^PRE/.test(q.marketState ?? ''))}
      <div class="ind-row">
        <div class="ind"><div class="ind-l"><span>RSI (14)</span><span>${t.rsi >= 70 ? '과매수' : t.rsi <= 30 ? '과매도' : '중립'}</span></div>
          <div class="ind-v num ${rsiC}">${t.rsi?.toFixed(1) ?? '–'}</div>
          ${gauge(t.rsi, [[0, 30, 'color-mix(in srgb, var(--down) 35%, transparent)'], [70, 100, 'color-mix(in srgb, var(--up) 35%, transparent)']])}
          <div class="gauge-l"><span>0</span><span>30</span><span>70</span><span>100</span></div></div>
        <div class="ind"><div class="ind-l"><span>52주 위치</span><span>고점 대비 <b class="num ${cls(t.offHigh)}">${sgn(t.offHigh, 1)}</b></span></div>
          <div class="ind-v num">${t.pos52 ?? '–'}%</div>
          ${gauge(t.pos52)}
          <div class="gauge-l"><span>${fmtPrice({ ...q, price: t.low52 })}</span><span>${fmtPrice({ ...q, price: t.high52 })}</span></div></div>
        <div class="ind"><div class="ind-l"><span>MACD 히스토그램</span><span>최근 60일</span></div>
          <div class="ind-v num ${cls(t.macd.hist)}">${t.macd.hist > 0 ? '+' : ''}${t.macd.hist}</div>
          ${histBars(t.histSeries ?? [])}</div>
        <div class="ind"><div class="ind-l"><span>평균 변동폭 ATR(14)</span><span>오늘 ${t.moveVsAtr != null ? `<b class="num">${t.moveVsAtr.toFixed(1)}배</b>` : '–'}</span></div>
          <div class="ind-v num">±${t.atrPct?.toFixed(1) ?? '–'}%<small class="hint"> / 일</small></div>
          ${gauge(t.moveVsAtr != null ? Math.min(t.moveVsAtr, 3) / 3 * 100 : null, [[66.6, 100, 'color-mix(in srgb, var(--warn) 40%, transparent)']])}
          <div class="gauge-l"><span>0배</span><span>평소</span><span>2배↑ 알림</span></div></div>
        <div class="ind"><div class="ind-l"><span>상대강도 · ${esc(t.rs?.name ?? '기준')}</span><span>3개월</span></div>
          <div class="ind-v num ${cls(t.rs?.rs3m)}">${t.rs ? `${sgn(t.rs.rs3m, 1)}p` : '–'}</div>
          ${rsLine(rows)}
          <div class="gauge-l"><span>1개월 <b class="${cls(t.rs?.rs1m)}">${sgn(t.rs?.rs1m, 1)}p</b></span><span>S&amp;P500 대비 <b class="${cls(t.rsSpx?.rs3m)}">${sgn(t.rsSpx?.rs3m, 1)}p</b></span></div></div>
        <div class="ind"><div class="ind-l"><span>매수/매도 거래량비</span><span>20일</span></div>
          <div class="ind-v num ${t.upDownVol > 1.1 ? 'up' : t.upDownVol < 0.9 ? 'down' : ''}">${t.upDownVol?.toFixed(2) ?? '–'}</div>
          ${gauge(t.upDownVol != null ? Math.min(t.upDownVol, 2) / 2 * 100 : null, [[0, 45, 'color-mix(in srgb, var(--down) 30%, transparent)'], [55, 100, 'color-mix(in srgb, var(--up) 30%, transparent)']])}
          <div class="gauge-l"><span>매도 우위</span><span>1.0</span><span>매수 우위</span></div></div>
      </div>
      <div class="signals">${t.signals.length ? t.signals.map((s) => `<span class="signal ${s.type}">${s.type === 'pos' ? '▲' : s.type === 'neg' ? '▼' : '●'} ${esc(s.text)}</span>`).join('') : '<span class="signal none">최근 특이 신호 없음</span>'}</div>
    </article>`;
}
function renderTech() {
  const root = $('#tech-cards');
  // 로컬 서버 연결 시에만 관심종목 제거·보유 표시 버튼 노출
  root.innerHTML = holdingsList().map((h) => techCard(h, quoteOf(h.ticker), { extra: `<span class="wb">${watchButtons(h.ticker, null, { compact: true })}</span>` })).join('');
  bindTechCharts(root, quoteOf);
}
$('#tech-cards').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  watchAction(b.dataset.act, b.dataset.s, b.dataset.v);
});
/** 차트 호버: 날짜별 종가·이평선·거래량 */
function bindTechCharts(root, getQ) {
  root.querySelectorAll('svg.pchart').forEach((svg) => {
    const q = getQ(svg.dataset.sym);
    const rows = q.tech.chart.slice(-S.techRange);
    const xh = svg.querySelector('.xh');
    svg.addEventListener('mousemove', (e) => {
      const r = svg.getBoundingClientRect();
      const candle = rows.some((p) => p.o != null);
      const fx = (e.clientX - r.left) / r.width;
      const i = Math.max(0, Math.min(rows.length - 1, candle ? Math.floor(fx * rows.length) : Math.round(fx * (rows.length - 1))));
      const x = candle ? (i + 0.5) * (600 / rows.length) : (i / (rows.length - 1)) * 600;
      xh.setAttribute('x1', x); xh.setAttribute('x2', x); xh.setAttribute('visibility', 'visible');
      const p = rows[i];
      const fp = (v) => fmtPrice({ ...q, price: v });
      showTip(e, `<b>${p.d}</b>${p.o != null ? `시가 <span class="num">${fp(p.o)}</span> · 고가 <span class="num up">${fp(p.h)}</span><br>저가 <span class="num down">${fp(p.l)}</span> · ` : ''}종가 <b style="display:inline" class="num">${fp(p.c)}</b>${p.o != null ? ` <span class="num ${cls(p.c - p.o)}">(${p.c >= p.o ? '양봉' : '음봉'})</span>` : ''}${MA.map(([k, l, col]) => p[k] != null ? `<br><span style="color:${col}">━</span> ${l} <span class="num">${fmtPrice({ ...q, price: p[k] })}</span>` : '').join('')}${p.v ? `<br>거래량 <span class="num">${fmtVol(p.v)}</span> <span class="hint">(평균의 ${(p.v / (p.va || p.v)).toFixed(1)}배)</span>` : ''}`);
    });
    svg.addEventListener('mouseleave', () => { xh.setAttribute('visibility', 'hidden'); hideTip(); });
  });
}
$('#tech-range').addEventListener('click', (e) => {
  const r = e.target.closest('.pill')?.dataset.r; if (!r) return;
  S.techRange = +r; $$('#tech-range .pill').forEach((b) => b.classList.toggle('active', b.dataset.r === r)); renderTech(); renderSearch();
});

const SCAN_COLS = [['label', '이름'], ['score', '추세'], ['changePct', '일간'], ['vsMa20', '20일선 대비'], ['vsMa50', '50일선 대비'], ['vsMa200', '200일선 대비'], ['rsi', 'RSI'], ['pos52', '52주 위치']];
function renderScan() {
  const g = S.scan.group;
  const groups = g === 'all' ? ['overview', 'usSectors', 'krSectors', 'themes'] : [g];
  const flag = { overview: '', usSectors: '🇺🇸 ', krSectors: '🇰🇷 ', themes: '🧭 ' };
  const rows = groups.flatMap((k) => (S.market?.[k] ?? []).filter((x) => x.tech).map((x) => ({ x, k, v: { label: x.label, changePct: x.changePct, ...x.tech } })));
  const { key, asc } = S.scan;
  rows.sort((a, b) => {
    const A = a.v[key], B = b.v[key];
    if (key === 'label') return asc ? A.localeCompare(B) : B.localeCompare(A);
    return (A == null) - (B == null) || (asc ? A - B : B - A);
  });
  const pc = (v) => `<span class="${cls(v)}">${sgn(v, 1)}</span>`;
  $('#scan-table').innerHTML = `<thead><tr>${SCAN_COLS.map(([k, l]) => `<th data-k="${k}" class="${k === key ? 'sorted' + (asc ? ' asc' : '') : ''}">${l}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(({ x, k, v }) => `<tr>
      <td>${flag[k]}${esc(x.label)}<small>${esc(x.symbol.replace('.KS', ''))}</small></td>
      <td>${trendChip(v)} <small class="num">${v.score > 0 ? '+' : ''}${v.score}</small></td>
      <td>${pc(v.changePct)}</td><td>${pc(v.vsMa20)}</td><td>${pc(v.vsMa50)}</td><td>${v.vsMa200 == null ? '<span class="hint">–</span>' : pc(v.vsMa200)}</td>
      <td class="${v.rsi >= 70 ? 'rsi-hot' : v.rsi <= 30 ? 'rsi-cold' : ''}">${v.rsi?.toFixed(0) ?? '–'}</td>
      <td><span class="bar52"><i style="left:${v.pos52 ?? 0}%"></i></span>${v.pos52 ?? '–'}%</td>
    </tr>`).join('')}</tbody>`;
}
$('#scan-table').addEventListener('click', (e) => {
  const k = e.target.closest('th')?.dataset.k; if (!k) return;
  S.scan.asc = S.scan.key === k ? !S.scan.asc : k === 'label';
  S.scan.key = k; renderScan();
});
$('#scan-group').addEventListener('click', (e) => {
  const g = e.target.closest('.pill')?.dataset.g; if (!g) return;
  S.scan.group = g; $$('#scan-group .pill').forEach((b) => b.classList.toggle('active', b.dataset.g === g)); renderScan();
});

// ---------- 뉴스 피드 ----------
function feedItems() {
  const hold = allHoldingItems().map((i) => ({ ...i, scope: i.ticker, label: i.ticker }));
  const inds = (S.meta?.industries ?? []).flatMap((ind) => (S.news?.industries?.[ind.id] ?? []).map((h) => ({ ...h, scope: 'ind', label: ind.name, sentiment: null })));
  return [...hold, ...inds].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}
function renderFeedScope() {
  const all = feedItems();
  const cnt = (f) => all.filter(f).length;
  const scopes = [['all', '전체', cnt(() => true)], ...holdingsList().map((h) => [h.ticker, h.ticker, cnt((i) => i.scope === h.ticker)]), ['ind', '🏭 산업', cnt((i) => i.scope === 'ind')]];
  $('#feed-scope').innerHTML = scopes.map(([k, l, n]) => `<button class="pill ${S.feed.scope === k ? 'active' : ''}" data-k="${k}">${esc(l)}<span class="cnt">${n}</span></button>`).join('');
}
function renderFeed() {
  const f = S.feed;
  const since = Date.now() - f.days * 86400e3;
  const kw = f.kw.toLowerCase();
  const list = feedItems().filter((i) =>
    Date.parse(i.publishedAt) >= since &&
    (f.scope === 'all' || i.scope === f.scope) &&
    (f.sent === 'all' || i.sentiment === f.sent) &&
    (!kw || `${i.title} ${i.summary ?? ''} ${i.label}`.toLowerCase().includes(kw))
  ).slice(0, 150);
  $('#feed-count').textContent = `${list.length}건`;
  $('#feed-grid').innerHTML = list.length ? list.map((i) => `
    <a class="news-card ${i.sentiment ?? ''}" href="${safeUrl(i.link)}" target="_blank" rel="noopener">
      <div class="card-meta">
        <span class="tag tk">${esc(i.label)}</span>
        ${i.sentiment ? `<span class="badge ${i.sentiment}">${SENT[i.sentiment]}</span>` : ''}
        ${i.impact === 'high' ? '<span class="tag hi">⚡</span>' : ''}
        <span class="card-time">${ago(i.publishedAt)}</span>
      </div>
      <div class="card-title">${esc(i.summary || i.title)}</div>
      ${i.summary ? `<div class="card-orig">${i.lang === 'ko' ? '🇰🇷' : '🇺🇸'} ${esc(i.title)}</div>` : ''}
      <div class="card-foot"><span class="tag">${esc(i.source)}</span>${i.category ? `<span>${esc(i.category)}</span>` : ''}${i.related ? `<span>· 같은 소식 ${i.related}건 더</span>` : ''}</div>
    </a>`).join('') : '<p class="empty" style="grid-column:1/-1">🔍 조건에 맞는 기사가 없습니다.</p>';
}
$('#feed-scope').addEventListener('click', (e) => { const k = e.target.closest('.pill')?.dataset.k; if (!k) return; S.feed.scope = k; renderFeedScope(); renderFeed(); });
$('#feed-sent').addEventListener('click', (e) => {
  const s = e.target.closest('.pill')?.dataset.s; if (!s) return; S.feed.sent = s;
  $$('#feed-sent .pill').forEach((b) => b.classList.toggle('active', b.dataset.s === s)); renderFeed();
});
$('#feed-days').addEventListener('click', (e) => {
  const d = e.target.closest('.date-tab')?.dataset.d; if (!d) return; S.feed.days = +d;
  $$('#feed-days .date-tab').forEach((b) => b.classList.toggle('active', b.dataset.d === d)); renderFeed();
});
let kwT;
$('#kw').addEventListener('input', (e) => { clearTimeout(kwT); kwT = setTimeout(() => { S.feed.kw = e.target.value.trim(); renderFeed(); }, 200); });

// ---------- 섹터 히트맵 (diverging: 파랑 ← 회색 → 빨강) ----------
const heatK = (p) => (p === 'changePct' ? 1 : p === 'weekPct' ? 2 : 4); // 기간이 길수록 구간 폭 확대
function heatFill(v, period) {
  if (v == null) return ['var(--neutral-fill)', 'var(--on-weak)'];
  const a = Math.abs(v) / heatK(period);
  if (a < 0.3) return ['var(--neutral-fill)', 'var(--on-weak)'];
  const step = a < 1.5 ? 1 : a < 3 ? 2 : 3;
  return [`var(--${v > 0 ? 'up' : 'dn'}-${step})`, step >= 2 ? 'var(--on-strong)' : 'var(--on-weak)'];
}
function renderHeat() {
  const p = S.heat;
  const draw = (sel, list = []) => {
    const root = $(sel);
    root.innerHTML = list.map((x, i) => {
      const [bg, fg] = heatFill(x[p], p);
      return `<div class="cell" style="background:${bg};color:${fg}" data-i="${i}"><div class="n">${esc(x.label)}</div><div class="s">${esc(x.symbol)}</div><div class="v num">${sgn(x[p])}</div></div>`;
    }).join('');
    root.querySelectorAll('.cell').forEach((el) => {
      const x = list[+el.dataset.i];
      el.addEventListener('mousemove', (e) => showTip(e, `<b>${esc(x.label)}</b>${esc(x.name)} (${esc(x.symbol)})<br>현재가 <span class="num">${fmtPrice(x)}</span><br>일간 <span class="${cls(x.changePct)}">${sgn(x.changePct)}</span> · 주간 <span class="${cls(x.weekPct)}">${sgn(x.weekPct)}</span> · 월간 <span class="${cls(x.monthPct)}">${sgn(x.monthPct)}</span>`));
      el.addEventListener('mouseleave', hideTip);
    });
  };
  draw('#heat-us', S.market?.usSectors);
  draw('#heat-kr', S.market?.krSectors);
  draw('#heat-theme', S.market?.themes);
  const k = heatK(p), t = (x) => `${+(x * k).toFixed(1)}%`;
  $('#heat-legend').innerHTML = `<span class="lbl">하락</span><i style="background:var(--dn-3)"></i><i style="background:var(--dn-2)"></i><i style="background:var(--dn-1)"></i><i style="background:var(--neutral-fill)"></i><i style="background:var(--up-1)"></i><i style="background:var(--up-2)"></i><i style="background:var(--up-3)"></i><span class="lbl">상승</span><span>±${t(0.3)} / ±${t(1.5)} / ±${t(3)}</span>`;
}
$('#heat-period').addEventListener('click', (e) => {
  const v = e.target.closest('.pill')?.dataset.p; if (!v) return;
  S.heat = v; $$('#heat-period .pill').forEach((b) => b.classList.toggle('active', b.dataset.p === v)); renderHeat();
});
function renderTiles() {
  const list = S.market?.overview ?? [];
  const root = $('#tiles');
  root.innerHTML = list.map((x) => `<div class="tile">
      <div class="label">${esc(x.label)}</div>
      <div class="val num">${fmtPrice(x)}</div>
      <div class="chg"><span class="${cls(x.changePct)}">${arrow(x.changePct)} ${sgn(x.changePct)}</span> <span class="hint">· 주간 <span class="${cls(x.weekPct)}">${sgn(x.weekPct)}</span></span></div>
      ${sparkline(x)}
    </div>`).join('');
  bindSparks(root, (s) => list.find((x) => x.symbol === s));
}

// ---------- 관심 산업 ----------
function renderIndustries() {
  const themes = S.market?.themes ?? [];
  const etfTag = (x, prefix = '') => x ? `<span class="chg-pill"><span>${esc(prefix || x.symbol)}</span><b class="${cls(x.changePct)}">${sgn(x.changePct)}</b> <span style="margin-left:4px">주간</span><b class="${cls(x.weekPct)}">${sgn(x.weekPct)}</b></span>` : '';
  $('#industry-cards').innerHTML = (S.meta?.industries ?? []).map((ind) => {
    const d = S.news?.industryDigest?.[ind.id];
    const etf = themes.find((x) => x.symbol === ind.etf);
    const kr = ind.krEtf && themes.find((x) => x.symbol === ind.krEtf);
    const heads = S.news?.industries?.[ind.id] ?? [];
    return `<article class="icard" id="i-${ind.id}">
      <div class="icard-top"><h3>${ind.recommended ? '⭐ ' : ''}${esc(ind.name)}</h3>${d ? `<span class="badge ${d.tone}">${SENT[d.tone]}</span>` : ''}</div>
      ${ind.recommended ? `<div class="reco">추천 이유 · ${esc(ind.recommended)}</div>` : ''}
      <div class="etfs">${etfTag(etf)}${etfTag(kr, kr ? '🇰🇷 ' + kr.label : '')}</div>
      ${d ? `<div class="ihead">${esc(d.headline)}</div><ul class="points">${d.points.map((p) => `<li>${esc(p.text)}${p.link ? `<a href="${safeUrl(p.link)}" target="_blank" rel="noopener">${esc(p.source || '원문')} ↗</a>` : ''}</li>`).join('')}</ul>` : '<p class="empty">요약 대기 중</p>'}
      ${heads.length ? `<details><summary>최근 헤드라인 ${heads.length}건</summary><ul>${heads.map((h) => `<li><a href="${safeUrl(h.link)}" target="_blank" rel="noopener">${esc(h.title)}</a> · ${esc(h.source)} · ${ago(h.publishedAt)}</li>`).join('')}</ul></details>` : ''}
    </article>`;
  }).join('');
}

// ---------- 브리핑 ----------
function renderBriefing() {
  const list = S.briefs;
  const tabs = $('#brief-tabs'), body = $('#brief-body'), hist = $('#brief-history');
  if (!list.length) { body.innerHTML = '<p class="empty">아직 생성된 브리핑이 없습니다.</p>'; tabs.innerHTML = ''; hist.style.display = 'none'; return; }
  const types = TYPE_ORDER.filter((t) => list.some((b) => b.type === t));
  S.briefType ??= list[0].type;
  tabs.innerHTML = types.map((t) => `<button class="pill ${t === S.briefType ? 'active' : ''}" data-t="${t}">${esc(list.find((b) => b.type === t).typeName)}</button>`).join('');
  const ofType = list.filter((b) => b.type === S.briefType);
  hist.style.display = ofType.length > 1 ? '' : 'none';
  hist.innerHTML = ofType.map((b, i) => `<option value="${esc(b.id)}">${b.date}${i === 0 ? ' (최신)' : ''}</option>`).join('');
  const sel = ofType.find((b) => b.id === hist.dataset.sel) ?? ofType[0];
  hist.value = sel.id;
  const names = Object.fromEntries((S.meta?.industries ?? []).map((i) => [i.id, i.name]));
  const hname = Object.fromEntries(holdingsList().map((h) => [h.ticker, h.name]));
  body.innerHTML = `
    <div class="brief-meta">${esc(sel.typeName)} · ${sel.date} · 생성 ${kstTime(sel.createdAt)}</div>
    <div class="brief-title">${esc(sel.title)}</div>
    <p class="brief-summary">${esc(sel.summary)}</p>
    <div class="brief-grid">
      <div class="brief-box"><h4>💼 ${S.member ? esc(S.member) + '님 종목' : '내 종목'}</h4><div class="brief-hold">${sel.holdings.some((h) => isTracked(h.ticker)) ? '' : '<p class="empty">이 브리핑엔 내 종목 코멘트가 없어요 (브리핑 이후 추가한 종목은 다음 브리핑부터 들어가요)</p>'}${sel.holdings.filter((h) => isTracked(h.ticker)).map((h) => `<div class="bh"><div class="bh-l"><span class="badge ${h.signal}">${SENT[h.signal]}</span><b>${esc(h.ticker)}</b><span class="hint">${esc(hname[h.ticker] ?? '')}</span></div><div>${esc(h.comment)}</div></div>`).join('')}</div></div>
      <div class="brief-box"><h4>📊 시장 핵심</h4><ul>${sel.market_points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>
      <div class="brief-box" style="grid-column:1/-1"><h4>🏭 관심 산업</h4><ul>${sel.industries.map((i) => `<li><b>${esc(names[i.id] ?? i.id)}</b> — ${esc(i.comment)}</li>`).join('')}</ul></div>
    </div>
    ${sel.watch?.length ? `<div class="watch-box"><b>👀 체크포인트</b><ul>${sel.watch.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}`;
}
$('#brief-tabs').addEventListener('click', (e) => { const t = e.target.closest('.pill')?.dataset.t; if (!t) return; S.briefType = t; $('#brief-history').dataset.sel = ''; renderBriefing(); });
$('#brief-history').addEventListener('change', (e) => { e.target.dataset.sel = e.target.value; renderBriefing(); });

// ---------- 푸터 ----------
function renderFooter() {
  const u = S.meta?.usage ?? {};
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 7);
  const m = u[month];
  $('#footer').innerHTML = `시세 Yahoo Finance · 뉴스 Google News · 분석 Claude (${esc(S.meta?.model ?? '')})${m ? ` · 이번 달 API ${m.calls}회 / 약 $${m.usd.toFixed(2)}` : ''}<br>투자 판단의 참고 자료이며, 자동 분류에는 오류가 있을 수 있습니다.`;
}

// ---------- 테마 ----------
document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'dark';
// 앱 상단 상태바 색을 테마에 맞춤
const syncThemeColor = () => document.querySelector('meta[name=theme-color]')?.setAttribute('content', document.documentElement.dataset.theme === 'light' ? '#ffffff' : '#0d1117');
syncThemeColor();
$('#theme-toggle').addEventListener('click', () => {
  const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t; localStorage.setItem('theme', t); syncThemeColor();
});

// ---------- (프로젝트) 투자자 분석 ----------
// 조 편성: 정해지면 members에 이름만 넣으면 돼요 (예: ['조경원', '윤혜주', '강예지'])
const INV_TEAMS = { druck: [], minervini: [], livermore: [] };
// 스킬 상태: 'plan'(분석 중) → 'draft'(초안) → 'live'(사이트 적용)
const INV_STATUS = { druck: 'plan', minervini: 'plan', livermore: 'plan' };
const INV_STATUS_LABEL = { plan: '🔍 패턴 분석 중', draft: '🛠 스킬 초안', live: '✅ 사이트 적용' };

// 자동 체크: true / false / null(데이터 없음). t = 지표, q = 시세
const ma200Rising = (t) => { const c = t.chart ?? []; const a = c.at(-1)?.a200, b = c.at(-22)?.a200; return a != null && b != null ? a > b : null; };
const gt = (a, b) => (a == null || b == null ? null : a > b);
const INVESTORS = {
  druck: {
    view: 'inv-druck', icon: '🌍', name: '스탠리 드러켄밀러', en: 'Stanley Druckenmiller', color: '#4a6cf7',
    style: '매크로 · 유동성 · 집중 투자', horizon: '수개월 ~ 2년',
    bio: '듀케인 캐피털 설립(1981), 소로스 퀀텀펀드 운용(1988~2000). 1992년 영국 파운드화 공매도로 유명하며, 약 30년간 손실 연도 없이 운용한 것으로 알려져 있어요.',
    patterns: [
      ['금리·유동성이 먼저', '주가를 움직이는 가장 큰 힘은 실적보다 중앙은행 정책과 시중 유동성이라고 봐요.'],
      ['18~24개월 뒤를 본다', '지금 상황이 아니라 1~2년 뒤 경제·산업 그림을 먼저 그리고 종목을 고릅니다.'],
      ['확신이 크면 크게', '분산보다 집중. 근거가 맞아떨어지는 소수의 아이디어에 비중을 크게 싣습니다.'],
      ['틀리면 바로 나온다', '처음 판단이 틀렸다는 신호가 오면 손실이 작을 때 빠르게 정리해요.'],
      ['주도 산업에 올라탄다', '유동성이 흘러가는 산업·테마의 1등 종목에 집중합니다.'],
    ],
    checks: [
      ['장기 추세 상승 (200일선 위)', (t) => gt(t.vsMa200, 0)],
      ['S&P 500보다 3개월 강함', (t) => gt(t.rsSpx?.rs3m, 0)],
      ['업종 ETF보다 3개월 강함 (주도주)', (t) => gt(t.rs?.rs3m, 0)],
      ['모멘텀 살아 있음 (MACD 히스토그램 > 0)', (t) => gt(t.macd?.hist, 0)],
    ],
    manual: ['연준 금리 방향 · 유동성 판단', '1~2년 뒤 산업 시나리오', '확신도에 따른 비중'],
  },
  minervini: {
    view: 'inv-minervini', icon: '📈', name: '마크 미너비니', en: 'Mark Minervini', color: '#e5534b',
    style: '성장주 모멘텀 · 추세 템플릿 · VCP', horizon: '수주 ~ 수개월',
    bio: '1997년 미국 투자 챔피언십 우승(연 155%). 『Trade Like a Stock Market Wizard』 저자로, SEPA 전략과 추세 템플릿(Trend Template)으로 알려져 있어요.',
    patterns: [
      ['2단계(상승 국면)만 산다', '바닥 다지기·고점·하락 국면은 피하고, 이동평균이 정배열된 상승 국면에서만 매수해요.'],
      ['추세 템플릿 8개 조건', '현재가 > 50·150·200일선, 200일선 우상향, 52주 고점 근처 등 기계적 조건으로 거릅니다.'],
      ['VCP (변동성 수축 패턴)', '조정 폭이 점점 줄어들며(예: -25% → -12% → -6%) 거래량이 마르다가 돌파할 때 매수해요.'],
      ['손절은 최대 7~8%', '손실은 짧게, 수익은 길게. 손절선은 매수 전에 미리 정해 둡니다.'],
      ['실적이 받쳐 주는 종목', '매출·이익 성장 가속, 업종 내 상대강도 상위 종목에 집중해요.'],
    ],
    checks: [
      ['현재가 > 50일선', (t) => gt(t.vsMa50, 0)],
      ['현재가 > 200일선', (t) => gt(t.vsMa200, 0)],
      ['50일선 > 200일선 (정배열)', (t) => gt(t.ma50, t.ma200)],
      ['200일선이 1개월 전보다 높음', (t) => ma200Rising(t)],
      ['52주 저점보다 30% 이상 위', (t, q) => (q.price != null && t.low52 ? q.price / t.low52 - 1 >= 0.3 : null)],
      ['52주 고점에서 25% 이내', (t) => (t.offHigh == null ? null : t.offHigh >= -25)],
      ['S&P 500보다 3개월 강함 (상대강도)', (t) => gt(t.rsSpx?.rs3m, 0)],
    ],
    manual: ['150일선 조건 (현재 사이트 미계산)', 'VCP 수축 패턴 확인', '매출·이익 성장 가속'],
  },
  livermore: {
    view: 'inv-livermore', icon: '🎩', name: '제시 리버모어', en: 'Jesse Livermore', color: '#d29922',
    style: '추세 추종 · 피벗 돌파 · 피라미딩', horizon: '수주 ~ 수개월',
    bio: '1877~1940. 1907년·1929년 대폭락 때 공매도로 큰돈을 번 전설적 트레이더. 『어느 주식투자자의 회상』의 실제 모델이며 『How to Trade in Stocks』(1940)를 남겼어요.',
    patterns: [
      ['최소 저항선을 따라간다', '가격이 가장 쉽게 움직이는 방향(추세)에 맞서지 않고 같은 방향으로 베팅해요.'],
      ['피벗 포인트 돌파', '오래 막혀 있던 핵심 가격대(신고가 등)를 거래량과 함께 뚫을 때 들어갑니다.'],
      ['피라미딩', '첫 매수가 수익일 때만 추가 매수. 손실 중인 포지션에 물타기는 하지 않아요.'],
      ['손실은 10% 안에서 끊는다', '예상과 다르게 움직이면 이유를 따지지 않고 먼저 정리합니다.'],
      ['기다림이 돈을 번다', '큰 추세가 끝날 때까지 앉아서 버티는 것, 그리고 신호가 없을 땐 쉬는 것을 강조해요.'],
    ],
    checks: [
      ['52주 신고가 부근 (피벗 돌파 후보)', (t) => (t.offHigh == null ? null : t.offHigh >= -5)],
      ['추세가 위쪽 (추세 점수 +2 이상)', (t) => (t.score == null ? null : t.score >= 2)],
      ['상승일 거래량이 하락일보다 많음', (t) => gt(t.upDownVol, 1)],
      ['오늘 거래량이 평소의 1.5배 이상', (t) => (t.volRatio == null ? null : t.volRatio >= 1.5)],
    ],
    manual: ['피벗 가격대 직접 표시', '시장 전체 방향 (주도주가 함께 움직이는지)', '피라미딩 추가 매수 시점'],
  },
};
const INV_KEYS = Object.keys(INVESTORS);
const invMark = (v) => (v === true ? '<span class="ck ok">✔</span>' : v === false ? '<span class="ck no">✕</span>' : '<span class="ck na">–</span>');
const invTeam = (k) => (INV_TEAMS[k].length ? INV_TEAMS[k].map((n) => `<span class="tag">${esc(n)}</span>`).join(' ') : '<span class="hint">조 편성 전</span>');

function invEval(k) {
  const inv = INVESTORS[k];
  return holdingsList().map((h) => {
    const q = quoteOf(h.ticker), t = q.tech;
    const res = t ? inv.checks.map(([, f]) => { try { return f(t, q); } catch { return null; } }) : inv.checks.map(() => null);
    const known = res.filter((v) => v != null).length, pass = res.filter((v) => v === true).length;
    return { h, q, res, known, pass, ratio: known ? pass / known : -1 };
  }).sort((a, b) => b.ratio - a.ratio || b.pass - a.pass);
}

function renderInvestors() {
  const root = $('#view-inv'); if (!root) return;
  const rate = (S.market?.overview ?? []).find((x) => /10년/.test(x.label ?? ''));
  root.innerHTML = `
    <article class="panel inv-hero">
      <div class="inv-kicker">TEAM PROJECT</div>
      <h2>전설적 투자자 3인의 투자 패턴을 <b>스킬</b>로 만들어, 우리 종목 분석에 적용해요</h2>
      <p class="hint">조별로 투자자 한 명씩 맡아 매수·매도 원칙을 분석하고 → Claude 스킬(체크리스트)로 만든 뒤 → 이 탭에서 팀원들의 관심종목에 자동으로 적용합니다.</p>
      <div class="inv-flow">${[['1', '조 편성', '투자자별 담당 조'], ['2', '패턴 분석', '저서·인터뷰·실제 매매'], ['3', '스킬 제작', '체크리스트 · 판단 규칙'], ['4', '사이트 적용', '종목별 자동 점검']].map(([n, a, b]) => `<div class="step"><i>${n}</i><b>${a}</b><span>${b}</span></div>`).join('<span class="arr">→</span>')}</div>
    </article>
    <div class="inv-cards">${INV_KEYS.map((k) => { const v = INVESTORS[k]; return `
      <a class="panel inv-card" href="#${v.view}" style="--ic:${v.color}">
        <div class="inv-ic">${v.icon}</div>
        <div class="inv-nm"><b>${v.name}</b><small>${v.en}</small></div>
        <div class="inv-style">${v.style}</div>
        <div class="inv-row"><span>담당 조</span><div>${invTeam(k)}</div></div>
        <div class="inv-row"><span>스킬</span><div>${INV_STATUS_LABEL[INV_STATUS[k]]}</div></div>
        <div class="inv-go">패턴 · 체크리스트 보기 →</div>
      </a>`; }).join('')}</div>
    <div class="inv-2col">
      <article class="panel"><div class="panel-head"><h2>⚖️ 세 투자자 한눈에 비교</h2></div>
        <table class="inv-cmp"><thead><tr><th></th>${INV_KEYS.map((k) => `<th style="color:${INVESTORS[k].color}">${INVESTORS[k].name}</th>`).join('')}</tr></thead><tbody>
          <tr><th>스타일</th>${INV_KEYS.map((k) => `<td>${INVESTORS[k].style}</td>`).join('')}</tr>
          <tr><th>보유 기간</th>${INV_KEYS.map((k) => `<td>${INVESTORS[k].horizon}</td>`).join('')}</tr>
          <tr><th>먼저 보는 것</th><td>금리 · 유동성 · 산업 사이클</td><td>이동평균 정배열 · 실적 성장</td><td>추세 방향 · 신고가 돌파</td></tr>
          <tr><th>손절</th><td>판단이 틀리면 즉시</td><td>최대 7~8%</td><td>약 10%</td></tr>
          <tr><th>자동 점검 항목</th>${INV_KEYS.map((k) => `<td>${INVESTORS[k].checks.length}개</td>`).join('')}</tr>
        </tbody></table>
        ${rate ? `<p class="hint" style="margin-top:10px">🌐 오늘의 매크로 참고 · ${esc(rate.label)} <b class="num">${(+rate.price).toFixed(2)}%</b> <span class="${cls(rate.changePct)}">${arrow(rate.changePct)} ${sgn(rate.changePct)}</span> (드러켄밀러 조 분석용)</p>` : ''}
      </article>
      <article class="panel"><div class="panel-head"><h2>🧩 조별 스킬 산출물 양식</h2></div>
        <ol class="inv-tpl">
          <li><b>투자 철학 한 줄</b> — 이 사람은 무엇으로 돈을 버는가</li>
          <li><b>매수 조건</b> — 언제 사는가 (숫자로 표현할 수 있게)</li>
          <li><b>매도 · 손절 조건</b> — 언제 파는가, 얼마나 잃으면 끊는가</li>
          <li><b>비중 조절</b> — 얼마나 사고, 언제 늘리는가</li>
          <li><b>종목 체크리스트</b> — ① 사이트 데이터로 자동 확인 ② 사람이 판단</li>
          <li><b>실제 사례 2~3개</b> — 대표 매매와 그때 조건이 어땠는지</li>
        </ol>
        <p class="hint">⑤번 중 ①은 이 사이트에 그대로 들어가 팀원 종목을 자동 점검해요. 지금 각 투자자 화면의 체크리스트는 <b>조 분석 전 임시 초안</b>이에요.</p>
      </article>
    </div>
    <p class="hint inv-disc">※ 교육·연구용 팀 프로젝트입니다. 체크리스트 결과는 매수·매도 추천이 아니에요.</p>`;

  for (const k of INV_KEYS) {
    const v = INVESTORS[k], el = $(`#view-${v.view}`); if (!el) continue;
    const rows = invEval(k);
    el.innerHTML = `
      <article class="panel inv-head" style="--ic:${v.color}">
        <div class="inv-ic">${v.icon}</div>
        <div class="inv-hd">
          <div class="inv-nm"><b>${v.name}</b><small>${v.en}</small><span class="badge neutral">${INV_STATUS_LABEL[INV_STATUS[k]]}</span></div>
          <div class="inv-style">${v.style} · 보유 기간 ${v.horizon}</div>
          <p>${v.bio}</p>
          <div class="inv-row"><span>담당 조</span><div>${invTeam(k)}</div></div>
        </div>
      </article>
      <div class="inv-2col">
        <article class="panel"><div class="panel-head"><h2>🧠 핵심 투자 패턴</h2><span class="hint">조 분석으로 보완 예정</span></div>
          <ol class="inv-pat">${v.patterns.map(([a, b]) => `<li><b>${a}</b><span>${b}</span></li>`).join('')}</ol></article>
        <article class="panel"><div class="panel-head"><h2>✅ 스킬 체크리스트 (초안)</h2></div>
          <h4 class="sub-h">🤖 사이트 데이터로 자동 확인</h4>
          <ul class="inv-ck">${v.checks.map(([l]) => `<li>${l}</li>`).join('')}</ul>
          <h4 class="sub-h">🙋 조에서 판단할 항목</h4>
          <ul class="inv-ck man">${v.manual.map((l) => `<li>${l}</li>`).join('')}</ul></article>
      </div>
      <article class="panel">
        <div class="panel-head"><h2>🔬 ${esc(S.member ? `${S.member}님 종목` : '분석 중인 종목')}에 적용해 보기</h2><span class="hint">자동 확인 항목 기준 · 통과율 높은 순</span></div>
        ${rows.length ? `<div class="tbl-wrap"><table class="inv-tbl"><thead><tr><th>종목</th>${v.checks.map(([l], i) => `<th title="${esc(l)}">${i + 1}</th>`).join('')}<th>통과</th></tr></thead><tbody>
          ${rows.map((r) => `<tr><td><a href="#tech" data-goto="${esc(r.h.ticker)}"><b>${esc(r.h.name)}</b></a> <span class="tag tk">${esc(r.h.ticker)}</span></td>${r.res.map((v) => `<td>${invMark(v)}</td>`).join('')}
            <td class="num"><b class="${r.known && r.pass / r.known >= 0.75 ? 'up' : ''}">${r.known ? `${r.pass}/${r.known}` : '데이터 대기'}</b></td></tr>`).join('')}
        </tbody></table></div>
        <p class="hint inv-legend">${v.checks.map(([l], i) => `<b>${i + 1}</b> ${l}`).join(' · ')}</p>` : `<p class="empty">${S.member ? '아직 종목이 없어요. 🔎 종목 검색에서 관심종목을 추가해 보세요.' : '맨 위 개요 탭에서 본인 이름을 고르면 내 종목에 적용돼요.'}</p>`}
      </article>
      <p class="hint inv-disc">※ 교육·연구용 팀 프로젝트입니다. 체크리스트 결과는 매수·매도 추천이 아니에요.</p>`;
  }
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('.inv-tbl [data-goto]'); if (!a) return;
  e.preventDefault(); goTo('tech', `t-${a.dataset.goto}`);
});

// ---------- 로드 ----------
function renderAll() {
  renderMemberBar(); renderHeader(); renderHome(); renderUpcoming(); renderCalendar(); renderHoldings(); renderTech(); renderScan(); renderFeedScope(); renderFeed(); renderHeat(); renderTiles(); renderIndustries(); renderBriefing(); renderFooter(); renderSearch(); renderInvestors();
}
async function load() {
  const get = (f) => fetch(`data/${f}?t=${Date.now()}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const prev = S.market?.updatedAt;
  [S.market, S.news, S.briefs, S.meta, S.cal] = await Promise.all([get('market.json'), get('news.json'), get('briefings.json'), get('meta.json'), get('calendar.json')]);
  S.briefs ??= [];
  if (quoteApi()) S.live = await fetch(`${quoteApi()}/members`).then((r) => r.json()).then((j) => (Array.isArray(j.members) ? j : S.live)).catch(() => S.live);
  if (S.member && S.meta?.members && !S.meta.members.some((m) => m.name === S.member)) S.member = null; // 없는 이름이면 선택 해제
  renderAll();
  ensureLookups();
  return prev !== S.market?.updatedAt;
}
$('#btn-refresh').addEventListener('click', async (e) => {
  const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⟳ 불러오는 중…';
  const changed = await load();
  btn.disabled = false; btn.textContent = '⟳ 새로고침';
  toast(changed ? '✅ 새 데이터를 불러왔어요' : '☁ 이미 최신이에요 · 데이터는 GitHub Actions가 하루 8번 자동 갱신합니다');
});
route();
// 로컬 서버(API)가 있으면 실시간 조회·관심종목 기능 활성화. 정적 호스팅에서는 조용히 비활성
const apiReady = fetch('/api/ping').then((r) => r.ok && r.json()).then((j) => { S.api = !!j?.ok; }).catch(() => {});
// 주소에 ?s=NVDA 또는 ?q=키워드 → 검색 탭에서 바로 열기 (즐겨찾기·공유용)
Promise.all([apiReady, load()]).then(() => {
  const sp = new URLSearchParams(location.search);
  if (sp.get('s')) pickSymbol(sp.get('s').toUpperCase());
  else if (sp.get('q')) { location.hash = 'search'; pickKeyword(sp.get('q')); }
  else renderSearch();
  renderTech(); // API 연결 여부가 정해진 뒤 버튼 반영
  if (S.pending) pollPending(); // 앱을 닫았다 열어도 진행 중이던 요청을 이어서 확인
  if (!S.member && membersList().length) $('#member-bar .mpick')?.classList.add('open'); // 처음 방문: 이름 선택 유도
});
setInterval(load, 10 * 60 * 1000);

// ---------- 새 버전 자동 적용 ----------
// 앱·탭을 계속 열어 두면 예전 코드가 그대로 돌아요. 배포 때 만든 지문(version.txt)이 바뀌면 스스로 새로고침
// 이 페이지가 불러온 버전 = <script src="app.js?v=…"> 의 v (배포 때 붙음)
let appVer = new URL(document.currentScript?.src ?? location.href).searchParams.get('v');
async function checkVersion() {
  try {
    const v = (await fetch(`version.txt?t=${Date.now()}`, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')))?.trim();
    if (!v || v.length > 40) return false; // 로컬 PC(파일 없음) 등
    if (appVer === null) { appVer = v; return false; }
    // 1분에 한 번까지만 (서버 반영이 덜 된 순간에 새로고침이 반복되지 않게)
    const last = +sessionStorage.getItem('verReload') || 0;
    if (v !== appVer && !S.busy && Date.now() - last > 60e3) {
      sessionStorage.setItem('verReload', Date.now());
      location.replace(`${location.pathname}${location.search}${location.hash}`);
      return true;
    }
  } catch {}
  return false;
}
checkVersion();
setInterval(checkVersion, 10 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });

// 앱 설치(PWA)·오프라인: 서비스 워커 등록
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update()).catch(() => {}));
  // 새 서비스 워커가 자리 잡으면 한 번 새로고침 → 새 화면 코드로 바로 전환
  let swReloaded = false; const hadSw = !!navigator.serviceWorker.controller; // 첫 방문(처음 설치)에는 새로고침 안 함
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadSw && !swReloaded) { swReloaded = true; location.reload(); } });
}
