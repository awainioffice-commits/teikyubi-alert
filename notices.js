// 「お気に入りのお休みお知らせ」の判定（地図や画面に依存しない部分）
// アプリを開いたとき、お気に入りのうち今日・明日お休みのお店を画面上部に出します。
// ・無料枠を節約するため、営業時間の取得は「1店につき1日1回」まで。
//   その日の判定結果（お店のIDと「休み／営業」の印だけ）を端末内に覚えておき、
//   同じ日に何度アプリを開いても取得し直さない。翌日になったら捨てる。
// ・営業時間そのものは保存しない。
(function (root) {
  'use strict';

  var CLOSED = ['closed', 'temporarily_closed', 'permanently_closed'];

  function jstDay(now) { return new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10); } // 例 2026-12-09

  // お店1件の今日・明日の状況を、保存用の小さな形にする
  // Hours: hours.js（dayInfo を使う）
  function entryFromPlace(id, place, now, Hours) {
    var a = Hours.dayInfo(place, now, now);
    var b = Hours.dayInfo(place, new Date(now.getTime() + 86400000), now);
    return { id: id, t: a.status, ts: !!a.special, m: b.status, ms: !!b.special };
  }

  // 保存してある判定結果を読む。日付が今日でなければ空にする（翌日には捨てる）
  function normalizeCache(c, now) {
    var today = jstDay(now);
    if (!c || typeof c !== 'object' || c.day !== today || !Array.isArray(c.entries)) return { day: today, entries: [] };
    return { day: today, entries: c.entries.filter(function (e) { return e && typeof e.id === 'string'; }) };
  }

  // まだ今日の判定がないお気に入り（＝営業時間を取りに行く必要があるもの）
  function missingIds(cache, favIds) {
    var have = cache.entries.map(function (e) { return e.id; });
    return favIds.filter(function (id) { return have.indexOf(id) < 0; });
  }

  // 判定結果を追加・更新する
  function upsert(cache, entry) {
    var list = cache.entries.filter(function (e) { return e.id !== entry.id; });
    list.push(entry);
    return { day: cache.day, entries: list };
  }

  // お知らせに出す文。お休みでなければ null
  function message(e) {
    if (e.t === 'permanently_closed' || e.m === 'permanently_closed') return '閉業しています';
    if (e.t === 'temporarily_closed' || e.m === 'temporarily_closed') return '臨時休業中';
    var t = CLOSED.indexOf(e.t) >= 0, m = CLOSED.indexOf(e.m) >= 0;
    if (t && m) return '今日・明日ともお休み';
    if (t) return e.ts ? '今日はお休み（祝日など）' : '今日は定休日';
    if (m) return e.ms ? '明日はお休み（祝日など）' : '明日は定休日';
    return null;
  }

  // 画面に出す一覧。favs: [{ id, name, color }] の順番を保ち、今日お休みのお店を先にする
  function items(cache, favs) {
    var list = [];
    favs.forEach(function (f) {
      var e = cache.entries.filter(function (x) { return x.id === f.id; })[0];
      if (!e) return;
      var text = message(e);
      if (!text) return;
      var today = CLOSED.indexOf(e.t) >= 0;
      list.push({ id: f.id, name: f.name, color: f.color, text: text, today: today });
    });
    return list.filter(function (x) { return x.today; }).concat(list.filter(function (x) { return !x.today; }));
  }

  var api = { jstDay: jstDay, entryFromPlace: entryFromPlace, normalizeCache: normalizeCache, missingIds: missingIds, upsert: upsert, message: message, items: items };
  root.Notices = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
