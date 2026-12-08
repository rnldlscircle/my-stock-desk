// 내 주식 데스크 – 정적 JSON(data/*.json)을 읽어 화면을 그린다
const $ = (s) => document.querySelector(s);
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cls = (x) => (x == null ? 'flat' : x > 0.05 ? 'up' : x < -0.05 ? 'down' : 'flat');
const sgn = (x, d = 2) => (x == null ? '–' : `${x > 0 ? '+' : ''}${x.toFixed(d)}%`);
const arrow = (x) => (x == null ? '' : x > 0.05 ? '▲' : x < -0.05 ? '▼' : '−');
const SENT = { positive: '▲ 호재', negative: '▼ 악재', neutral: '● 중립', mixed: '◆ 혼조' };
const IMPACT = { high: '영향 상', medium: '영향 중', low: '영향 하' };
const TYPE_ORDER = ['us-close', 'kr-close', 'weekly'];

const S = { market: null, news: null, briefs: [], meta: null, filter: 'all', heat: 'changePct', briefType: null };

function fmtPrice(item) {
  const p = item.price;
  if (p == null) return '–';
  const digits = p >= 1000 ? 0 : p >= 100 ? 2 : p >= 1 ? 2 : 4;
  const s = p.toLocaleString('ko-KR', { maximumFractionDigits: digits, minimumFractionDigits: Math.min(digits, 2) });
  if (item.unit === '%') return s + '%';
  if (item.unit === '원') return s + '원';
  if (item.unit === '$' || item.currency === 'USD' && item.symbol && !item.symbol.startsWith('^')) return '$' + s;
  if (item.currency === 'KRW' && !item.symbol.startsWith('^')) return s + '원';
  return s;
}
const kstTime = (iso) => new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 60) return `${Math.max(m, 1)}분 전`;
  if (m < 60 * 24) return `${Math.round(m / 60)}시간 전`;
  return `${Math.round(m / 1440)}일 전`;
}

// ---------- 툴팁 ----------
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

