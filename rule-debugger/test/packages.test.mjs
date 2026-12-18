import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createPackages } from '../lib/packages.mjs';
import { Sandbox } from '../lib/sandbox.mjs';

function readAll(stream, Packages) {
  const baos = new Packages.java.io.ByteArrayOutputStream();
  const buf = new Packages.java.lang.String('x'.repeat(8192)).getBytes('UTF-8');
  let n;
  while ((n = stream.read(buf)) > 0) baos.write(buf, 0, n);
  return Buffer.from(Array.from(baos.toByteArray(), (x) => x & 255)).toString('utf8');
}

test('URL.openConnection GET returns body and header fields', () => {
  const calls = [];
  const Packages = createPackages({
    transport(method, url, params) {
      calls.push({ method, url, headers: params.headers });
      return { code: 200, headers: { 'content-type': ['application/json'] }, body: '{"ok":1}' };
    },
  });
  const conn = new Packages.java.net.URL('https://example.com/api').openConnection();
  conn.setRequestMethod('GET');
  conn.setRequestProperty('x-test', '1');
  assert.equal(conn.getResponseCode(), 200);
  assert.equal(readAll(conn.getInputStream(), Packages), '{"ok":1}');
  const it = conn.getHeaderFields().entrySet().iterator();
  const first = it.next();
  assert.equal(first.getKey(), 'content-type');
  assert.equal(first.getValue().iterator().next(), 'application/json');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].headers['x-test'], '1');
});

test('URLConnection POST writes body bytes', () => {
  const calls = [];
  const Packages = createPackages({
    transport(method, url, params) {
      calls.push({ method, body: params.body });
      return { code: 201, headers: {}, body: 'ok' };
    },
  });
  const conn = new Packages.java.net.URL('https://example.com/post').openConnection();
  conn.setRequestMethod('POST');
  conn.setDoOutput(true);
  const out = conn.getOutputStream();
  const bytes = new Packages.java.lang.String('{"a":1}').getBytes('UTF-8');
  out.write(bytes);
  out.close();
  assert.equal(conn.getResponseCode(), 201);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body, '{"a":1}');
});

test('GZIPInputStream decodes gzipped payload', () => {
  const Packages = createPackages({ transport: () => ({ code: 200, headers: {}, body: '' }) });
  const gz = zlib.gzipSync(Buffer.from('hello 世界', 'utf8'));
  const stream = new Packages.java.util.zip.GZIPInputStream(
    new Packages.java.io.ByteArrayInputStream(Array.from(gz, (b) => (b > 127 ? b - 256 : b)))
  );
  assert.equal(readAll(stream, Packages), 'hello 世界');
});

test('ArrayList、InputStreamReader/BufferedReader 与 getHeaderField 可用', () => {
  const Packages = createPackages({
    transport: () => ({ code: 200, headers: { Devid: 'abc' }, body: 'line1\r\nline2\n' }),
  });
  const list = new Packages.java.util.ArrayList();
  list.add('a');
  list.add('b');
  assert.equal(list.size(), 2);
  assert.equal(list.get(1), 'b');
  assert.equal(JSON.stringify(list), '["a","b"]');

  const conn = new Packages.java.net.URL('https://x.test/').openConnection();
  assert.equal(conn.getHeaderField('devid'), 'abc');
  const reader = new Packages.java.io.BufferedReader(
    new Packages.java.io.InputStreamReader(conn.getInputStream(), 'UTF-8')
  );
  assert.equal(reader.readLine(), 'line1');
  assert.equal(reader.readLine(), 'line2');
  assert.equal(reader.readLine(), null);
});

test('offline transport errors surface to JS', () => {
  const Packages = createPackages({
    transport() {
      const err = new Error('离线模式禁止网络请求');
      err.code = 'OFFLINE';
      throw err;
    },
  });
  const conn = new Packages.java.net.URL('https://example.com/x').openConnection();
  assert.throws(() => conn.getResponseCode(), /离线模式禁止网络请求/);
});

test('okio.ByteString 与沙箱顶层 org.jsoup.Jsoup 可用', () => {
  const Packages = createPackages();
  assert.equal(Packages.okio.ByteString.of([1, 2, 255], 0, 3).hex(), '0102ff');
  assert.equal(Packages.okio.ByteString.encodeUtf8('ok').hex(), '6f6b');

  const doc = Packages.org.jsoup.Jsoup.parse(
    '<article class="classBookCard"><div class="classBookTitle"><a href="/b/1">书名</a></div></article>'
  );
  const cards = doc.select('article.classBookCard');
  assert.equal(cards.size(), 1);
  const link = cards.get(0).select('.classBookTitle a').first();
  assert.equal(link.text(), '书名');
  assert.equal(link.attr('href'), '/b/1');

  const sandbox = new Sandbox({
    globals: { Packages },
    jsLib: "function pick(h){ var d=org.jsoup.Jsoup.parse(h); return d.select('a').first().text(); }",
  });
  assert.equal(sandbox.run("pick('<a href=\"/x\">ok</a>')"), 'ok');
});

test('ByteArrayOutputStream.write 支持单字节，EC 密钥/签名与 Mac 对齐 Legado', () => {
  const Packages = createPackages();
  const baos = new Packages.java.io.ByteArrayOutputStream();
  baos.write(1);
  baos.write(255);
  assert.deepEqual(Array.from(baos.toByteArray(), (x) => x & 255), [1, 255]);

  const kpg = Packages.java.security.KeyPairGenerator.getInstance('EC');
  kpg.initialize(new Packages.java.security.spec.ECGenParameterSpec('secp256r1'));
  const kp = kpg.generateKeyPair();
  const w = kp.getPublic().getW();
  assert.ok(w.getAffineX().toByteArray().length <= 33);
  assert.ok(w.getAffineY().toByteArray().length <= 33);

  const kf = Packages.java.security.KeyFactory.getInstance('EC');
  const priv = kf.generatePrivate(new Packages.java.security.spec.PKCS8EncodedKeySpec(kp.getPrivate().getEncoded()));
  const pub = kf.generatePublic(new Packages.java.security.spec.X509EncodedKeySpec(kp.getPublic().getEncoded()));
  const payload = new Packages.java.lang.String('hello proof').getBytes('UTF-8');
  const signer = Packages.java.security.Signature.getInstance('SHA256withECDSA');
  signer.initSign(priv);
  signer.update(payload);
  const signature = signer.sign();
  const verifier = Packages.java.security.Signature.getInstance('SHA256withECDSA');
  verifier.initVerify(pub);
  verifier.update(payload);
  assert.equal(verifier.verify(signature), true);

  const mac = Packages.javax.crypto.Mac.getInstance('HmacSHA256');
  mac.init(new Packages.javax.crypto.spec.SecretKeySpec(
    new Packages.java.lang.String('key').getBytes('UTF-8'), 'HmacSHA256'
  ));
  const digest = mac.doFinal(new Packages.java.lang.String('The quick brown fox jumps over the lazy dog').getBytes('UTF-8'));
  const hex = Buffer.from(Array.from(digest, (x) => x & 255)).toString('hex');
  assert.equal(hex, 'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8');
});
