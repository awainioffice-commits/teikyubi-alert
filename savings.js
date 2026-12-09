// 「無駄足を防いだ回数」の記録（地図や画面に依存しない部分）
// 休み・営業時間外の警告を出したときに1回と数えます。
// ・同じお店は1日（日本時間）に1回だけ数える（日時や移動手段を変えて何度表示しても増えない）
// ・記録は端末の中だけ。お店のIDは「今日すでに数えたか」の確認用に当日分だけ持ち、翌日には消える
(function (root) {
  'use strict';

  // 警告として数える判定結果（hours.js の judge の status）
  var COUNTED = ['closed_day', 'out_of_hours', 'temporarily_closed', 'permanently_closed'];

  function jstDay(now) { return new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10); } // 例 2026-12-09
  function jstMonth(now) { return jstDay(now).slice(0, 7); }                                          // 例 2026-12

  function empty() { return { total: 0, months: {}, day: '', seen: [] }; }

  // 壊れたデータや古い形でも動くように整える
  function normalize(s) {
    var e = empty();
    if (!s || typeof s !== 'object') return e;
    e.total = Math.max(0, Math.floor(Number(s.total) || 0));
    if (s.months && typeof s.months === 'object') {
      Object.keys(s.months).forEach(function (k) {
        var n = Math.floor(Number(s.months[k]) || 0);
        if (/^\d{4}-\d{2}$/.test(k) && n > 0) e.months[k] = n;
      });
    }
    e.day = typeof s.day === 'string' ? s.day : '';
    e.seen = Array.isArray(s.seen) ? s.seen.filter(function (x) { return typeof x === 'string'; }) : [];
    return e;
  }

  function shouldCount(status) { return COUNTED.indexOf(status) >= 0; }

  // 記録する。戻り値 { stats: 新しい記録, counted: 今回数えたか }
  function record(stats, placeId, status, now) {
    var s = normalize(stats);
    if (!placeId || !shouldCount(status)) return { stats: s, counted: false };
    var today = jstDay(now);
    if (s.day !== today) { s.day = today; s.seen = []; }
    if (s.seen.indexOf(placeId) >= 0) return { stats: s, counted: false };
    s.seen.push(placeId);
    s.total += 1;
    var m = jstMonth(now);
    s.months[m] = (s.months[m] || 0) + 1;
    return { stats: s, counted: true };
  }

  // 画面に出す数字
  function summary(stats, now) {
    var s = normalize(stats);
    return { total: s.total, thisMonth: s.months[jstMonth(now)] || 0 };
  }

  var api = { record: record, summary: summary, shouldCount: shouldCount, normalize: normalize, empty: empty };
  root.Savings = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
