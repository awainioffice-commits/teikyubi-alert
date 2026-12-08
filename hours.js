// 営業時間の判定ロジック（地図や画面に依存しない部分）
// 日本国内のみが対象なので、時刻はすべて日本時間（UTC+9）として扱います。
(function (root) {
  'use strict';

  var WEEK = 7 * 24 * 60; // 1週間の分数
  var JST_OFFSET = 9 * 60;
  var DAY_NAMES = ['日', '月', '火', '水', '木', '金', '土'];

  // Date → 日本時間での {曜日, 週内の分, 日付の文字列}
  function jstParts(date) {
    var d = new Date(date.getTime() + JST_OFFSET * 60000);
    return {
      day: d.getUTCDay(),
      minuteOfDay: d.getUTCHours() * 60 + d.getUTCMinutes(),
      minuteOfWeek: d.getUTCDay() * 1440 + d.getUTCHours() * 60 + d.getUTCMinutes(),
      month: d.getUTCMonth() + 1,
      date: d.getUTCDate()
    };
  }

  // 営業時間データ（periods）を、週内の分の区間 [開始, 終了) の一覧にする
  // 日またぎ（例: 18:00〜翌2:00）は終了が開始より前になるので1週間分を足す
  function toIntervals(hours) {
    if (!hours || !hours.periods || hours.periods.length === 0) return null;
    var list = [];
    hours.periods.forEach(function (p) {
      if (!p || !p.open) return;
      var start = p.open.day * 1440 + (p.open.hour || 0) * 60 + (p.open.minute || 0);
      if (!p.close) {
        // close がない = 24時間営業
        list.push([0, WEEK, true]);
        return;
      }
      var end = p.close.day * 1440 + (p.close.hour || 0) * 60 + (p.close.minute || 0);
      if (end <= start) end += WEEK;
      list.push([start, end, false]);
    });
    return list.length ? list : null;
  }

  function isOpenAt(intervals, m) {
    return intervals.some(function (iv) {
      return (m >= iv[0] && m < iv[1]) || (m + WEEK >= iv[0] && m + WEEK < iv[1]);
    });
  }

  // その日（0:00〜24:00）に営業時間が少しでもあるか（前日からの深夜営業の続きは除く）
  function hasHoursOnDay(intervals, day) {
    var dayStart = day * 1440, dayEnd = dayStart + 1440;
    return intervals.some(function (iv) {
      if (iv[2]) return true;
      var s = iv[0] % WEEK;
      return s >= dayStart && s < dayEnd;
    });
  }

  // 次に開く時刻まで何分後か
  function minutesUntilNextOpen(intervals, m) {
    var best = null;
    intervals.forEach(function (iv) {
      var s = iv[0] % WEEK;
      var diff = s - m;
      if (diff <= 0) diff += WEEK;
      if (best === null || diff < best) best = diff;
    });
    return best;
  }

  // 営業中のとき、閉店まで何分か（24時間営業なら null）。続けて営業する区間もつなげて数える
  var CLOSING_SOON = 60;
  function minutesUntilClose(intervals, m) {
    var t = m, guard = 0;
    while (guard++ < 20) {
      var hit = null;
      for (var i = 0; i < intervals.length; i++) {
        var iv = intervals[i];
        if (iv[2]) return null;
        if (t >= iv[0] && t < iv[1]) { hit = iv[1]; break; }
        if (t + WEEK >= iv[0] && t + WEEK < iv[1]) { hit = iv[1] - WEEK; break; }
        if (t - WEEK >= iv[0] && t - WEEK < iv[1]) { hit = iv[1] + WEEK; break; }
      }
      if (hit === null) return t - m;
      t = hit;
    }
    return null;
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function formatJst(date, withDate) {
    var p = jstParts(date);
    var hm = Math.floor(p.minuteOfDay / 60) + ':' + pad(p.minuteOfDay % 60);
    if (!withDate) return hm;
    return p.month + '/' + p.date + '(' + DAY_NAMES[p.day] + ') ' + hm;
  }

  // 予定日時がその週（今から7日以内）なら「今週の実際の営業時間」（祝日や臨時の変更を含む）を使う
  function pickHours(place, when, now) {
    var diffDays = (when.getTime() - now.getTime()) / 86400000;
    if (place.currentOpeningHours && place.currentOpeningHours.periods &&
        place.currentOpeningHours.periods.length && diffDays > -1 && diffDays < 6) {
      return { hours: place.currentOpeningHours, special: true };
    }
    return { hours: place.regularOpeningHours, special: false };
  }

  // 営業時間の判定本体
  // place: { businessStatus, regularOpeningHours, currentOpeningHours }
  // when: 行く予定の日時（Date）, now: 現在（Date）
  // 戻り値: { status, title, message, nextOpen }
  //   status: 'open' | 'closed_day'(定休日) | 'out_of_hours'(営業時間外) |
  //           'temporarily_closed'(臨時休業) | 'permanently_closed'(閉業) | 'unknown'(営業時間の情報なし)
  function judge(place, when, now) {
    now = now || new Date();
    var status = place.businessStatus;
    if (status === 'CLOSED_TEMPORARILY') {
      return { status: 'temporarily_closed', title: '臨時休業中です',
        message: 'このお店は現在「臨時休業」と登録されています。再開時期はお店に直接ご確認ください。' };
    }
    if (status === 'CLOSED_PERMANENTLY') {
      return { status: 'permanently_closed', title: '閉業しています',
        message: 'このお店は「閉業」と登録されています。' };
    }

    var picked = pickHours(place, when, now);
    var intervals = toIntervals(picked.hours);
    if (!intervals) {
      return { status: 'unknown', title: 'お問い合わせください',
        message: '営業時間の情報が登録されていません。行く前にお店へ直接お問い合わせください。' };
    }

    var p = jstParts(when);
    var note = '';
    if (picked.special) {
      var regular = toIntervals(place.regularOpeningHours);
      if (regular && hasHoursOnDay(regular, p.day) !== hasHoursOnDay(intervals, p.day)) {
        note = '（祝日などのため、この日はいつもと営業日が異なります）';
      }
    }

    if (isOpenAt(intervals, p.minuteOfWeek)) {
      var left = minutesUntilClose(intervals, p.minuteOfWeek);
      if (left !== null && left <= CLOSING_SOON) {
        var closeAt = new Date(Math.floor((when.getTime() + left * 60000) / 60000) * 60000);
        return { status: 'open', closingSoon: left, title: 'まもなく閉店です',
          message: 'あと約' + left + '分で閉店します（' + formatJst(closeAt, false) + '閉店）。ラストオーダーはもっと早いことがあります。' + note };
      }
      return { status: 'open', title: '営業中です', message: '予定の時間は営業時間内です。' + note };
    }

    var until = minutesUntilNextOpen(intervals, p.minuteOfWeek);
    var nextOpen = until === null ? null : new Date(when.getTime() + until * 60000);
    // 分単位にそろえる
    if (nextOpen) nextOpen = new Date(Math.floor(nextOpen.getTime() / 60000) * 60000);
    var nextText = nextOpen ? '次の営業開始は ' + formatJst(nextOpen, true) + ' です。' : '';

    if (!hasHoursOnDay(intervals, p.day)) {
      return { status: 'closed_day', title: 'この日は定休日です',
        message: DAY_NAMES[p.day] + '曜日はお休みです。' + note + nextText, nextOpen: nextOpen };
    }
    return { status: 'out_of_hours', title: '営業時間外です',
      message: '予定の時間（' + formatJst(when, false) + '）は営業していません。' + note + nextText, nextOpen: nextOpen };
  }

  // 予定日の曜日の営業時間の文字列（例: "11時00分～15時00分"）
  function hoursTextForDay(place, when, now) {
    var picked = pickHours(place, when, now || new Date());
    var h = picked.hours;
    if (!h || !h.weekdayDescriptions || h.weekdayDescriptions.length !== 7) return '';
    // weekdayDescriptions は月曜はじまり
    var day = jstParts(when).day;
    return h.weekdayDescriptions[(day + 6) % 7];
  }

  // 2地点間の直線距離（メートル）
  function distanceMeters(a, b) {
    var R = 6371000, rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  // 所要時間の目安（分）。無料枠を節約するため経路検索は使わず、直線距離から見積もる
  // 道のりは直線の約1.3倍、徒歩は分速80m、車は市街地を想定して分速400m（時速24km）
  var SPEED = { walk: 80, car: 400 };
  function estimateMinutes(meters, mode) {
    return Math.max(1, Math.round(meters * 1.3 / SPEED[mode]));
  }

  // カレンダー用：その日1日の営業状況
  // 戻り値 { status: 'open'|'closed'|'unknown'|'temporarily_closed'|'permanently_closed', text, special }
  function dayInfo(place, day, now) {
    if (place.businessStatus === 'CLOSED_TEMPORARILY') return { status: 'temporarily_closed', text: '臨時休業中' };
    if (place.businessStatus === 'CLOSED_PERMANENTLY') return { status: 'permanently_closed', text: '閉業' };
    var noon = new Date(Math.floor((day.getTime() + JST_OFFSET * 60000) / 86400000) * 86400000 - JST_OFFSET * 60000 + 12 * 3600000);
    var picked = pickHours(place, noon, now || new Date());
    var intervals = toIntervals(picked.hours);
    if (!intervals) return { status: 'unknown', text: '営業時間の情報なし' };
    var d = jstParts(noon).day;
    var text = hoursTextForDay(place, noon, now).replace(/^.+?: /, '');
    var special = false;
    if (picked.special) {
      var regular = toIntervals(place.regularOpeningHours);
      special = !!regular && hasHoursOnDay(regular, d) !== hasHoursOnDay(intervals, d);
    }
    if (!hasHoursOnDay(intervals, d)) return { status: 'closed', text: special ? 'お休み（祝日など特別）' : '定休日', special: special };
    return { status: 'open', text: text || '営業日', special: special };
  }

  var api = {
    dayInfo: dayInfo,
    judge: judge, toIntervals: toIntervals, isOpenAt: isOpenAt, jstParts: jstParts,
    formatJst: formatJst, hoursTextForDay: hoursTextForDay, distanceMeters: distanceMeters,
    estimateMinutes: estimateMinutes, SPEED: SPEED, DAY_NAMES: DAY_NAMES
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Hours = api;
})(this);
