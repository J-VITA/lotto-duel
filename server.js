// 로또 대결 서버
//   node server.js        화면과 API만 띄운다 (http://localhost:3000)
//   node server.js tick   한 번 실행: 지난 추첨 결과를 가져와 채점하고, 다음 회차 번호를 잠근다
// 기록은 data/ 에 있고 git으로 두 PC가 공유한다. tick은 GitHub Actions가 매주 돌린다.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { exec } = require('node:child_process');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const PUBLIC_DIR = path.join(__dirname, 'public');
const LINES = Number(process.env.LINES || 5); // 기계와 찍기가 각각 공개하는 줄 수
const BULK = Number(process.env.BULK || 100); // 추가로 잠가 두는 기계 줄 수
const MACHINE_CMD = process.env.MACHINE_CMD || ''; // 예: "node machine/cli.js" → 줄 수를 인자로 받아 한 줄에 6개씩 출력
const MIN = 60 * 1000;

// ---------- 저장 ----------
const file = (name) => path.join(DATA_DIR, name);
const readJson = (name, fallback) => { try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return fallback; } };
const writeJson = (name, value) => { // 임시 파일에 쓰고 이름을 바꿔서, 쓰다 죽어도 원본이 깨지지 않게
  const tmp = file(name + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file(name));
};
// draws.json: [[회차, 'YYYY-MM-DD', n1..n6, 보너스, 1등 인원, 1등 1인당], ...]
const loadDraws = () => readJson('draws.json', []);
const loadRecords = () => readJson('records.json', {});

