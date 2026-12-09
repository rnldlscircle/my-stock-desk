// 로컬 미리보기 서버: node serve.js → http://localhost:8010
//  - site/ 정적 파일
//  - /api/*  종목 검색·즉석 조회·관심종목 추가/제거 (이 PC에서만 접속 가능)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { search, lookup, addWatch, removeWatch, setOwned } from './src/watchlist.js';

const dir = import.meta.dirname;
const root = path.join(dir, 'site');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const port = Number(process.env.PORT ?? 8010);

/** run.js 를 자식 프로세스로 실행 (한 번에 하나씩) */
let queue = Promise.resolve();
function runJob(mode) {
  const job = queue.then(() => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['src/run.js', mode], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    p.stdout.on('data', (d) => { log += d; process.stdout.write(d); });
    p.stderr.on('data', (d) => { log += d; process.stderr.write(d); });
    p.on('close', (code) => (code === 0 ? resolve(log) : reject(new Error(log.split('\n').filter(Boolean).at(-1) ?? `exit ${code}`))));
  }));
  queue = job.catch(() => {});
  return job;
}

// ---------- PC에서 바꾼 관심종목을 GitHub(공개 사이트·폰 앱)에도 바로 반영 ----------
const REPO = 'rnldlscircle/my-stock-desk';
const sh = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', shell: false });
  if (r.status !== 0) throw new Error(`${cmd} ${args[0]} 실패: ${(r.stderr || r.stdout || '').trim().split('\n').at(-1)}`);
  return r.stdout;
};
/** 변경 전: 내 PC에서 만든 데이터 파일은 버리고(클라우드가 원본) GitHub 최신 상태를 받아옴 → 다른 팀원의 폼 요청을 덮어쓰지 않게 */
function syncBefore() {
  try {
    sh('git', ['checkout', '--', 'site/data', 'state']);
    sh('git', ['pull', '--rebase', '--autostash', '-q']);
    return null;
  } catch (e) { return e.message; }
}
/** 변경 후: config.json 올리고 클라우드 업데이트 실행 (새 종목이면 뉴스 분석까지 = update, 아니면 market) */
function syncAfter(label, mode) {
  try {
    sh('git', ['add', 'config.json']);
    if (!sh('git', ['diff', '--cached', '--name-only']).trim()) return { pushed: false };
    sh('git', ['commit', '-q', '-m', `watch(PC): ${label}`]);
    try { sh('git', ['push', '-q']); }
    catch { sh('git', ['pull', '--rebase', '--autostash', '-q']); sh('git', ['push', '-q']); }
    sh('gh', ['workflow', 'run', 'update.yml', '-R', REPO, '-f', `mode=${mode}`]);
    return { pushed: true, mode };
  } catch (e) { return { pushed: false, syncError: e.message }; }
}

const send = (res, code, body) => { res.writeHead(code, { 'content-type': types['.json'], 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const readBody = (req) => new Promise((r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });

async function api(req, res, url) {
  const p = url.pathname;
  // 쓰기 요청은 전용 헤더 필수 → 다른 웹사이트가 몰래 호출하는 것(CSRF) 차단
  if (req.method !== 'GET' && req.headers['x-desk'] !== '1') return send(res, 403, { error: 'forbidden' });
  try {
    if (p === '/api/ping') return send(res, 200, { ok: true });
    if (p === '/api/search') return send(res, 200, await search(url.searchParams.get('q') ?? ''));
    if (p === '/api/lookup') return send(res, 200, await lookup(url.searchParams.get('symbol') ?? ''));
    if (p === '/api/watch' && req.method === 'POST') {
      const b = await readBody(req);
      const pullError = syncBefore();
      const r = await addWatch(b);
      const sync = r.already ? {} : syncAfter(`${r.member} add ${r.added}`, r.fresh ? 'update' : 'market');
      if (!r.already) await runJob('market'); // PC 화면엔 시세·지표·일정 즉시 반영 (API 비용 없음)
      return send(res, 200, { ...r, ...sync, pullError });
    }
    if (p === '/api/watch' && req.method === 'DELETE') {
      const pullError = syncBefore();
      const r = removeWatch(url.searchParams.get('symbol') ?? '', url.searchParams.get('member') ?? '');
      const sync = r.missing ? {} : syncAfter(`${r.member} remove ${r.removed}`, 'market');
      if (!r.missing) await runJob('market');
      return send(res, 200, { ...r, ...sync, pullError });
    }
    if (p === '/api/owned' && req.method === 'POST') {
      const b = await readBody(req);
      const pullError = syncBefore();
      const r = setOwned(b.symbol ?? '', b.owned, b.member ?? '');
      const sync = syncAfter(`${b.member} ${b.owned ? 'owned' : 'unowned'} ${b.symbol}`, 'market');
      await runJob('market');
      return send(res, 200, { ...r, ...sync, pullError });
    }
    if (p === '/api/analyze' && req.method === 'POST') {
      await runJob('update'); // 뉴스 수집 + Claude 호재/악재 분류 (약 $0.01)
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    return send(res, 500, { error: e.message });
  }
}

http.createServer((req, res) => {
  // DNS 리바인딩 차단: localhost/127.0.0.1 주소로 들어온 요청만 처리
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) { res.writeHead(403); return res.end('forbidden'); }
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) return api(req, res, url);
  const rel = decodeURIComponent(url.pathname);
  const file = path.join(root, rel === '/' ? 'index.html' : rel);
  if (!(file + path.sep).startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(port, '127.0.0.1', () => console.log(`내 주식 데스크 → http://localhost:${port}`));
