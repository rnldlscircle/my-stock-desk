// config.json 의 팀원별 종목을 D1 초기 데이터(seed.sql)로 변환
import fs from 'node:fs';
const c = JSON.parse(fs.readFileSync(new URL('../../config.json', import.meta.url), 'utf8'));
const nm = Object.fromEntries(c.holdings.map((h) => [h.ticker, h.name]));
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const rows = c.members.flatMap((m) => (m.stocks ?? []).map((s) =>
  `INSERT OR IGNORE INTO stocks(member,ticker,name,owned) VALUES(${[q(m.name), q(s.ticker), q(nm[s.ticker] ?? s.ticker), s.owned ? 1 : 0].join(',')});`));
fs.writeFileSync(new URL('./seed.sql', import.meta.url), rows.join('\n') + '\n');
console.log(`${rows.length} rows`);
