// 営業時間判定のテスト（開発用）。実行: node tests/hours.test.js
const assert = require('assert');
const H = require('../hours.js');

const P = (od, oh, cd, ch, om = 0, cm = 0) => ({ open: { day: od, hour: oh, minute: om }, close: { day: cd, hour: ch, minute: cm } });
const jst = s => new Date(s + '+09:00');
const NOW = jst('2026-12-08T12:00:00'); // 火曜

// 月曜定休、火〜日 11:00-15:00 と 17:00-22:00
const lunchDinner = { businessStatus: 'OPERATIONAL', regularOpeningHours: { periods: [2,3,4,5,6,0].flatMap(d => [P(d,11,d,15), P(d,17,d,22)]) } };
// 毎日 18:00 - 翌2:00、日曜定休（土曜の夜は日曜2時まで）
const bar = { businessStatus: 'OPERATIONAL', regularOpeningHours: { periods: [1,2,3,4,5,6].map(d => P(d,18,(d+1)%7,2)) } };
const allDay = { businessStatus: 'OPERATIONAL', regularOpeningHours: { periods: [{ open: { day: 0, hour: 0, minute: 0 } }] } };

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok', name); }

t('昼営業中', () => assert.strictEqual(H.judge(lunchDinner, jst('2026-12-08T12:00:00'), NOW).status, 'open'));
t('昼休み = 営業時間外、次は17:00', () => {
  const r = H.judge(lunchDinner, jst('2026-12-08T16:00:00'), NOW);
  assert.strictEqual(r.status, 'out_of_hours');
  assert.strictEqual(H.formatJst(r.nextOpen, true), '12/8(火) 17:00');
});
t('閉店後 = 営業時間外、次は翌日11:00', () => {
  const r = H.judge(lunchDinner, jst('2026-12-08T22:30:00'), NOW);
  assert.strictEqual(r.status, 'out_of_hours');
  assert.strictEqual(H.formatJst(r.nextOpen, true), '12/9(水) 11:00');
});
t('月曜 = 定休日、次は火曜11:00', () => {
  const r = H.judge(lunchDinner, jst('2026-12-14T12:00:00'), NOW);
  assert.strictEqual(r.status, 'closed_day');
  assert.strictEqual(H.formatJst(r.nextOpen, true), '12/15(火) 11:00');
});
t('閉店ちょうど22:00は時間外', () => assert.strictEqual(H.judge(lunchDinner, jst('2026-12-08T22:00:00'), NOW).status, 'out_of_hours'));
t('日またぎ: 火曜1時は月曜夜の続きで営業中', () => assert.strictEqual(H.judge(bar, jst('2026-12-08T01:00:00'), NOW).status, 'open'));
t('日またぎ: 日曜1時は土曜夜の続きで営業中', () => assert.strictEqual(H.judge(bar, jst('2026-12-13T01:00:00'), NOW).status, 'open'));
t('日曜20時は定休日（深夜の続きだけでは営業日扱いしない）', () => assert.strictEqual(H.judge(bar, jst('2026-12-13T20:00:00'), NOW).status, 'closed_day'));
t('24時間営業', () => assert.strictEqual(H.judge(allDay, jst('2026-12-13T03:00:00'), NOW).status, 'open'));
t('営業時間なし = お問い合わせください', () => assert.strictEqual(H.judge({ businessStatus: 'OPERATIONAL' }, NOW, NOW).title, 'お問い合わせください'));
t('臨時休業', () => assert.strictEqual(H.judge({ businessStatus: 'CLOSED_TEMPORARILY', regularOpeningHours: lunchDinner.regularOpeningHours }, NOW, NOW).status, 'temporarily_closed'));
t('今週の特別営業（祝日休み）を優先', () => {
  const holiday = { ...lunchDinner, currentOpeningHours: { periods: [3,4,5,6,0].flatMap(d => [P(d,11,d,15), P(d,17,d,22)]) } };
  const r = H.judge(holiday, jst('2026-12-08T12:00:00'), NOW);
  assert.strictEqual(r.status, 'closed_day');
  assert.ok(r.message.includes('祝日'));
  // 7日以上先はいつもの営業時間で判定
  assert.strictEqual(H.judge(holiday, jst('2026-12-15T12:00:00'), NOW).status, 'open');
});
t('距離と所要時間の目安', () => {
  const m = H.distanceMeters({ lat: 35.681, lng: 139.767 }, { lat: 35.690, lng: 139.700 }); // 東京駅〜新宿付近
  assert.ok(m > 5500 && m < 6500, m);
  assert.strictEqual(H.estimateMinutes(1000, 'walk'), 16);
});
t('カレンダー：曜日ごとの休み', () => {
  assert.strictEqual(H.dayInfo(lunchDinner, jst('2026-12-14T00:00:00'), NOW).status, 'closed'); // 月曜
  assert.strictEqual(H.dayInfo(lunchDinner, jst('2026-12-15T23:30:00'), NOW).status, 'open');   // 火曜
  assert.strictEqual(H.dayInfo(bar, jst('2026-12-13T00:00:00'), NOW).status, 'closed');        // 日曜（深夜の続きのみ）
  assert.strictEqual(H.dayInfo({ businessStatus: 'OPERATIONAL' }, NOW, NOW).status, 'unknown');
  const holiday = { ...lunchDinner, currentOpeningHours: { periods: [3,4,5,6,0].flatMap(d => [P(d,11,d,15), P(d,17,d,22)]) } };
  const r = H.dayInfo(holiday, jst('2026-12-08T00:00:00'), NOW);
  assert.strictEqual(r.status, 'closed'); assert.ok(r.special);
});
t('まもなく閉店', () => {
  const r = H.judge(lunchDinner, jst('2026-12-08T21:20:00'), NOW);
  assert.strictEqual(r.status, 'open'); assert.strictEqual(r.closingSoon, 40);
  assert.ok(r.message.includes('22:00閉店'));
  assert.ok(!H.judge(lunchDinner, jst('2026-12-08T20:00:00'), NOW).closingSoon);
  assert.ok(!H.judge(allDay, jst('2026-12-08T23:50:00'), NOW).closingSoon);
  // 日またぎ：月曜25:30（火曜1:30）は2時閉店まで30分
  assert.strictEqual(H.judge(bar, jst('2026-12-08T01:30:00'), NOW).closingSoon, 30);
  // 土曜夜→日曜2時（週の境目）
  assert.strictEqual(H.judge(bar, jst('2026-12-13T01:00:00'), NOW).closingSoon, 60);
});
console.log(`\n${n} 件すべて成功`);