// ---------- 번호 ----------
function draw6() { // 암호용 난수로 45개 중 6개를 고르게
  const pool = Array.from({ length: 45 }, (_, i) => i + 1);
  for (let i = 0; i < 6; i++) { const j = i + crypto.randomInt(45 - i); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(0, 6).sort((a, b) => a - b);
}
// 추천 줄: 확률은 같지만 남들이 많이 고르는 모양(생일 번호만, 3연속, 지난 1등 번호)을 피해 당첨 시 나눠 갖는 사람을 줄인다
function pickLines(n, draws) {
  const past = new Set(draws.map((d) => d.slice(2, 8).join(',')));
  const out = [];
  while (out.length < n) {
    const l = draw6();
    if (past.has(l.join(',')) || l.filter((x) => x >= 32).length < 2 || l.some((x, i) => l[i + 2] === x + 2)) continue;
    out.push(l);
  }
  return out;
}
function parseLine(text) {
  const nums = (text.match(/\d+/g) || []).map(Number);
  if (nums.length !== 6 || new Set(nums).size !== 6 || nums.some((n) => n < 1 || n > 45)) return null;
  return nums.sort((a, b) => a - b);
}
function score(line, draw) {
  const win = new Set(draw.slice(2, 8));
  const m = line.filter((n) => win.has(n)).length;
  const b = line.includes(draw[8]);
  return { m, rank: m === 6 ? 1 : m === 5 && b ? 2 : m === 5 ? 3 : m === 4 ? 4 : m === 3 ? 5 : 0 };
}
const best = (lines, draw) => (lines?.length
  ? lines.map((l) => score(l, draw)).reduce((a, s) => (s.m > a.m || (s.m === a.m && s.rank && (!a.rank || s.rank < a.rank)) ? s : a))
  : null);

function runMachine(n) { // 우리 기계 명령이 있으면 그걸로, 없으면 같은 방식의 암호용 난수로
  if (!MACHINE_CMD) return Promise.resolve({ source: 'crypto', lines: Array.from({ length: n }, draw6) });
  return new Promise((resolve) => {
    exec(`${MACHINE_CMD} ${n}`, { timeout: 10 * MIN, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      const lines = String(stdout || '').split('\n').map(parseLine).filter(Boolean);
      if (!err && lines.length >= n) return resolve({ source: 'machine', lines: lines.slice(0, n) });
      // 기계가 실패하면 암호용 난수로 대신 뽑되, 기록에 그렇게 남긴다
      resolve({ source: 'crypto-fallback', error: String(err?.message || `기계가 ${lines.length}줄만 출력함`).slice(0, 300), lines: Array.from({ length: n }, draw6) });
    });
  });
}

// ---------- 시각 (모두 UTC 밀리초, 추첨은 매주 토요일 20:35 KST, 판매 마감 20:00) ----------
function drawTime(round, draws = loadDraws()) {
  const last = draws[draws.length - 1];
  return Date.parse(`${last[1]}T20:35:00+09:00`) + (round - last[0]) * 7 * 24 * 60 * MIN;
}
const schedule = (round, draws) => { const drawAt = drawTime(round, draws); return { cutoff: drawAt - 35 * MIN, drawAt }; };

// ---------- 결과 가져오기 ----------
const DH = 'https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do?srchLtEpsd=';
const MIRROR = 'https://raw.githubusercontent.com/uriseozz/lotto-data/main/lotto.json';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchRound(n) {
  for (let i = 0; i < 6; i++) { // 동행복권은 빈 응답을 자주 주므로 몇 번 다시 묻는다
    try {
      const res = await fetch(DH + n, { headers: { 'User-Agent': UA, Referer: 'https://www.dhlottery.co.kr/', Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      const body = (await res.text()).trim();
      if (!body) { await sleep(1000); continue; }
      const it = JSON.parse(body)?.data?.list?.[0];
      if (!it) break; // 아직 추첨 전
      const ymd = String(it.ltRflYmd);
      return [Number(it.ltEpsd), `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`, ...[it.tm1WnNo, it.tm2WnNo, it.tm3WnNo, it.tm4WnNo, it.tm5WnNo, it.tm6WnNo].map(Number).sort((a, b) => a - b), Number(it.bnsWnNo), Number(it.rnk1WnNope || 0), Number(it.rnk1WnAmt || 0)];
    } catch { await sleep(1000); }
  }
  try { // 동행복권이 막히면(해외 IP 등) 매주 갱신되는 공개 미러에서. 미러는 보통 일요일 새벽에 갱신된다
    const j = await (await fetch(MIRROR, { signal: AbortSignal.timeout(20000) })).json();
    const r = j.rounds.find((x) => x.id === n);
    if (r) return [r.id, r.draw_date, ...[r.n1, r.n2, r.n3, r.n4, r.n5, r.n6].sort((a, b) => a - b), r.bonus, r.first_winners || 0, r.first_prize_each || 0];
  } catch { /* 다음 실행 때 다시 */ }
  return null;
}

// ---------- 작업 ----------
async function lock(round, now, pick) {
  const records = loadRecords();
  if (records[round]?.lock) return records[round];
  const machine = await runMachine(LINES + BULK);
  const body = {
    round,
    at: new Date(now).toISOString(),
    source: machine.source,
    ...(machine.error ? { error: machine.error } : {}),
    machine: machine.lines.slice(0, LINES),
    random: Array.from({ length: LINES }, draw6),
    pick: pick || pickLines(2, loadDraws()),
    bulk: machine.lines.slice(LINES),
  };
  const hash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
  records[round] = { round, lock: { ...body, hash } };
  writeJson('records.json', records);
  console.log(`[lock] ${round}회 ${body.at} ${body.source} ${hash.slice(0, 16)}`);
  return records[round];
}

function settle(draw) {
  const records = loadRecords();
  const rec = records[draw[0]] || { round: draw[0] };
  rec.result = draw;
  if (rec.lock) {
    const L = rec.lock;
    const m = best(L.machine, draw);
    const r = best(L.random, draw);
    const counts = Array(7).fill(0);
    (L.bulk || []).forEach((l) => { counts[score(l, draw).m] += 1; });
    rec.score = { machine: m, random: r, pick: best(L.pick, draw), winner: m && r ? (m.m > r.m ? 'machine' : m.m < r.m ? 'random' : 'draw') : null, bulk: counts };
  }
  records[draw[0]] = rec;
  writeJson('records.json', records);
  console.log(`[settle] ${draw[0]}회 ${draw.slice(2, 9).join(' ')} ${rec.score?.winner || '대결 없음'}`);
}

// 추첨 25분 뒤부터 결과를 묻고(밀린 회차도 차례로), 그다음 회차를 판매 마감 전이면 잠근다.
// 결과가 들어오는 즉시 다음 회차를 잠그므로, 실제로는 토요일 밤에 다음 주 번호가 잠긴다.
async function tick(now = Date.now(), fetcher = fetchRound) {
  for (;;) {
    const draws = loadDraws();
    const next = draws[draws.length - 1][0] + 1;
    if (now < drawTime(next, draws) + 25 * MIN) break;
    const d = await fetcher(next);
    if (!d) { console.log(`[tick] ${next}회 결과 아직 없음`); break; }
    draws.push(d);
    writeJson('draws.json', draws);
    settle(d);
  }
  const draws = loadDraws();
  const target = draws[draws.length - 1][0] + 1;
  if (now < schedule(target, draws).cutoff) await lock(target, now);
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
function state(now = Date.now()) {
  const draws = loadDraws();
  const target = draws[draws.length - 1][0] + 1;
  const records = Object.values(loadRecords()).sort((a, b) => b.round - a.round);
  return { now, next: { round: target, ...schedule(target, draws) }, latest: draws[draws.length - 1], records };
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
  if (url.pathname === '/api/draws') return send(res, 200, fs.readFileSync(file('draws.json')));
  if (url.pathname === '/api/state') return send(res, 200, state());
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  const p = path.resolve(PUBLIC_DIR, rel);
  if (!p.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(p) || !fs.statSync(p).isFile()) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
  send(res, 200, fs.readFileSync(p), TYPES[path.extname(p)] || 'application/octet-stream');
});

if (require.main === module) {
  if (process.argv[2] === 'tick') tick().catch((e) => { console.error(e); process.exit(1); });
  else server.listen(PORT, () => console.log(`http://localhost:${PORT}  (data: ${DATA_DIR})`));
}

module.exports = { draw6, pickLines, parseLine, score, best, drawTime, schedule, lock, settle, tick, state, loadRecords, loadDraws, writeJson };
