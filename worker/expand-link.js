// 定休日アラート：Googleマップの短いリンクを、元の長いリンクに戻す小さなサーバー
// （Cloudflare Workers の無料枠で動きます。設定手順は README.md を見てください）
//
// 使い方：  https://（このWorkerのアドレス）/?url=https://maps.app.goo.gl/xxxx
// 返す内容： {"url":"https://www.google.com/maps/place/..."}
//
// 安全のため、Googleマップの短いリンク以外は変換しません（誰でも使える中継所になるのを防ぐため）。

const ALLOWED_ORIGINS = [
  'https://awainioffice-commits.github.io', // 公開しているアプリ
  'http://localhost:8000',                  // パソコンで試すとき
];

// 最初に受け付ける短いリンクのホスト
const SHORT_HOSTS = ['maps.app.goo.gl', 'goo.gl'];
// 変換の途中で行き先になってよいホスト（Googleのみ）
const GOOGLE_HOST_RE = /^(www\.|maps\.)?google\.(com|co\.jp)$|^(maps\.app\.)?goo\.gl$/;
const MAX_HOPS = 6;

function corsHeaders(origin) {
  const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=86400', 'Vary': 'Origin' };
  if (ALLOWED_ORIGINS.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}
function json(body, status, origin) {
  return new Response(JSON.stringify(body), { status: status, headers: corsHeaders(origin) });
}

function parseHttps(s) {
  try { const u = new URL(s); return u.protocol === 'https:' ? u : null; } catch (e) { return null; }
}

async function expand(input, doFetch) {
  let u = parseHttps(input);
  if (!u || !SHORT_HOSTS.includes(u.hostname)) return { error: 'not_short_link' };
  if (u.hostname === 'goo.gl' && !u.pathname.startsWith('/maps')) return { error: 'not_short_link' };
  for (let i = 0; i < MAX_HOPS; i++) {
    const res = await doFetch(u.toString(), { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; teikyubi-alert)' } });
    const loc = res.headers.get('Location');
    if (res.status >= 300 && res.status < 400 && loc) {
      const next = parseHttps(new URL(loc, u).toString());
      if (!next || !GOOGLE_HOST_RE.test(next.hostname)) return { error: 'unexpected_redirect' };
      u = next;
      // 店の情報が入った長いリンクになったら終わり
      if (/\/maps\/place\/|\/maps\/search\/|[?&]q=|@-?\d/.test(u.pathname + u.search)) return { url: u.toString() };
      continue;
    }
    return { url: u.toString() };
  }
  return { error: 'too_many_redirects' };
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: Object.assign(corsHeaders(origin), { 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' }) });
    }
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, origin);
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return json({ error: 'origin_not_allowed' }, 403, origin);
    const target = new URL(request.url).searchParams.get('url');
    if (!target) return json({ error: 'missing_url' }, 400, origin);
    try {
      const r = await expand(target, fetch);
      return json(r, r.error ? 400 : 200, origin);
    } catch (e) {
      return json({ error: 'fetch_failed' }, 502, origin);
    }
  },
};
