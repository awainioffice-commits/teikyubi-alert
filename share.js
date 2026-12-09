// Googleマップの「共有」で得たテキストやリンクから、検索に使う言葉と場所を取り出す
(function (root) {
  'use strict';
  var URL_RE = /https?:\/\/[^\s<>"'（）「」]+/g;
  var SHORT_RE = /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)\//i;
  var NOISE_RE = /^(google\s*マップ|google\s*maps|googleマップで見る|.*で共有|共有)$/i;

  function decode(s) {
    try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch (e) { return s.replace(/\+/g, ' '); }
  }

  // 戻り値 { query, lat, lng, isShared, shortOnly }
  function parseShared(text) {
    text = String(text || '').trim();
    var urls = text.match(URL_RE) || [];
    if (!urls.length) return { query: text, isShared: false };

    var rest = text.replace(URL_RE, '\n').split(/\n+/).map(function (l) { return l.trim(); })
      .filter(function (l) { return l && !NOISE_RE.test(l); });
    var out = { query: rest.slice(0, 2).join(' '), isShared: true };

    urls.forEach(function (u) {
      var m = u.match(/\/maps\/place\/([^/@?]+)/);
      if (m && !out.placeName) out.placeName = decode(m[1]);
      var at = u.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/) || u.match(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/);
      if (at && out.lat == null) { out.lat = parseFloat(at[1]); out.lng = parseFloat(at[2]); }
      var q = u.match(/[?&](?:q|query)=([^&#]+)/);
      if (q && !out.placeName) {
        var v = decode(q[1]);
        var ll = v.match(/^\s*(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/);
        if (ll) { if (out.lat == null) { out.lat = parseFloat(ll[1]); out.lng = parseFloat(ll[2]); } }
        else out.placeName = v;
      }
    });
    if (out.placeName) out.query = out.placeName; // リンク内の店名がいちばん確か
    if (!out.query && out.lat == null) {
      out.shortOnly = urls.every(function (u) { return SHORT_RE.test(u); });
      if (out.shortOnly) out.shortUrl = urls[0];
    }
    if (!out.query && out.lat != null) out.query = '店';
    if (!out.query && !out.shortOnly) out.unreadable = true;
    return out;
  }

  var api = { parseShared: parseShared };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Share = api;
})(this);
