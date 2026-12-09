// 「無駄足を防いだ回数」のテスト。実行: node tests/savings.test.js
const assert = require('assert');
const S = require('../savings.js');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };
const at = (iso) => new Date(iso);

t('定休日の警告で1回数える', () => {
  const r = S.record(null, 'A', 'closed_day', at('2026-12-09T03:00:00Z'));
  assert.ok(r.counted);
  assert.deepStrictEqual(S.summary(r.stats, at('2026-12-09T03:00:00Z')), { total: 1, thisMonth: 1 });
});
t('営業時間外・臨時休業・閉業も数える', () => {
  ['out_of_hours', 'temporarily_closed', 'permanently_closed'].forEach((st) => assert.ok(S.record(null, 'A', st, at('2026-12-09T03:00:00Z')).counted));
});
t('営業中・まもなく閉店・情報なしは数えない', () => {
  ['open', 'unknown'].forEach((st) => assert.ok(!S.record(null, 'A', st, at('2026-12-09T03:00:00Z')).counted));
});
t('同じお店は同じ日に何度出ても1回', () => {
  let s = S.record(null, 'A', 'closed_day', at('2026-12-09T01:00:00Z')).stats;
  const r = S.record(s, 'A', 'out_of_hours', at('2026-12-09T10:00:00Z'));
  assert.ok(!r.counted); assert.strictEqual(r.stats.total, 1);
});
t('別のお店なら同じ日でも数える', () => {
  let s = S.record(null, 'A', 'closed_day', at('2026-12-09T01:00:00Z')).stats;
  s = S.record(s, 'B', 'closed_day', at('2026-12-09T02:00:00Z')).stats;
  assert.strictEqual(s.total, 2);
});
t('日本時間の日付が変われば同じお店でもまた数える', () => {
  let s = S.record(null, 'A', 'closed_day', at('2026-12-09T14:59:00Z')).stats; // 12/9 23:59 JST
  const r = S.record(s, 'A', 'closed_day', at('2026-12-09T15:00:00Z'));       // 12/10 0:00 JST
  assert.ok(r.counted); assert.strictEqual(r.stats.total, 2); assert.deepStrictEqual(r.stats.seen, ['A']);
});
t('今月の数は月が変わると0から、累計は残る', () => {
  let s = S.record(null, 'A', 'closed_day', at('2026-11-30T15:30:00Z')).stats; // 12/1 JST
  s = S.record(s, 'B', 'closed_day', at('2026-11-30T14:00:00Z')).stats;        // 11/30 JST（日付違いで別扱い）
  assert.deepStrictEqual(S.summary(s, at('2026-12-15T00:00:00Z')), { total: 2, thisMonth: 1 });
  assert.deepStrictEqual(S.summary(s, at('2027-01-02T00:00:00Z')), { total: 2, thisMonth: 0 });
});
t('壊れた記録でも動く', () => {
  assert.deepStrictEqual(S.summary('xyz', at('2026-12-09T00:00:00Z')), { total: 0, thisMonth: 0 });
  assert.ok(S.record({ total: 'abc', months: 5, seen: 'x' }, 'A', 'closed_day', at('2026-12-09T00:00:00Z')).counted);
});
console.log(`\n${n} 件すべて成功`);
