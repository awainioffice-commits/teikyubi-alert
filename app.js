// 定休日アラート 本体
(function () {
  'use strict';
  var H = window.Hours;
  var NT = window.Notices;

  // ===== 無料枠に収めるための固定ルール =====
  // ・お店の検索は1回につき最大5件（SEARCH_SIZE）
  // ・代わりのお店の検索は1回（足りないときだけ、ジャンルを広げてもう1回）
  // ・経路検索（所要時間の計算）やリアルタイム渋滞は使わず、直線距離から目安を出す
  var SEARCH_SIZE = 5;
  var ALT_SIZE = 20;
  var LIMIT_MIN = { walk: 20, car: 30 };
  var FIELDS = ['id', 'displayName', 'formattedAddress', 'location', 'rating', 'userRatingCount',
    'primaryType', 'primaryTypeDisplayName', 'types', 'businessStatus',
    'regularOpeningHours', 'currentOpeningHours', 'googleMapsURI'];
  var FOOD_TYPES = ['restaurant', 'food', 'cafe', 'bar', 'bakery', 'meal_takeaway'];

  // 短いリンク変換サーバー（Cloudflare Worker）のアドレス。作成後にここへ入れると、全端末で設定なしに使える
  var DEFAULT_EXPANDER = 'https://teikyubi-link.awaini-office.workers.dev/';

  var LS = {
    key: 'teikyubi.apiKey', favs: 'teikyubi.favorites', expander: 'teikyubi.expander', base: 'teikyubi.base', travel: 'teikyubi.travel', dismissed: 'teikyubi.dismissed', sort: 'teikyubi.sort', saved: 'teikyubi.saved',
    notice: 'teikyubi.notice', noticeHidden: 'teikyubi.noticeHidden'
  };
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 保存できなくても動く */ } }

  var state = {
    demo: false,
    maps: null,          // { Map, Place, AdvancedMarkerElement, PinElement }
    map: null,
    markers: [],
    shop: null,          // 選んだお店
    altCache: {},        // 代わりのお店の検索結果（お店×移動手段ごと）
    sort: lsGet(LS.sort, 'distance'),
    dismissed: lsGet(LS.dismissed, []),
    favs: lsGet(LS.favs, []),   // [{ id, name, color }]（端末内に保存するのはお店のIDと名前だけ）
    favDetails: {},
    favErrors: {},             // 営業時間など（開いている間だけ覚えておく）
    calMonth: null,             // 表示中の月 { y, m }
    calSelected: null
  };

  var $ = function (id) { return document.getElementById(id); };
  function show(el, on) { el.classList.toggle('hidden', !on); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ===== 地図の読み込み =====
  function loadMaps(key) {
    return new Promise(function (resolve, reject) {
      window.gm_authFailure = function () {
        openSettings();
        showError('APIキーが使えませんでした（' + keyHint(key) + '）。「設定」でキー全体を貼り直してください。');
      };
      window.__teikyubiMapsReady = function () {
        Promise.all([
          google.maps.importLibrary('maps'),
          google.maps.importLibrary('places'),
          google.maps.importLibrary('marker')
        ]).then(function (libs) {
          resolve({ Map: libs[0].Map, Place: libs[1].Place, AdvancedMarkerElement: libs[2].AdvancedMarkerElement, PinElement: libs[2].PinElement });
        }, reject);
      };
      var s = document.createElement('script');
      s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) +
        '&v=weekly&language=ja&region=JP&loading=async&callback=__teikyubiMapsReady';
      s.async = true;
      s.onerror = function () { reject(new Error('地図を読み込めませんでした。インターネット接続を確認してください。')); };
      document.head.appendChild(s);
    });
  }

  function ensureMap(center) {
    var el = $('map');
    show(el, true);
    if (state.demo) {
      el.classList.add('map-placeholder');
      el.textContent = 'サンプルモードでは地図は表示されません（APIキーを設定すると、ここに地図が出ます）';
      return;
    }
    if (!state.map) {
      state.map = new state.maps.Map(el, { center: center, zoom: 16, mapId: 'DEMO_MAP_ID', gestureHandling: 'greedy', mapTypeControl: false, streetViewControl: false });
    }
  }

  function clearMarkers() { state.markers.forEach(function (m) { m.map = null; }); state.markers = []; }

  function addMarker(p, label, color) {
    if (state.demo || !state.map) return;
    var pin = new state.maps.PinElement({ glyph: label, background: color, borderColor: '#fff', glyphColor: '#fff' });
    var m = new state.maps.AdvancedMarkerElement({ map: state.map, position: { lat: p.lat, lng: p.lng }, content: pin.element, title: p.name });
    state.markers.push(m);
  }

  // ===== Googleの検索結果を扱いやすい形にそろえる =====
  function plainHours(h) {
    if (!h) return null;
    return {
      periods: (h.periods || []).map(function (p) {
        return { open: p.open ? { day: p.open.day, hour: p.open.hour, minute: p.open.minute } : null,
          close: p.close ? { day: p.close.day, hour: p.close.hour, minute: p.close.minute } : null };
      }),
      weekdayDescriptions: h.weekdayDescriptions || []
    };
  }
  function normalize(pl) {
    return {
      id: pl.id, name: pl.displayName, address: pl.formattedAddress,
      lat: pl.location ? pl.location.lat() : null, lng: pl.location ? pl.location.lng() : null,
      rating: pl.rating, ratingCount: pl.userRatingCount,
      primaryType: pl.primaryType, typeLabel: pl.primaryTypeDisplayName, types: pl.types || [],
      businessStatus: pl.businessStatus,
      regularOpeningHours: plainHours(pl.regularOpeningHours), currentOpeningHours: plainHours(pl.currentOpeningHours),
      mapsUrl: pl.googleMapsURI
    };
  }

  function searchText(req) {
    var base = { fields: state.noRating ? FIELDS.filter(function (f) { return f !== 'rating' && f !== 'userRatingCount'; }) : FIELDS, language: 'ja', region: 'jp' };
    for (var k in req) base[k] = req[k];
    return state.maps.Place.searchByText(base).then(function (res) {
      return (res.places || []).map(normalize).filter(function (p) { return p.lat !== null; });
    }, function (e) {
      // キーの種類によって評価（rating）が取れない場合に備え、評価なしでもう一度だけ試す
      var t = String(e && (e.message || e));
      if (!state.noRating && !/RESOURCE_EXHAUSTED|quota|429|API key/i.test(t) && /field|rating|PERMISSION|403|INVALID_ARGUMENT/i.test(t)) {
        state.noRating = true;
        return searchText(req);
      }
      throw e;
    });
  }

  // ===== 画面の操作 =====
  function getWhen() {
    var later = document.querySelector('input[name=when]:checked').value === 'later';
    var v = $('whenInput').value;
    if (later && v) return { date: new Date(v + ':00+09:00'), isNow: false };
    return { date: new Date(), isNow: true };
  }
  function getTravel() { return document.querySelector('input[name=travel]:checked').value; }
  function getBase() { var r = document.querySelector('input[name=base]:checked'); return r ? r.value : 'shop'; }

  // 代わりのお店を探す起点（お店の周り／今いる場所）
  function getOrigin(p) {
    var shopOrigin = { lat: p.lat, lng: p.lng, label: '予定していたお店から', here: false };
    if (getBase() !== 'here') return Promise.resolve(shopOrigin);
    if (state.demo) return Promise.resolve({ lat: p.lat + 0.004, lng: p.lng - 0.003, label: '今いる場所（サンプル）から', here: true });
    if (state.here && Date.now() - state.here.at < 5 * 60000) return Promise.resolve(state.here.pos);
    if (!navigator.geolocation) {
      shopOrigin.warn = 'この端末では現在地が使えないため、予定していたお店の周りで探しました。';
      return Promise.resolve(shopOrigin);
    }
    return new Promise(function (resolve) {
      navigator.geolocation.getCurrentPosition(function (pos) {
        var o = { lat: pos.coords.latitude, lng: pos.coords.longitude, label: '今いる場所から', here: true };
        state.here = { at: Date.now(), pos: o };
        resolve(o);
      }, function () {
        shopOrigin.warn = '現在地を取得できなかったため（位置情報の利用が許可されていない可能性があります）、予定していたお店の周りで探しました。';
        resolve(shopOrigin);
      }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
    });
  }

  function showError(msg) { var e = $('error'); e.textContent = msg; show(e, !!msg); }

  function apiErrorMessage(err) {
    var t = String(err && (err.message || err));
    if (/RESOURCE_EXHAUSTED|quota|429|OVER_QUERY_LIMIT/i.test(t)) {
      return '今日の無料で使える回数の上限に達しました。お試し用キー（Maps Demo Key）は翌日になると自動で回復します。';
    }
    if (/API key not valid|InvalidKey/i.test(t)) {
      openSettings();
      return 'この端末に保存されているAPIキーが正しくありません（' + keyHint(lsGet(LS.key, '')) + '）。キーは端末ごとに保存されるため、スマホではパソコンとは別に貼り付けが必要です。「設定」でキー全体を貼り直してください。';
    }
    if (/API key|PERMISSION_DENIED|REQUEST_DENIED|403/i.test(t)) {
      return 'APIキーでこの機能が使えませんでした。「設定」でキーを確認してください。（詳細: ' + t.slice(0, 120) + '）';
    }
    return '検索に失敗しました。少し待ってからもう一度お試しください。（詳細: ' + t.slice(0, 120) + '）';
  }

  function stars(p) {
    if (p.rating == null) return '<span class="meta">評価なし</span>';
    return '<span class="stars">★' + p.rating.toFixed(1) + '</span> <span class="meta">(' + (p.ratingCount || 0) + '件)</span>';
  }

  function directionsUrl(p, mode) {
    return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(p.lat + ',' + p.lng) +
      (p.id && !state.demo ? '&destination_place_id=' + encodeURIComponent(p.id) : '') +
      '&travelmode=' + (mode === 'car' ? 'driving' : 'walking');
  }

  // 検索
  function onSearch(ev) {
    ev.preventDefault();
    var raw = $('query').value.trim();
    if (!raw) return;
    showError('');
    resetResult();
    var parsed = Share.parseShared(raw);
    if (parsed.shortOnly) {
      var ex = getExpander();
      if (!ex) {
        showError('短いリンク（maps.app.goo.gl）だけでは、お店を読み取れません。Googleマップの「共有」で店名ごとコピーして貼り付けるか、店名を入力してください。（「設定」で変換サーバーを登録すると、短いリンクだけでも使えます）');
        return;
      }
      setBusy(true);
      expandShort(ex, parsed.shortUrl).then(function (longUrl) {
        setBusy(false);
        var again = Share.parseShared(longUrl);
        if (again.query && !again.shortOnly && !again.unreadable) runSearch(again);
        else showError('このリンクからはお店を読み取れませんでした。店名を入力して検索してください。');
      }, function (msg) { setBusy(false); showError(msg); });
      return;
    }
    if (parsed.unreadable) {
      showError('このリンクからはお店を読み取れませんでした。店名を入力して検索してください。');
      return;
    }
    runSearch(parsed);
  }

  function getExpander() { return lsGet(LS.expander, '') || DEFAULT_EXPANDER; }

  // 短いリンクを、変換サーバーに頼んで長いリンクに戻す
  function expandShort(base, shortUrl) {
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, 10000);
    return fetch(base + '?url=' + encodeURIComponent(shortUrl), { signal: ctl.signal })
      .then(function (res) {
        return res.json().then(function (d) {
          if (res.ok && d.url) return d.url;
          throw new Error((d && d.error) || 'error');
        });
      })
      .catch(function (e) {
        var m = String((e && e.message) || e);
        throw (m === 'not_short_link')
          ? 'Googleマップの短いリンクではないようです。店名を入力して検索してください。'
          : '短いリンクを変換できませんでした（変換サーバーに接続できないか、リンクが古い可能性があります）。店名を入力して検索してください。';
      })
      .then(function (v) { clearTimeout(timer); return v; }, function (m) { clearTimeout(timer); throw m; });
  }

  function runSearch(parsed) {
    var q = parsed.query;
    if (parsed.isShared) $('query').value = q;
    if (state.demo) { renderCandidates(SAMPLE.search); return; }
    if (!state.maps) { showError('先に「設定」でAPIキーを保存してください。'); openSettings(); return; }
    setBusy(true);
    var req = { textQuery: q, maxResultCount: SEARCH_SIZE };
    if (parsed.lat != null) req.locationBias = { center: { lat: parsed.lat, lng: parsed.lng }, radius: 300 };
    searchText(req)
      .then(function (list) {
        if (!list.length) { showError('「' + q + '」に合うお店が見つかりませんでした。地名を足すなど、言葉を変えてお試しください。'); return; }
        if (list.length === 1) selectShop(list[0]); else renderCandidates(list);
      })
      .catch(function (e) { showError(apiErrorMessage(e)); })
      .then(function () { setBusy(false); });
  }

  function setBusy(on) {
    var b = document.querySelector('#searchForm button[type=submit]');
    b.disabled = on; b.textContent = on ? '検索中…' : '検索';
  }

  function resetResult() {
    show($('candidates'), false); show($('banner'), false); show($('shop'), false); show($('alts'), false);
    clearMarkers();
  }

  function renderCandidates(list) {
    var ul = $('candidateList');
    ul.innerHTML = '';
    list.forEach(function (p) {
      var li = document.createElement('li');
      li.innerHTML = '<button type="button" class="cand-btn"><span class="place-name">' + esc(p.name) + '</span><br><span class="meta">' + esc(p.address || '') + '</span></button>';
      li.querySelector('button').addEventListener('click', function () { selectShop(p); });
      ul.appendChild(li);
    });
    show($('candidates'), true);
  }

  function selectShop(p) {
    state.shop = p;
    show($('candidates'), false);
    render();
  }

  // 判定結果と代わりのお店を表示（予定日時や移動手段を変えたときも呼ばれる）
  function render() {
    var p = state.shop;
    if (!p) return;
    var when = getWhen();
    var r = H.judge(p, when.date, new Date());

    // バナー
    var banner = $('banner');
    banner.className = 'banner ' + (r.status === 'open' ? (r.closingSoon ? 'banner-warn' : 'banner-ok') : (r.status === 'unknown' ? 'banner-warn' : 'banner-alert'));
    var head = when.isNow ? '' : H.formatJst(when.date, true) + ' の予定 → ';
    if (when.isNow && r.status === 'closed_day') r.title = '今日は定休日です';
    banner.innerHTML = '<strong>' + (r.status === 'open' && !r.closingSoon ? '' : '⚠ ') + esc(head + r.title) + '</strong>' + esc(r.message);
    // 無駄足を防いだ回数（休み・営業時間外の警告を出したら記録。同じお店は1日1回まで。サンプルは数えない）
    if (Savings.shouldCount(r.status)) {
      var note = 'サンプルのお店なので「無駄足を防いだ回数」には数えません';
      if (!state.demo) {
        var rec = Savings.record(lsGet(LS.saved, null), p.id, r.status, new Date());
        if (rec.counted) { lsSet(LS.saved, rec.stats); renderSaved(true); }
        note = rec.counted ? '「無駄足を防いだ回数」を1回増やしました' : 'このお店は今日すでに「無駄足を防いだ回数」に数えています';
      }
      banner.insertAdjacentHTML('beforeend', '<span class="saved-note">' + esc(note) + '</span>');
    }
    show(banner, true);

    // お店の情報
    var hoursLine = H.hoursTextForDay(p, when.date, new Date());
    $('shop').innerHTML =
      '<div class="place-name">' + esc(p.name) + '</div>' +
      '<div class="meta">' + esc(p.address || '') + '</div>' +
      '<div>' + stars(p) + (p.typeLabel ? ' <span class="meta">・' + esc(p.typeLabel) + '</span>' : '') + '</div>' +
      (hoursLine ? '<div class="meta">この日の営業時間：' + esc(hoursLine.replace(/^.+?: /, '')) + '</div>' : '') +
      '<div class="actions"><a class="btn primary" target="_blank" rel="noopener" href="' + esc(directionsUrl(p, getTravel())) + '">Googleマップでルートを見る</a>' +
      '<button type="button" id="favToggle" class="fav-btn">' + (isFav(p.id) ? '★ お気に入り登録済み（外す）' : '☆ お気に入りに追加') + '</button></div>';
    $('favToggle').addEventListener('click', function () { toggleFav(p); render(); });
    show($('shop'), true);

    ensureMap({ lat: p.lat, lng: p.lng });
    clearMarkers();
    addMarker(p, '!', r.status === 'open' ? '#188038' : '#d93025');
    if (state.map) { state.map.setCenter({ lat: p.lat, lng: p.lng }); state.map.setZoom(16); }

    if (r.status === 'open' && !r.closingSoon) { show($('alts'), false); return; }
    loadAlternatives(p, when);
  }

  // 「無駄足を防いだ回数」の表示
  function renderSaved(bump) {
    var sum = Savings.summary(lsGet(LS.saved, null), new Date());
    $('savedMonth').textContent = sum.thisMonth;
    $('savedTotal').textContent = sum.total;
    if (bump) { var c = $('savedCard'); c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump'); }
  }

  // ===== 代わりのお店 =====
  function fetchAltCandidates(p, origin, travel, when, broad) {
    var cacheKey = p.id + '|' + origin.lat.toFixed(3) + ',' + origin.lng.toFixed(3) + '|' + travel + '|' + (when.isNow ? 'now' : 'later') + '|' + (broad ? 'broad' : 'genre');
    if (state.altCache[cacheKey]) return Promise.resolve(state.altCache[cacheKey]);
    if (state.demo) { state.altCache[cacheKey] = SAMPLE.alternatives; return Promise.resolve(SAMPLE.alternatives); }

    // 探す範囲：所要時間の上限×1.5倍（条件をゆるめたとき用）までの四角形
    var meters = LIMIT_MIN[travel] * H.SPEED[travel] / 1.3 * 1.5;
    var dLat = meters / 111000, dLng = meters / (111000 * Math.cos(origin.lat * Math.PI / 180));
    var req = {
      maxResultCount: ALT_SIZE,
      locationRestriction: { north: origin.lat + dLat, south: origin.lat - dLat, east: origin.lng + dLng, west: origin.lng - dLng }
    };
    if (when.isNow) req.isOpenNow = true;
    var isFood = (p.types || []).some(function (t) { return FOOD_TYPES.indexOf(t) >= 0; });
    if (broad) {
      req.textQuery = isFood ? '飲食店' : 'お店';
    } else {
      req.textQuery = p.typeLabel || p.primaryType || (isFood ? '飲食店' : 'お店');
      if (p.primaryType) req.includedType = p.primaryType;
    }
    var run = searchText(req).catch(function (e) {
      // 種類の指定が受け付けられなかったときは、指定なしでもう一度
      if (req.includedType) { delete req.includedType; return searchText(req); }
      throw e;
    });
    return run.then(function (list) { state.altCache[cacheKey] = list; return list; });
  }

  function loadAlternatives(p, when) {
    var travel = getTravel();
    var token = state.altToken = (state.altToken || 0) + 1; // 古い検索結果で上書きしないための目印
    show($('alts'), true);
    $('altList').innerHTML = '<li class="meta">近くのお店を探しています…</li>';
    $('altsNote').textContent = '';

    var origin;
    getOrigin(p).then(function (o) {
      origin = o;
      return fetchAltCandidates(p, origin, travel, when, false);
    }).then(function (list) {
      var res = pickAlternatives(p, origin, list, travel, when, false);
      if (res.items.length >= 3) return res;
      return fetchAltCandidates(p, origin, travel, when, true).then(function (broadList) {
        var merged = list.concat(broadList.filter(function (b) { return !list.some(function (a) { return a.id === b.id; }); }));
        return pickAlternatives(p, origin, merged, travel, when, true);
      });
    }).then(function (res) {
      if (token !== state.altToken) return;
      res.origin = origin;
      if (origin.warn) res.note = origin.warn + (res.note ? ' ' + res.note : '');
      state.lastAlts = res;
      renderAlternatives(res, travel);
    }).catch(function (e) {
      $('altList').innerHTML = '';
      $('altsNote').textContent = apiErrorMessage(e);
    });
  }

  // 条件に合うお店を選ぶ。3件に満たなければ、条件を少しずつゆるめる
  function pickAlternatives(shop, origin, list, travel, when, broadAllowed) {
    var limit = LIMIT_MIN[travel];
    var pool = list.filter(function (q) {
      return q.id !== shop.id && state.dismissed.indexOf(q.id) < 0 &&
        (function (j) { return j.status === 'open' && !(j.closingSoon && j.closingSoon <= 30); })(H.judge(q, when.date, new Date()));
    }).map(function (q) {
      var m = H.distanceMeters(origin, q);
      return { place: q, meters: m, minutes: H.estimateMinutes(m, travel),
        sameGenre: !shop.primaryType || (q.types || []).indexOf(shop.primaryType) >= 0 || q.primaryType === shop.primaryType };
    });

    var wide = Math.round(limit * 1.5);
    var steps = [
      { genre: true, max: limit, rating: 3.8, note: '' },
      { genre: true, max: limit, rating: 3.5, note: '条件に合うお店が少ないため、評価の条件を3.5以上にゆるめました。' },
      { genre: true, max: wide, rating: 3.5, note: '条件に合うお店が少ないため、評価3.5以上・' + modeLabel(travel) + '約' + wide + '分までに広げました。' }
    ];
    if (broadAllowed) {
      steps.push({ genre: false, max: wide, rating: 3.5, note: '同じジャンルのお店が少ないため、ほかのジャンルも含めて探しました（評価3.5以上・' + modeLabel(travel) + '約' + wide + '分まで）。' });
      steps.push({ genre: false, max: wide, rating: 0, note: '条件に合うお店が少ないため、評価の条件を外して探しました（' + modeLabel(travel) + '約' + wide + '分まで）。' });
    }
    if (state.noRating) {
      steps.forEach(function (s) { s.rating = 0; });
      steps[0].note = '※このAPIキーでは評価の情報が取れないため、評価での絞り込みはしていません。';
    }
    var best = { items: [], note: '' };
    for (var i = 0; i < steps.length; i++) {
      var s = steps[i];
      var items = pool.filter(function (x) {
        return (!s.genre || x.sameGenre) && x.minutes <= s.max && (s.rating === 0 || (x.place.rating || 0) >= s.rating);
      });
      if (items.length > best.items.length) best = { items: items, note: s.note };
      if (items.length >= 3) return { items: items, note: s.note };
    }
    if (!best.items.length) best.note = '近くで営業中のお店が見つかりませんでした。行く日時や移動手段を変えてお試しください。';
    else best.note = (best.note ? best.note + ' ' : '') + '条件に合うお店は ' + best.items.length + ' 件だけでした。';
    return best;
  }

  function modeLabel(t) { return t === 'car' ? '車で' : '徒歩'; }

  function renderAlternatives(res, travel) {
    var items = res.items.slice();
    if (state.sort === 'rating') items.sort(function (a, b) { return (b.place.rating || 0) - (a.place.rating || 0) || a.meters - b.meters; });
    else items.sort(function (a, b) { return a.meters - b.meters; });
    items = items.slice(0, 10);

    document.querySelectorAll('.seg').forEach(function (b) { b.classList.toggle('active', b.dataset.sort === state.sort); });
    $('altsNote').textContent = '距離と時間は' + (res.origin ? res.origin.label : '予定していたお店から') + 'の目安です。' + (res.note ? ' ' + res.note : '');
    var ul = $('altList');
    ul.innerHTML = '';

    // 地図の目印を描き直す（選んだお店の目印は残す）
    state.markers.slice(1).forEach(function (m) { m.map = null; });
    state.markers = state.markers.slice(0, 1);

    var when = getWhen();
    if (res.origin && res.origin.here) addMarker({ lat: res.origin.lat, lng: res.origin.lng, name: '今いる場所' }, '今', '#5f6368');
    items.forEach(function (x, i) {
      var p = x.place;
      var hoursLine = H.hoursTextForDay(p, when.date, new Date()).replace(/^.+?: /, '');
      var li = document.createElement('li');
      li.innerHTML =
        '<div><span class="num">' + (i + 1) + '</span><span class="place-name">' + esc(p.name) + '</span></div>' +
        '<div>' + stars(p) + ' <span class="meta">・' + modeLabel(travel) + '約' + x.minutes + '分（' + (x.meters >= 1000 ? (x.meters / 1000).toFixed(1) + 'km' : Math.round(x.meters) + 'm') + '）' +
        (p.typeLabel ? '・' + esc(p.typeLabel) : '') + '</span></div>' +
        (hoursLine ? '<div class="meta">営業時間：' + esc(hoursLine) + '</div>' : '') +
        '<div class="actions"><a class="btn primary" target="_blank" rel="noopener" href="' + esc(directionsUrl(p, travel)) + '">ここに行く（Googleマップ）</a>' +
        '<button type="button" class="dismiss">このお店は表示しない</button></div>';
      li.querySelector('.dismiss').addEventListener('click', function () {
        state.dismissed.push(p.id);
        lsSet(LS.dismissed, state.dismissed);
        render();
      });
      ul.appendChild(li);
      addMarker(p, String(i + 1), '#1a73e8');
    });
    show($('resetDismissed'), state.dismissed.length > 0);

    if (state.map && items.length) {
      var b = new google.maps.LatLngBounds();
      b.extend({ lat: state.shop.lat, lng: state.shop.lng });
      items.forEach(function (x) { b.extend({ lat: x.place.lat, lng: x.place.lng }); });
      if (res.origin && res.origin.here) b.extend({ lat: res.origin.lat, lng: res.origin.lng });
      state.map.fitBounds(b, 40);
    }
  }


  // ===== お気に入りカレンダー =====
  var COLORS = ['#d93025', '#1a73e8', '#188038', '#e37400', '#9334e6', '#007b83', '#c5221f', '#5f6368', '#b31412', '#174ea6'];

  function isFav(id) { return state.favs.some(function (f) { return f.id === id; }); }
  function saveFavs() { lsSet(LS.favs, state.favs); }
  function nextColor() {
    for (var i = 0; i < COLORS.length; i++) {
      if (!state.favs.some(function (f) { return f.color === COLORS[i]; })) return COLORS[i];
    }
    return COLORS[state.favs.length % COLORS.length];
  }
  function toggleFav(p) {
    if (isFav(p.id)) {
      state.favs = state.favs.filter(function (f) { return f.id !== p.id; });
    } else {
      state.favs.push({ id: p.id, name: p.name, color: nextColor(), demo: state.demo || undefined });
      state.favDetails[p.id] = p;
      recordNotice(state.favs[state.favs.length - 1], p);
    }
    saveFavs();
    renderNotice();
  }

  // ===== お気に入りのお休みお知らせ（今日・明日お休みのお店を画面上部に出す） =====
  // 営業時間の取得はカレンダーと共通（loadFavDetail）。今日すでに判定したお店は取り直さない
  function noticeCache() { return NT.normalizeCache(lsGet(LS.notice, null), new Date()); }
  function recordNotice(f, place) {
    if (!f || !place) return;
    lsSet(LS.notice, NT.upsert(noticeCache(), NT.entryFromPlace(f.id, place, new Date(), H)));
  }
  function checkNotice() {
    var missing = NT.missingIds(noticeCache(), state.favs.map(function (f) { return f.id; }));
    var todo = state.favs.filter(function (f) { return missing.indexOf(f.id) >= 0; });
    renderNotice();
    if (!todo.length) return;
    Promise.all(todo.map(function (f) {
      return loadFavDetail(f).then(function (p) { recordNotice(f, p); });
    })).then(renderNotice);
  }
  function renderNotice() {
    var box = $('closedNotice');
    var today = NT.jstDay(new Date());
    var list = NT.items(noticeCache(), state.favs);
    if (!list.length || lsGet(LS.noticeHidden, '') === today) { show(box, false); return; }
    box.innerHTML = '<p class="cn-title">お気に入りのお休みのお知らせ</p><ul class="cn-list">' +
      list.map(function (x) {
        return '<li><span class="dot big" style="background:' + x.color + '"></span><span class="place-name">' + esc(x.name) + '</span>　<span class="' + (x.today ? 'st-closed' : 'cn-tomorrow') + '">' + esc(x.text) + '</span></li>';
      }).join('') + '</ul>' +
      '<div class="actions"><button type="button" id="noticeCal">カレンダーで見る</button><button type="button" id="noticeHide" class="link-btn">今日はもう表示しない</button></div>';
    $('noticeCal').addEventListener('click', function () { switchView('favView'); window.scrollTo(0, 0); });
    $('noticeHide').addEventListener('click', function () { lsSet(LS.noticeHidden, today); show(box, false); });
    show(box, true);
  }

  // お気に入りの営業時間を取得（1店につき1回。この画面を開いている間は覚えておく）
  function loadFavDetail(f) {
    if (state.favDetails[f.id]) return Promise.resolve(state.favDetails[f.id]);
    if (f.demo || state.demo) {
      var all = SAMPLE.search.concat(SAMPLE.alternatives);
      var hit = all.filter(function (x) { return x.id === f.id; })[0];
      if (hit) state.favDetails[f.id] = hit;
      return Promise.resolve(hit || null);
    }
    if (!state.maps) {
      if (state.mapsReady) return state.mapsReady.then(function () { return state.maps ? loadFavDetail(f) : null; });
      return Promise.resolve(null);
    }
    var pl = new state.maps.Place({ id: f.id, requestedLanguage: 'ja', requestedRegion: 'jp' });
    return pl.fetchFields({ fields: FIELDS.filter(function (x) { return x !== 'id' && (!state.noRating || (x !== 'rating' && x !== 'userRatingCount')); }) })
      .then(function () { var d = normalize(pl); d.id = f.id; state.favDetails[f.id] = d; return d; })
      .catch(function (e) { state.favErrors[f.id] = apiErrorMessage(e); return null; });
  }

  function jstToday() {
    var d = new Date(Date.now() + 9 * 3600000);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
  }
  function jstDate(y, m, d) { return new Date(Date.UTC(y, m, d) - 9 * 3600000); } // 日本時間のその日の0時

  function renderFavView() {
    if (!state.calMonth) { var t = jstToday(); state.calMonth = { y: t.y, m: t.m }; }
    var ul = $('favList');
    if (!state.favs.length) {
      ul.innerHTML = '<li class="meta">まだお気に入りはありません。「検索」でお店を選び、「☆ お気に入りに追加」を押してください。</li>';
      $('favNote').textContent = '';
      drawCalendar([]);
      show($('dayDetail'), false);
      return;
    }
    $('favNote').textContent = '営業時間を読み込んでいます…';
    drawCalendar([]);
    Promise.all(state.favs.map(loadFavDetail)).then(function (details) {
      var loaded = [];
      state.favs.forEach(function (f, i) { if (details[i]) loaded.push({ fav: f, place: details[i] }); });
      var failed = state.favs.length - loaded.length;
      $('favNote').textContent = '赤い日は、お気に入りのどれかがお休みの日です。日付をタップすると詳しく見られます。' +
        (failed ? '（' + failed + '件のお店は営業時間を読み込めませんでした）' : '') +
        '1週間より先は、いつもの定休日から判定しています。';
      state.favLoaded = loaded;
      loaded.forEach(function (x) { recordNotice(x.fav, x.place); }); // 取得済みの情報でお知らせも最新にする（追加の取得なし）
      renderNotice();
      drawCalendar(loaded);
      renderFavList(loaded);
      if (state.calSelected) renderDayDetail(state.calSelected, loaded);
    });
  }

  function drawCalendar(loaded) {
    var y = state.calMonth.y, m = state.calMonth.m;
    $('calTitle').textContent = y + '年' + (m + 1) + '月';
    var first = new Date(Date.UTC(y, m, 1)).getUTCDay();
    var days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    var t = jstToday(), now = new Date();
    var grid = $('calGrid');
    grid.innerHTML = '';
    for (var i = 0; i < first; i++) { var b = document.createElement('div'); b.className = 'cal-day blank'; grid.appendChild(b); }
    for (var d = 1; d <= days; d++) {
      var date = jstDate(y, m, d);
      var closed = loaded.filter(function (x) { var s = H.dayInfo(x.place, date, now).status; return s === 'closed' || s === 'temporarily_closed' || s === 'permanently_closed'; });
      var cell = document.createElement('button');
      cell.type = 'button';
      var isToday = y === t.y && m === t.m && d === t.d;
      var isPast = (y < t.y) || (y === t.y && (m < t.m || (m === t.m && d < t.d)));
      var key = y + '-' + m + '-' + d;
      cell.className = 'cal-day' + (closed.length ? ' has-closed' : '') + (isToday ? ' today' : '') + (isPast ? ' past' : '') + (state.calSelected === key ? ' selected' : '');
      cell.innerHTML = '<span>' + d + '</span><span class="dots">' + closed.map(function (x) { return '<span class="dot" style="background:' + x.fav.color + '"></span>'; }).join('') + '</span>';
      cell.setAttribute('aria-label', (m + 1) + '月' + d + '日' + (closed.length ? '、お休み' + closed.length + '件' : ''));
      (function (k) {
        cell.addEventListener('click', function () { state.calSelected = k; drawCalendar(state.favLoaded || []); renderDayDetail(k, state.favLoaded || []); });
      })(key);
      grid.appendChild(cell);
    }
  }

  function renderDayDetail(key, loaded) {
    var parts = key.split('-').map(Number);
    var date = jstDate(parts[0], parts[1], parts[2]);
    var box = $('dayDetail');
    var title = (parts[1] + 1) + '月' + parts[2] + '日(' + H.DAY_NAMES[new Date(Date.UTC(parts[0], parts[1], parts[2])).getUTCDay()] + ')';
    if (!loaded.length) { show(box, false); return; }
    var now = new Date();
    var rows = loaded.map(function (x) {
      var info = H.dayInfo(x.place, date, now);
      var cls = info.status === 'open' ? 'st-open' : (info.status === 'unknown' ? 'st-unknown' : 'st-closed');
      var label = info.status === 'open' ? '営業' : (info.status === 'unknown' ? '要確認' : 'お休み');
      return '<li><span class="dot big" style="background:' + x.fav.color + '"></span><span class="place-name">' + esc(x.fav.name) + '</span><br>' +
        '<span class="' + cls + '">' + label + '</span> <span class="meta">' + esc(info.text) + '</span></li>';
    }).join('');
    box.innerHTML = '<h2>' + esc(title) + '</h2><ul class="list">' + rows + '</ul>';
    show(box, true);
  }

  function renderFavList(loaded) {
    var ul = $('favList');
    ul.innerHTML = '';
    state.favs.forEach(function (f) {
      var hit = loaded.filter(function (x) { return x.fav.id === f.id; })[0];
      var li = document.createElement('li');
      li.innerHTML = '<div><span class="dot big" style="background:' + f.color + '"></span><span class="place-name">' + esc(f.name) + '</span></div>' +
        (hit ? '' : '<div class="meta">' + esc(state.favErrors[f.id] || '営業時間を読み込めませんでした') + '</div>') +
        '<div class="actions">' + (hit ? '<button type="button" class="check">このお店を判定する</button>' : '') +
        '<button type="button" class="remove">お気に入りから外す</button></div>';
      if (hit) li.querySelector('.check').addEventListener('click', function () { switchView('searchView'); selectShop(hit.place); window.scrollTo(0, 0); });
      li.querySelector('.remove').addEventListener('click', function () {
        state.favs = state.favs.filter(function (x) { return x.id !== f.id; });
        saveFavs();
        renderFavView();
        renderNotice();
      });
      ul.appendChild(li);
    });
  }

  // ===== お気に入りをほかの端末に送る（リンクにIDと名前を入れる） =====
  function b64urlEncode(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    bytes.forEach(function (b) { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64urlDecode(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function shareUrl() {
    var data = state.favs.map(function (f) { return f.demo ? [f.id, f.name, 1] : [f.id, f.name]; });
    return location.href.split('#')[0] + '#favs=' + b64urlEncode(JSON.stringify(data));
  }
  function openShare() {
    var box = $('shareBox');
    if (!state.favs.length) { box.innerHTML = '<p class="small">お気に入りがまだありません。</p>'; show(box, true); return; }
    var url = shareUrl();
    box.innerHTML = '<p class="small">このリンクをもう一方の端末で開くと、お気に入り' + state.favs.length + '件が追加されます（今あるお気に入りは消えません）。</p>' +
      '<input id="shareUrl" type="text" readonly>' +
      '<div class="actions"><button type="button" id="copyShare" class="primary">リンクをコピー</button>' +
      (navigator.share ? '<button type="button" id="nativeShare">共有…（AirDrop・LINEなど）</button>' : '') + '</div>' +
      '<p id="shareMsg" class="small"></p>';
    $('shareUrl').value = url;
    $('copyShare').addEventListener('click', function () {
      var done = function () { $('shareMsg').textContent = 'コピーしました。メモやLINEなどに貼り付けて、もう一方の端末で開いてください。'; };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done, function () { $('shareUrl').select(); document.execCommand('copy'); done(); });
      } else { $('shareUrl').select(); document.execCommand('copy'); done(); }
    });
    if (navigator.share) $('nativeShare').addEventListener('click', function () {
      navigator.share({ title: '定休日アラートのお気に入り', url: url }).catch(function () {});
    });
    show(box, true);
  }

  // ?q=… 付きで開かれたら（iPhoneのショートカットなどから）、そのまま検索する
  function checkQueryParam() {
    var q = null;
    try {
      var sp = new URLSearchParams(location.search);
      q = sp.get('q');
      if (!q) {
        var title = sp.get('title') || '', text = sp.get('text') || '', url = sp.get('url') || '';
        if (title && text.indexOf(title) >= 0) title = '';   // 店名が本文に入っていれば重ねない
        if (url && text.indexOf(url) >= 0) url = '';
        q = [title, text, url].filter(Boolean).join(' ') || null;
      }
    } catch (e) { q = null; }
    if (!q) return;
    history.replaceState(null, '', location.pathname + location.hash);
    $('query').value = q.replace(/\s*[\r\n]+\s*/g, ' ').slice(0, 2000); // 入力欄は改行を消してしまうため、先に空白にする
    var go = function () { onSearch({ preventDefault: function () {} }); };
    if (state.mapsReady) state.mapsReady.then(go); else go();
  }

  // リンクから開いたときの受け取り
  function checkIncoming() {
    var m = location.hash.match(/^#favs=([A-Za-z0-9_-]+)$/);
    if (!m) return;
    history.replaceState(null, '', location.href.split('#')[0]);
    var list;
    try { list = JSON.parse(b64urlDecode(m[1])); } catch (e) { list = null; }
    if (!Array.isArray(list)) { showError('お気に入りのリンクを読み取れませんでした。リンクが途中で切れていないか確認してください。'); return; }
    var incoming = list.filter(function (x) { return Array.isArray(x) && typeof x[0] === 'string' && x[0].length < 300; })
      .map(function (x) { return { id: x[0], name: String(x[1] || 'お店').slice(0, 100), demo: x[2] ? true : undefined }; });
    var fresh = incoming.filter(function (x) { return !isFav(x.id); });
    switchView('favView');
    var box = $('incomingBox');
    if (!fresh.length) {
      box.innerHTML = '<p>リンクのお気に入りは、すべてこの端末に登録済みです。</p>';
      show(box, true);
      return;
    }
    box.innerHTML = '<p><strong>お気に入りを ' + fresh.length + ' 件受け取りました。</strong></p><ul class="list">' +
      fresh.map(function (f) { return '<li>' + esc(f.name) + '</li>'; }).join('') + '</ul>' +
      '<div class="actions"><button type="button" id="acceptFavs" class="primary">この端末に追加する</button><button type="button" id="rejectFavs">追加しない</button></div>';
    show(box, true);
    $('acceptFavs').addEventListener('click', function () {
      fresh.forEach(function (f) { f.color = nextColor(); state.favs.push(f); });
      saveFavs();
      checkNotice();
      box.innerHTML = '<p>' + fresh.length + ' 件を追加しました。</p>';
      renderFavView();
    });
    $('rejectFavs').addEventListener('click', function () { show(box, false); });
  }

  function switchView(id) {
    ['searchView', 'favView'].forEach(function (v) { show($(v), v === id); });
    document.querySelectorAll('.tab').forEach(function (b) { b.classList.toggle('active', b.dataset.view === id); });
    if (id === 'favView') renderFavView();
  }

  // ===== 設定 =====
  // 貼り付けたキーの余計な文字（空白・改行・全角・見えない文字・カギかっこ等）を取り除く
  function cleanKey(s) {
    s = String(s || '');
    if (s.normalize) s = s.normalize('NFKC');
    return s.replace(/[\s\u200B-\u200D\uFEFF"'`「」『』（）()]/g, '');
  }
  function isValidKey(k) { return /^AIza[0-9A-Za-z_-]{35}$/.test(k); }
  function keyHint(k) { return k ? k.slice(0, 4) + '…' + k.slice(-4) + '（' + k.length + '文字）' : ''; }
  function keyMsg(text, bad) { var m = $('keyMsg'); m.textContent = text; m.style.color = bad ? '#a50e0e' : ''; }

  function openSettings() {
    show($('settings'), true);
    var k = lsGet(LS.key, '');
    $('apiKey').value = k;
    $('expanderUrl').value = lsGet(LS.expander, '') || DEFAULT_EXPANDER;
    keyMsg(k ? '保存中のキー：' + keyHint(k) + '　パソコンで見たキーの最初と最後の4文字と同じか確かめてください。' : '', false);
  }

  function startDemo() {
    state.demo = true;
    show($('settings'), false);
    var n = $('modeNotice');
    n.textContent = 'サンプルモードです（架空のお店のデータで動いています）。検索欄に何か入れて「検索」を押すと、サンプルのお店が出ます。';
    show(n, true);
    $('query').value = $('query').value || 'サンプル';
  }

  function init() {
    // 初期値
    var travel = lsGet(LS.travel, 'walk');
    var t = document.querySelector('input[name=travel][value=' + (travel === 'car' ? 'car' : 'walk') + ']');
    if (t) t.checked = true;

    $('searchForm').addEventListener('submit', onSearch);
    document.querySelectorAll('input[name=when]').forEach(function (r) {
      r.addEventListener('change', function () {
        var later = document.querySelector('input[name=when]:checked').value === 'later';
        $('whenInput').disabled = !later;
        show($('whenInput'), later);
        if (later && !$('whenInput').value) {
          var d = new Date(Date.now() + 9 * 3600000 + 3600000); // 1時間後（日本時間）
          $('whenInput').value = d.toISOString().slice(0, 13) + ':00';
        }
        render();
      });
    });
    $('whenInput').addEventListener('change', render);
    var base = lsGet(LS.base, 'shop');
    var br = document.querySelector('input[name=base][value=' + (base === 'here' ? 'here' : 'shop') + ']');
    if (br) br.checked = true;
    document.querySelectorAll('input[name=base]').forEach(function (r) {
      r.addEventListener('change', function () { lsSet(LS.base, getBase()); render(); });
    });
    document.querySelectorAll('input[name=travel]').forEach(function (r) {
      r.addEventListener('change', function () { lsSet(LS.travel, getTravel()); render(); });
    });
    document.querySelectorAll('.seg').forEach(function (b) {
      b.addEventListener('click', function () {
        state.sort = b.dataset.sort; lsSet(LS.sort, state.sort);
        if (state.lastAlts) renderAlternatives(state.lastAlts, getTravel());
      });
    });
    $('resetDismissed').addEventListener('click', function () { state.dismissed = []; lsSet(LS.dismissed, []); render(); });

    $('settingsBtn').addEventListener('click', function () { if ($('settings').classList.contains('hidden')) openSettings(); else show($('settings'), false); });
    $('saveKey').addEventListener('click', function () {
      var ex = $('expanderUrl').value.trim();
      if (ex && !/^https:\/\/[^\s]+$/i.test(ex)) {
        keyMsg('変換サーバーのアドレスは https:// で始まるものを入れてください。', true);
        return;
      }
      if (ex) lsSet(LS.expander, ex.replace(/\/+$/, '') + '/'); else localStorage.removeItem(LS.expander);
      var k = cleanKey($('apiKey').value);
      if (!k) return;
      if (!isValidKey(k)) {
        keyMsg('キーの形が正しくないようです（今は ' + keyHint(k) + '）。正しいキーは「AIza」で始まる39文字です。一部だけコピーされていないか、確かめてもう一度貼り付けてください。', true);
        return;
      }
      lsSet(LS.key, k);
      location.reload();
    });
    $('clearKey').addEventListener('click', function () { localStorage.removeItem(LS.key); location.reload(); });
    $('demoBtn').addEventListener('click', startDemo);
    renderSaved(false);
    $('resetSaved').addEventListener('click', function () {
      var b = $('resetSaved');
      if (!b.dataset.confirm) { b.dataset.confirm = '1'; b.textContent = '本当に0に戻す（もう一度押す）'; return; }
      localStorage.removeItem(LS.saved); delete b.dataset.confirm; b.textContent = '0に戻しました'; renderSaved(false);
    });
    document.querySelectorAll('.tab').forEach(function (b) { b.addEventListener('click', function () { switchView(b.dataset.view); }); });
    $('shareBtn').addEventListener('click', openShare);
    window.addEventListener('hashchange', checkIncoming);
    $('calPrev').addEventListener('click', function () { var c = state.calMonth; c.m--; if (c.m < 0) { c.m = 11; c.y--; } drawCalendar(state.favLoaded || []); });
    $('calNext').addEventListener('click', function () { var c = state.calMonth; c.m++; if (c.m > 11) { c.m = 0; c.y++; } drawCalendar(state.favLoaded || []); });

    var key = lsGet(LS.key, '');
    if (!key) { openSettings(); checkIncoming(); checkNotice(); return; }
    var cleaned = cleanKey(key);
    if (cleaned !== key) { key = cleaned; lsSet(LS.key, key); } // 以前に保存した余計な文字を取り除く
    state.mapsReady = loadMaps(key).then(function (m) { state.maps = m; }, function (e) { showError(e.message || String(e)); });
    renderNotice();               // 今日すでに判定済みなら、地図の読み込みを待たずにすぐ出す
    state.mapsReady.then(checkNotice);
    checkIncoming();
    checkQueryParam();
  }

  init();
})();
