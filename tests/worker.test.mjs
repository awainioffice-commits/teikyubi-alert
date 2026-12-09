// リンク変換サーバーのテスト（通信は模擬）。実行: node tests/worker.test.mjs
import assert from 'assert';
import worker from '../worker/expand-link.js';

const ORIGIN = 'https://awainioffice-commits.github.io';
// 入口（fetch）経由で変換を試す。fn は模擬の通信
async function expand(u, fn) {
  const real = globalThis.fetch; globalThis.fetch = fn;
  try {
    const r = await worker.fetch(new Request('https://w.example/?url=' + encodeURIComponent(u), { headers: { Origin: ORIGIN } }));
    return await r.json();
  } finally { globalThis.fetch = real; }
}

let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const redirect = (loc) => ({ status: 302, headers: new Headers({ Location: loc }) });
const ok = () => ({ status: 200, headers: new Headers() });
const LONG = 'https://www.google.com/maps/place/%E4%B8%80%E8%98%AD/@35.66,139.7,17z/data=!3m1';

await t('短いリンク→長いリンク', async () => {
  const f = async () => redirect(LONG);
  assert.deepStrictEqual(await expand('https://maps.app.goo.gl/abc', f), { url: LONG });
});
await t('途中でgoo.glを経由してもたどれる', async () => {
  const seq = [redirect('https://goo.gl/maps/xyz'), redirect(LONG)];
  assert.deepStrictEqual(await expand('https://maps.app.goo.gl/abc', async () => seq.shift()), { url: LONG });
});
await t('Google以外への転送は拒否', async () => {
  const f = async () => redirect('https://evil.example.com/steal');
  assert.strictEqual((await expand('https://maps.app.goo.gl/abc', f)).error, 'unexpected_redirect');
});
await t('短いリンク以外は拒否（中継所にならない）', async () => {
  for (const u of ['https://example.com/', 'https://www.google.com/maps/place/x', 'http://maps.app.goo.gl/a', 'https://goo.gl/other', 'file:///etc/passwd', 'x'])
    assert.strictEqual((await expand(u, async () => ok())).error, 'not_short_link', u);
});
await t('無限リダイレクトは打ち切り', async () => {
  const f = async () => redirect('https://goo.gl/maps/loop');
  assert.strictEqual((await expand('https://maps.app.goo.gl/abc', f)).error, 'too_many_redirects');
});
await t('HTTP応答：許可したOriginだけCORSを返す', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => redirect(LONG);
  const mk = (origin) => new Request('https://w.example/?url=' + encodeURIComponent('https://maps.app.goo.gl/abc'), { headers: origin ? { Origin: origin } : {} });
  const good = await worker.fetch(mk('https://awainioffice-commits.github.io'));
  assert.strictEqual(good.status, 200);
  assert.strictEqual(good.headers.get('Access-Control-Allow-Origin'), 'https://awainioffice-commits.github.io');
  assert.deepStrictEqual(await good.json(), { url: LONG });
  const bad = await worker.fetch(mk('https://evil.example'));
  assert.strictEqual(bad.status, 403); assert.ok(!bad.headers.get('Access-Control-Allow-Origin'));
  assert.strictEqual((await worker.fetch(new Request('https://w.example/'))).status, 400);
  assert.strictEqual((await worker.fetch(new Request('https://w.example/', { method: 'OPTIONS', headers: { Origin: 'https://awainioffice-commits.github.io' } }))).status, 204);
  globalThis.fetch = realFetch;
});
console.log(`\n${n} 件すべて成功`);
