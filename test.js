// 실행: node test.js  — 채점 규칙과 토요일 채점·잠금 흐름을 가짜 시계로 확인 (data/ 는 건드리지 않음)
const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duel-'));
const all = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'draws.json'), 'utf8'));
fs.writeFileSync(path.join(dir, 'draws.json'), JSON.stringify(all.filter((d) => d[0] <= 1250)));
process.env.DATA_DIR = dir;
const S = require('./server.js');

const d1250 = all.find((d) => d[0] === 1250);
assert.deepStrictEqual(S.score([5, 7, 12, 14, 21, 27], d1250), { m: 2, rank: 0 });
assert.strictEqual(S.score([1, 5, 18, 23, 27, 8], d1250).rank, 2); // 5개 + 보너스 = 2등
assert.strictEqual(S.score([1, 5, 18, 23, 27, 9], d1250).rank, 3);
assert.strictEqual(S.parseLine('5 · 7, 12 14 21 27').join(), '5,7,12,14,21,27');
assert.strictEqual(S.parseLine('1 2 3 4 5 46'), null);
assert.strictEqual(new Date(S.drawTime(1251)).toISOString(), '2026-11-21T11:35:00.000Z');
for (const l of S.pickLines(200, all)) { // 추천 줄 규칙
  assert.ok(l.filter((x) => x >= 32).length >= 2);
  assert.ok(!l.some((x, i) => l[i + 2] === x + 2));
}

(async () => {
  const at = (iso) => Date.parse(iso);
  const d1251 = all.find((d) => d[0] === 1251);
  const fetcher = async (n) => (n === 1251 ? d1251 : null);
  await S.tick(at('2026-11-21T20:00:00+09:00'), fetcher); // 1250 결과까지 있고 1251 판매 마감 → 아무것도 안 함
  assert.deepStrictEqual(S.loadRecords(), {});
  await S.tick(at('2026-11-21T20:50:00+09:00'), fetcher); // 추첨 25분 전 → 아직 결과를 묻지 않음
  assert.strictEqual(S.loadDraws().at(-1)[0], 1250);
  await S.tick(at('2026-11-21T21:07:00+09:00'), async () => null); // 결과가 아직 안 나옴 → 잠그지도 않음
  assert.deepStrictEqual(S.loadRecords(), {});
  await S.tick(at('2026-11-22T12:07:00+09:00'), fetcher); // 일요일 재시도 때 결과 들어옴 → 1251 채점, 1252 잠금
  const recs = S.loadRecords();
  assert.strictEqual(S.loadDraws().at(-1)[0], 1251);
  assert.ok(recs[1251].result && !recs[1251].lock);
  const L = recs[1252].lock;
  assert.strictEqual(L.machine.length, 5); assert.strictEqual(L.random.length, 5); assert.strictEqual(L.pick.length, 2); assert.strictEqual(L.bulk.length, 100);
  await S.tick(at('2026-11-25T12:00:00+09:00'), fetcher); // 주중 다시 돌려도 바꾸지 않음
  assert.strictEqual(S.loadRecords()[1252].lock.hash, L.hash);
  const bonus = [1, 2, 3, 4, 5, 6, 7].find((x) => !L.machine[0].includes(x));
  const d1252 = [1252, '2026-11-28', ...L.machine[0], bonus, 3, 2000000000]; // 기계 첫 줄이 1등인 가짜 결과
  await S.tick(at('2026-11-28T21:07:00+09:00'), async (n) => (n === 1252 ? d1252 : null));
  const s = S.loadRecords()[1252].score;
  assert.strictEqual(s.machine.m, 6); assert.strictEqual(s.winner, 'machine');
  assert.ok(S.loadRecords()[1253].lock, '1252 채점 직후 1253 잠금');
  console.log('ok');
})();
