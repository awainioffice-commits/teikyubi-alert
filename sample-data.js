// キーなしで動きを確かめるための架空のデータ（実在のお店ではありません）
(function (root) {
  function every(days, oh, ch) { // 毎日 oh時〜ch時（chが小さければ翌日）
    return { periods: days.map(function (d) {
      return { open: { day: d, hour: oh, minute: 0 }, close: { day: ch <= oh ? (d + 1) % 7 : d, hour: ch, minute: 0 } };
    }), weekdayDescriptions: ['月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日', '日曜日'].map(function (n, i) {
      return n + ': ' + (days.indexOf((i + 1) % 7) >= 0 ? oh + '時00分～' + ch + '時00分' : '定休日');
    }) };
  }
  var ALL = [0, 1, 2, 3, 4, 5, 6];
  var base = { lat: 35.6595, lng: 139.7005 };
  function at(dLat, dLng) { return { lat: base.lat + dLat, lng: base.lng + dLng }; }
  function shop(id, name, pos, rating, count, hours, type) {
    return { id: id, name: name, address: '東京都（架空の住所）', lat: pos.lat, lng: pos.lng, rating: rating, ratingCount: count,
      primaryType: type || 'ramen_restaurant', typeLabel: type === 'cafe' ? 'カフェ' : 'ラーメン屋', types: [type || 'ramen_restaurant', 'restaurant', 'food'],
      businessStatus: 'OPERATIONAL', regularOpeningHours: hours, currentOpeningHours: null, mapsUrl: '' };
  }
  root.SAMPLE = {
    search: [
      shop('s1', 'サンプルらーめん本店（木〜日の昼のみ営業）', base, 4.2, 812, every([4, 5, 6, 0], 11, 14)),
      shop('s2', 'サンプル食堂（営業時間の登録なし）', at(0.002, 0.001), 3.9, 40, null),
      Object.assign(shop('s3', 'サンプル麺処（臨時休業中）', at(-0.002, 0.002), 4.0, 120, every(ALL, 11, 22)), { businessStatus: 'CLOSED_TEMPORARILY' })
    ],
    alternatives: [
      shop('a1', '架空ラーメン 一番', at(0.003, 0.002), 4.1, 530, every(ALL, 0, 0)),
      shop('a2', '架空らーめん 二代目', at(-0.004, -0.003), 3.9, 210, every(ALL, 10, 4)),
      shop('a3', '架空中華そば', at(0.006, -0.004), 4.4, 1200, every(ALL, 0, 0)),
      shop('a4', '架空つけ麺（評価3.6）', at(0.001, 0.003), 3.6, 95, every(ALL, 0, 0)),
      shop('a5', '架空ラーメン 遠い店', at(0.03, 0.03), 4.5, 300, every(ALL, 0, 0)),
      shop('a6', '架空ラーメン 休み中', at(0.002, -0.002), 4.3, 400, every([], 11, 20)),
      shop('a7', '架空カフェ', at(-0.001, 0.001), 4.2, 80, every(ALL, 0, 0), 'cafe')
    ]
  };
})(this);
