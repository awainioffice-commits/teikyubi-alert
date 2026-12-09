// 「お気に入りのお休みお知らせ」のテスト。実行: node tests/notices.test.js
const assert = require('assert');
const H = require('../hours.js');
const N = require('../notices.js');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };
const P = (od, oh, cd, ch) => ({ open: { day: od, hour: oh, minute: 0 }, close: { day: cd, hour: ch, minute: 0 } });
const jst = s => new Date(s + '+09:00');
// 水曜定休（12/9 は水曜、12/10 は木曜）
const wedOff = { businessStatus: 'OPERATIONAL', regularOpeningHours: { periods: [0,1,2,4,5,6].map(d => P(d,11,d,20)) } };
// 木曜定休
const thuOff = { businessStatus: 'OPERATIONAL', regularOpeningHours: { periods: [0,1,2,3,5,6].map(d => P(d,11,d,20)) } };
// 毎日営業
const everyday = { businessStatus: 'OPERATIONAL', regularOpeningHours: { periods: [0,1,2,3,4,5,6].map(d => P(d,11,d,20)) } };
const tempClosed = { businessStatus: 'CLOSED_TEMPORARILY' };
const NOW = jst('2026-12-09T08:00:00');
const favs = [{ id: 'E', name: '毎日', color: '#1' }, { id: 'T', name: '木休み', color: '#2' }, { id: 'W', name: '水休み', color: '#3' }, { id: 'X', name: '臨時', color: '#4' }];
function cacheWith(places) {
  let c = N.normalizeCache(null, NOW);
  Object.keys(places).forEach(id => { c = N.upsert(c, N.entryFromPlace(id, places[id], NOW, H)); });
  return c;
}

t('今日お休み・明日お休み・臨時休業を出し、毎日営業は出さない', () => {
  const list = N.items(cacheWith({ E: everyday, T: thuOff, W: wedOff, X: tempClosed }), favs);
  assert.deepStrictEqual(list.map(x => [x.id, x.text]), [
    ['W', '今日は定休日'],
    ['X', '臨時休業中'],
    ['T', '明日は定休日']
  ]);
});
t('深夜0時すぎでも日本時間の今日で判定する', () => {
  const late = jst('2026-12-10T00:30:00'); // 木曜
  let c = N.normalizeCache(null, late);
  c = N.upsert(c, N.entryFromPlace('T', thuOff, late, H));
  assert.strictEqual(N.items(c, favs)[0].text, '今日は定休日');
});
t('今日・明日とも休み', () => {
  const both = { businessStatus: 'OPERATIONAL', regularOpeningHours: { periods: [0,1,2,5,6].map(d => P(d,11,d,20)) } };
  assert.strictEqual(N.items(cacheWith({ W: both }), favs)[0].text, '今日・明日ともお休み');
});
t('祝日などの特別なお休み（今週の実際の営業時間で休み）', () => {
  const holiday = { businessStatus: 'OPERATIONAL', regularOpeningHours: everyday.regularOpeningHours,
    currentOpeningHours: { periods: [0,1,2,4,5,6].map(d => P(d,11,d,20)) } };
  assert.strictEqual(N.items(cacheWith({ E: holiday }), favs)[0].text, '今日はお休み（祝日など）');
});
t('営業時間の情報なしはお知らせしない', () => {
  assert.deepStrictEqual(N.items(cacheWith({ E: { businessStatus: 'OPERATIONAL' } }), favs), []);
});
t('同じ日なら保存した結果を使い、取り直すのは未判定のお店だけ', () => {
  const saved = JSON.parse(JSON.stringify(cacheWith({ E: everyday, W: wedOff })));
  const c = N.normalizeCache(saved, jst('2026-12-09T21:00:00'));
  assert.deepStrictEqual(N.missingIds(c, favs.map(f => f.id)), ['T', 'X']);
});
t('日付が変わったら保存した結果は捨てる', () => {
  const saved = cacheWith({ E: everyday, W: wedOff });
  const c = N.normalizeCache(saved, jst('2026-12-10T00:01:00'));
  assert.deepStrictEqual(c.entries, []);
  assert.strictEqual(c.day, '2026-12-10');
});
t('お気に入りから外したお店は出さない', () => {
  const list = N.items(cacheWith({ W: wedOff }), favs.filter(f => f.id !== 'W'));
  assert.deepStrictEqual(list, []);
});
t('壊れた保存データでも動く', () => {
  assert.deepStrictEqual(N.normalizeCache('x', NOW).entries, []);
  assert.deepStrictEqual(N.normalizeCache({ day: '2026-12-09', entries: [null, 3, { id: 'A' }] }, NOW).entries, [{ id: 'A' }]);
});
console.log(n + ' tests passed');
