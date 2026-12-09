// 共有テキストの読み取りテスト。実行: node tests/share.test.js
const assert = require('assert');
const { parseShared } = require('../share.js');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('普通の店名はそのまま', () => assert.deepStrictEqual(parseShared('一蘭 渋谷'), { query: '一蘭 渋谷', isShared: false }));
t('iPhoneの共有（店名＋住所＋短いリンク）', () => {
  const r = parseShared('一蘭 渋谷店\n〒150-0041 東京都渋谷区神南１丁目２２−７\nhttps://maps.app.goo.gl/AbCdEf123');
  assert.strictEqual(r.query, '一蘭 渋谷店 〒150-0041 東京都渋谷区神南１丁目２２−７');
});
t('短いリンクだけ', () => assert.ok(parseShared('https://maps.app.goo.gl/AbCdEf123').shortOnly));
t('パソコンの長いリンク', () => {
  const r = parseShared('https://www.google.com/maps/place/%E4%B8%80%E8%98%AD+%E6%B8%8B%E8%B0%B7%E5%BA%97/@35.6614,139.6999,17z/data=!3m1!4b1');
  assert.strictEqual(r.query, '一蘭 渋谷店'); assert.strictEqual(r.lat, 35.6614); assert.strictEqual(r.lng, 139.6999);
});
t('!3d!4d形式の座標', () => {
  const r = parseShared('https://www.google.co.jp/maps/place/X/data=!4m6!3m5!1s0x0:0x1!8m2!3d35.1!4d136.9');
  assert.strictEqual(r.lat, 35.1); assert.strictEqual(r.lng, 136.9);
});
t('?q= の店名', () => assert.strictEqual(parseShared('https://maps.google.com/?q=%E3%81%99%E3%81%97%E5%87%A6').query, 'すし処'));
t('?q= の座標', () => { const r = parseShared('https://maps.google.com/?q=35.5,139.5'); assert.strictEqual(r.lat, 35.5); assert.strictEqual(r.query, '店'); });
t('店名も座標もないリンク', () => assert.ok(parseShared('https://maps.google.com/?cid=123456').unreadable));
console.log(`\n${n} 件すべて成功`);