// ---------- 스파크라인 (단일 시리즈, 호버 크로스헤어) ----------
function sparkline(item, h = 40) {
  const pts = item.spark ?? [];
  if (pts.length < 2) return '<svg class="spark"></svg>';
  const w = 200, pad = 3;
  const vals = pts.map((p) => p.c);
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const X = (i) => (i / (pts.length - 1)) * w;
  const Y = (v) => pad + (1 - (v - min) / span) * (h - pad * 2);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.c).toFixed(1)}`).join('');
  const trend = vals.at(-1) - vals[0];
  const color = trend > 0 ? 'var(--up)' : trend < 0 ? 'var(--down)' : 'var(--flat)';
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" data-sym="${esc(item.symbol)}">
    <line x1="0" x2="${w}" y1="${Y(vals[0])}" y2="${Y(vals[0])}" stroke="var(--grid)" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/>
    <path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    <line class="xh" x1="0" x2="0" y1="0" y2="${h}" stroke="var(--text-2)" stroke-width="1" vector-effect="non-scaling-stroke" visibility="hidden"/>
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
      const i = Math.round(((e.clientX - r.left) / r.width) * (item.spark.length - 1));
      const p = item.spark[Math.max(0, Math.min(i, item.spark.length - 1))];
      const x = (i / (item.spark.length - 1)) * 200;
      xh.setAttribute('x1', x); xh.setAttribute('x2', x); xh.setAttribute('visibility', 'visible');
      const base = item.spark[0].c;
      const ch = ((p.c - base) / base) * 100;
      showTip(e, `<b>${esc(item.label)}</b>${p.d}<br><span class="num">${fmtPrice({ ...item, price: p.c })}</span> <span class="${cls(ch)}">(${sgn(ch)} 기간 시작 대비)</span>`);
    });
    svg.addEventListener('mouseleave', () => { xh.setAttribute('visibility', 'hidden'); hideTip(); });
  });
}

// ---------- 헤더 ----------
function renderHeader() {
  const m = S.market, n = S.news;
  const latest = [m?.updatedAt, n?.updatedAt].filter(Boolean).sort().at(-1);
  $('#updated').textContent = latest ? `마지막 업데이트 ${kstTime(latest)} (KST)` : '데이터 없음';
  const st = (s) => (s === 'REGULAR' ? ['open', '정규장'] : s === 'PRE' || s === 'PREPRE' ? ['', '프리마켓'] : s === 'POST' || s === 'POSTPOST' ? ['', '애프터마켓'] : ['', '장 마감']);
  const [uc, ut] = st(m?.marketState?.us), [kc, kt] = st(m?.marketState?.kr);
  $('#market-state').innerHTML = `<span class="chip ${uc}"><span class="dot"></span>미장 ${ut}</span><span class="chip ${kc}"><span class="dot"></span>국장 ${kt}</span>`;
}

// ---------- 브리핑 ----------
function renderBriefing() {
  const list = S.briefs;
  const tabs = $('#brief-tabs'), body = $('#brief-body'), hist = $('#brief-history');
  if (!list.length) { body.innerHTML = '<p class="empty">아직 생성된 브리핑이 없습니다. 미장 마감(07:00), 국장 마감(16:00), 토요일 위클리 리포트가 자동으로 생성됩니다.</p>'; tabs.innerHTML = ''; hist.style.display = 'none'; return; }
  const types = TYPE_ORDER.filter((t) => list.some((b) => b.type === t));
  S.briefType ??= list[0].type;
  tabs.innerHTML = types.map((t) => `<button data-t="${t}" class="${t === S.briefType ? 'on' : ''}">${esc(list.find((b) => b.type === t).typeName)}</button>`).join('');
  const ofType = list.filter((b) => b.type === S.briefType);
  hist.style.display = ofType.length > 1 ? '' : 'none';
  hist.innerHTML = ofType.map((b, i) => `<option value="${esc(b.id)}">${b.date}${i === 0 ? ' (최신)' : ''}</option>`).join('');
  const sel = ofType.find((b) => b.id === hist.dataset.sel) ?? ofType[0];
  hist.value = sel.id;

  const names = Object.fromEntries((S.meta?.industries ?? []).map((i) => [i.id, i.name]));
  const hname = Object.fromEntries((S.meta?.holdings ?? []).map((h) => [h.ticker, h.name]));
  body.innerHTML = `
    <div class="brief-meta">${esc(sel.typeName)} · ${sel.date} · 생성 ${kstTime(sel.createdAt)}</div>
    <div class="brief-title">${esc(sel.title)}</div>
    <p class="brief-summary">${esc(sel.summary)}</p>
    <div class="brief-grid">
      <div><h4>시장 핵심</h4><ul>${sel.market_points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
        <h4 style="margin-top:16px">관심 산업</h4><ul>${sel.industries.map((i) => `<li><b>${esc(names[i.id] ?? i.id)}</b> ${esc(i.comment)}</li>`).join('')}</ul></div>
      <div><h4>내 종목</h4><div class="brief-hold">${sel.holdings.map((h) => `<div><span><span class="badge ${h.signal}">${SENT[h.signal]}</span><br><b>${esc(h.ticker)}</b> <small class="hint">${esc(hname[h.ticker] ?? '')}</small></span><span>${esc(h.comment)}</span></div>`).join('')}</div></div>
    </div>
    <div class="watch"><b>👀 체크포인트</b>${sel.watch.map(esc).join(' · ')}</div>`;
}
$('#brief-tabs').addEventListener('click', (e) => { const t = e.target.closest('button')?.dataset.t; if (!t) return; S.briefType = t; $('#brief-history').dataset.sel = ''; renderBriefing(); });
$('#brief-history').addEventListener('change', (e) => { e.target.dataset.sel = e.target.value; renderBriefing(); });

// ---------- 마켓 타일 ----------
function renderTiles() {
  const list = S.market?.overview ?? [];
  const root = $('#tiles');
  root.innerHTML = list.map((x) => `
    <div class="tile">
      <div class="label">${esc(x.label)}</div>
      <div class="val num">${fmtPrice(x)}</div>
      <div class="chg"><span class="${cls(x.changePct)}">${arrow(x.changePct)} ${sgn(x.changePct)}</span> <span class="hint">· 주간 <span class="${cls(x.weekPct)}">${sgn(x.weekPct)}</span></span></div>
      ${sparkline(x)}
    </div>`).join('');
  bindSparks(root, (s) => list.find((x) => x.symbol === s));
}

// ---------- 보유종목 ----------
function renderHoldings() {
  const root = $('#holding-cards');
  const quotes = S.market?.holdings ?? [];
  const holdings = S.meta?.holdings ?? quotes.map((q) => ({ ticker: q.symbol, name: q.label }));
  root.innerHTML = holdings.map((h) => {
    const q = quotes.find((x) => x.symbol === h.ticker) ?? {};
    const n = S.news?.holdings?.[h.ticker] ?? { counts24h: { positive: 0, negative: 0, neutral: 0 }, items: [] };
    const c = n.counts24h, tot = c.positive + c.negative + c.neutral;
    const items = n.items.filter((i) => S.filter === 'all' || (S.filter === 'high' ? i.impact === 'high' : i.sentiment === S.filter));
    return `<article class="hcard">
      <div class="hcard-top">
        <div>
          <div class="hname">${esc(h.name)}<small>${esc(h.ticker)}</small></div>
          <div class="hprice num">${fmtPrice(q)}</div>
          <div class="hchg"><span class="${cls(q.changePct)}">일간 ${arrow(q.changePct)} ${sgn(q.changePct)}</span><span class="${cls(q.weekPct)}">주간 ${sgn(q.weekPct)}</span><span class="${cls(q.monthPct)}">월간 ${sgn(q.monthPct)}</span></div>
        </div>
        ${sparkline({ ...q, label: h.name })}
      </div>
      <div class="sbar" aria-hidden="true">${tot ? `<span class="p" style="flex:${c.positive}"></span><span class="z" style="flex:${c.neutral}"></span><span class="n" style="flex:${c.negative}"></span>` : '<span class="z" style="flex:1"></span>'}</div>
      <div class="scount"><span>최근 24시간</span><span class="up">▲ 호재 ${c.positive}</span><span>● 중립 ${c.neutral}</span><span class="down">▼ 악재 ${c.negative}</span></div>
      <ul class="items">${items.length ? items.map((i) => `
        <li>
          <div class="row1"><span class="badge ${i.sentiment}">${SENT[i.sentiment]}</span><span class="${i.impact === 'high' ? 'impact-high' : ''}">${IMPACT[i.impact]}</span>·<span>${esc(i.category)}</span>·<span>${ago(i.publishedAt)}</span>·<span>${esc(i.source)}</span>${i.related ? `<span>· 같은 소식 ${i.related}건 더</span>` : ''}</div>
          <div class="sum">${esc(i.summary)}</div>
          <a class="orig" href="${esc(i.link)}" target="_blank" rel="noopener" title="${esc(i.title)}">${i.lang === 'ko' ? '🇰🇷' : '🇺🇸'} ${esc(i.title)}</a>
        </li>`).join('') : '<li class="empty">해당하는 기사가 없습니다.</li>'}
      </ul>
    </article>`;
  }).join('');
  bindSparks(root, (s) => { const q = quotes.find((x) => x.symbol === s); return q && { ...q, label: holdings.find((h) => h.ticker === s)?.name ?? s }; });
}
$('#sent-filter').addEventListener('click', (e) => {
  const f = e.target.closest('button')?.dataset.f; if (!f) return;
  S.filter = f;
  document.querySelectorAll('#sent-filter button').forEach((b) => b.classList.toggle('on', b.dataset.f === f));
  renderHoldings();
});

// ---------- 히트맵 (diverging: 파랑 ← 회색 → 빨강) ----------
function heatFill(v, period) {
  if (v == null) return ['var(--neutral-fill)', 'var(--on-weak)'];
  const k = period === 'changePct' ? 1 : period === 'weekPct' ? 2 : 4; // 기간이 길수록 구간 폭 확대
  const a = Math.abs(v) / k;
  if (a < 0.3) return ['var(--neutral-fill)', 'var(--on-weak)'];
  const step = a < 1.5 ? 1 : a < 3 ? 2 : 3;
  const side = v > 0 ? 'up' : 'dn';
  return [`var(--${side}-${step})`, step === 3 ? 'var(--on-strong)' : 'var(--on-weak)'];
}
function renderHeat() {
  const p = S.heat;
  const draw = (sel, list) => {
    const root = $(sel);
    root.innerHTML = (list ?? []).map((x, i) => {
      const [bg, fg] = heatFill(x[p], p);
      return `<div class="cell" style="background:${bg};color:${fg}" data-i="${i}">
        <div class="n">${esc(x.label)}</div><div class="s">${esc(x.symbol)}</div><div class="v num">${sgn(x[p])}</div></div>`;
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
  const k = p === 'changePct' ? 1 : p === 'weekPct' ? 2 : 4;
  const t = (x) => `${(x * k).toFixed(1).replace('.0', '')}%`;
  $('#heat-legend').innerHTML = `<span class="lbl">하락</span><i style="background:var(--dn-3)" title="-${t(3)} 이하"></i><i style="background:var(--dn-2)"></i><i style="background:var(--dn-1)"></i><i style="background:var(--neutral-fill)"></i><i style="background:var(--up-1)"></i><i style="background:var(--up-2)"></i><i style="background:var(--up-3)" title="+${t(3)} 이상"></i><span class="lbl">상승</span><span>구간: ±${t(0.3)} / ±${t(1.5)} / ±${t(3)}</span>`;
}
$('#heat-period').addEventListener('click', (e) => {
  const v = e.target.closest('button')?.dataset.p; if (!v) return;
  S.heat = v;
  document.querySelectorAll('#heat-period button').forEach((b) => b.classList.toggle('on', b.dataset.p === v));
  renderHeat();
});

// ---------- 관심 산업 ----------
function renderIndustries() {
  const inds = S.meta?.industries ?? [];
  const themes = S.market?.themes ?? [];
  $('#industry-cards').innerHTML = inds.map((ind) => {
    const d = S.news?.industryDigest?.[ind.id];
    const etf = themes.find((x) => x.symbol === ind.etf);
    const kr = ind.krEtf && themes.find((x) => x.symbol === ind.krEtf);
    const heads = S.news?.industries?.[ind.id] ?? [];
    return `<article class="icard">
      <div class="icard-top"><h3>${ind.recommended ? '⭐ ' : ''}${esc(ind.name)}</h3>${d ? `<span class="badge ${d.tone}">${SENT[d.tone]}</span>` : ''}</div>
      ${ind.recommended ? `<div class="reco">추천 이유: ${esc(ind.recommended)}</div>` : ''}
      <div class="etfs">${etf ? `<span>${esc(etf.symbol)} <span class="${cls(etf.changePct)}">${sgn(etf.changePct)}</span> / 주간 <span class="${cls(etf.weekPct)}">${sgn(etf.weekPct)}</span></span>` : ''}${kr ? `<span>국내 ${esc(kr.name)} <span class="${cls(kr.changePct)}">${sgn(kr.changePct)}</span></span>` : ''}</div>
      ${d ? `<div class="ihead">${esc(d.headline)}</div><ul class="points">${d.points.map((p) => `<li>${esc(p.text)}${p.link ? `<a href="${esc(p.link)}" target="_blank" rel="noopener">${esc(p.source || '원문')} ↗</a>` : ''}</li>`).join('')}</ul>` : '<p class="empty">요약 대기 중</p>'}
      ${heads.length ? `<details><summary>최근 헤드라인 ${heads.length}건</summary><ul>${heads.map((h) => `<li><a href="${esc(h.link)}" target="_blank" rel="noopener">${esc(h.title)}</a> · ${esc(h.source)} · ${ago(h.publishedAt)}</li>`).join('')}</ul></details>` : ''}
    </article>`;
  }).join('');
}

// ---------- 푸터 ----------
function renderFooter() {
  const u = S.meta?.usage ?? {};
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 7);
  const m = u[month];
  $('#footer').innerHTML = `시세: Yahoo Finance · 뉴스: Google News · 분석: Claude (${esc(S.meta?.model ?? '')})${m ? ` · 이번 달 API ${m.calls}회 / 약 $${m.usd.toFixed(2)}` : ''}<br>투자 판단의 참고 자료이며, 자동 분류에는 오류가 있을 수 있습니다.`;
}

// ---------- 테마 ----------
const savedTheme = localStorage.getItem('theme') ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
document.documentElement.dataset.theme = savedTheme;
$('#theme-toggle').addEventListener('click', () => {
  const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t; localStorage.setItem('theme', t);
});

// ---------- 로드 ----------
async function load() {
  const get = (f) => fetch(`data/${f}?t=${Date.now()}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  [S.market, S.news, S.briefs, S.meta] = await Promise.all([get('market.json'), get('news.json'), get('briefings.json'), get('meta.json')]);
  S.briefs ??= [];
  renderHeader(); renderBriefing(); renderTiles(); renderHoldings(); renderHeat(); renderIndustries(); renderFooter();
}
load();
setInterval(load, 10 * 60 * 1000); // 10분마다 새 데이터 확인
