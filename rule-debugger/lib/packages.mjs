import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {
  signedBytes,
  unsignedBuffer,
  createSymmetricCrypto,
} from './crypto.mjs';
import { parseJsoupDocument } from './analyze/html.mjs';

const bytes = (data) => unsignedBuffer(data);

function javaUrlEncode(str, enc = 'UTF-8') {
  return encodeURIComponent(String(str))
    .replace(/[!'()~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
    .replace(/%20/g, '+');
}

function javaString(value) {
  if (Array.isArray(value) || Buffer.isBuffer(value)) {
    const text = Buffer.from(Array.from(value, (x) => x & 255)).toString('utf8');
    return makeString(text);
  }
  return makeString(String(value));
}

function makeString(text) {
  return {
    getBytes(charset = 'UTF-8') {
      return signedBytes(Buffer.from(text, String(charset).toLowerCase().includes('gb') ? 'gbk' : 'utf8'));
    },
    toString() {
      return text;
    },
    length() {
      return text.length;
    },
    valueOf() {
      return text;
    },
  };
}

class Cipher {
  constructor(transformation) {
    this.transformation = transformation;
    this.mode = null;
    this.key = null;
    this.iv = null;
    this.padding = /NoPadding/i.test(transformation) ? 'NoPadding' : 'PKCS5Padding';
  }

  init(mode, keySpec, ivSpec) {
    this.mode = mode;
    this.key = bytes(keySpec?.k ?? keySpec);
    this.iv = ivSpec ? bytes(ivSpec.v ?? ivSpec) : null;
    return this;
  }

  doFinal(data) {
    const transformation = String(this.transformation).includes('/')
      ? this.transformation
      : `${this.transformation}/${/NoPadding/i.test(this.padding) ? 'ECB/NoPadding' : 'ECB/PKCS5Padding'}`;
    const cipher = createSymmetricCrypto(transformation, Array.from(this.key), this.iv ? Array.from(this.iv) : null);
    return this.mode === Cipher.DECRYPT_MODE ? cipher.decrypt(bytes(data)) : cipher.encrypt(bytes(data));
  }

  update(data) {
    return this.doFinal(data);
  }
}
Cipher.getInstance = (transformation) => new Cipher(transformation);
Cipher.ENCRYPT_MODE = 1;
Cipher.DECRYPT_MODE = 2;

class MessageDigest {
  constructor(algorithm) {
    this.algorithm = String(algorithm);
    this.chunks = [];
  }
  update(data) {
    this.chunks.push(bytes(data));
    return this;
  }
  digest(data) {
    if (data !== undefined) this.chunks.push(bytes(data));
    const alg = { 'SHA-1': 'sha1', 'SHA-256': 'sha256', 'SHA-512': 'sha512', 'MD5': 'md5' }[this.algorithm.toUpperCase()]
      ?? this.algorithm.toLowerCase();
    const hash = crypto.createHash(alg);
    for (const chunk of this.chunks) hash.update(chunk);
    return signedBytes(hash.digest());
  }
}
MessageDigest.getInstance = (algorithm) => new MessageDigest(algorithm);

class SecureRandom {
  nextBytes(array) {
    const buf = crypto.randomBytes(array.length);
    for (let i = 0; i < array.length; i++) array[i] = buf[i] > 127 ? buf[i] - 256 : buf[i];
    return array;
  }
  nextInt(bound) {
    const limit = Number(bound) || 0x7fffffff;
    if (limit <= 0) return 0;
    return crypto.randomInt(limit);
  }
}

class BigInteger {
  constructor(data) {
    this._bytes = toBuffer(data);
  }
  toByteArray() {
    let start = 0;
    while (start < this._bytes.length - 1 && this._bytes[start] === 0) start += 1;
    let body = this._bytes.subarray(start);
    if (!body.length) body = Buffer.from([0]);
    if (body[0] & 0x80) return signedBytes(Buffer.concat([Buffer.from([0]), body]));
    return signedBytes(body);
  }
  toString() {
    const hex = this._bytes.toString('hex') || '0';
    return BigInt(`0x${hex}`).toString(10);
  }
  bitLength() {
    const hex = this._bytes.toString('hex') || '0';
    return BigInt(`0x${hex}`).toString(2).replace(/^0+/, '').length;
  }
  intValue() {
    const hex = this._bytes.toString('hex') || '0';
    return Number(BigInt(`0x${hex}`) & 0xffffffffn) | 0;
  }
}

function bufferFromBase64Url(text) {
  const normalized = String(text ?? '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

class ECPoint {
  constructor(x, y) {
    this._x = toBuffer(x);
    this._y = toBuffer(y);
  }
  getAffineX() { return new BigInteger(this._x); }
  getAffineY() { return new BigInteger(this._y); }
}

const CURVE_NAMES = {
  secp256r1: 'prime256v1',
  prime256v1: 'prime256v1',
  'p-256': 'prime256v1',
  p256: 'prime256v1',
  secp384r1: 'secp384r1',
  'p-384': 'secp384r1',
  secp521r1: 'secp521r1',
  'p-521': 'secp521r1',
};

class KeyPairGenerator {
  constructor(algorithm) {
    this.algorithm = String(algorithm ?? '').toUpperCase();
    this.curve = 'prime256v1';
  }
  initialize(spec) {
    const name = typeof spec === 'string' ? spec : (spec?.name ?? spec?.curve ?? '');
    if (name) {
      const normalized = CURVE_NAMES[String(name).toLowerCase()];
      if (!normalized) throw new Error(`不支持的椭圆曲线：${name}`);
      this.curve = normalized;
    }
  }
  generateKeyPair() {
    if (this.algorithm !== 'EC') {
      throw new Error(`Packages.java.security.KeyPairGenerator 暂只支持 EC，收到 ${this.algorithm}`);
    }
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: this.curve });
    const jwk = publicKey.export({ format: 'jwk' });
    const pub = {
      getW: () => new ECPoint(bufferFromBase64Url(jwk.x), bufferFromBase64Url(jwk.y)),
      getEncoded: () => signedBytes(publicKey.export({ format: 'der', type: 'spki' })),
    };
    const priv = {
      getEncoded: () => signedBytes(privateKey.export({ format: 'der', type: 'pkcs8' })),
    };
    return {
      getPublic: () => pub,
      getPrivate: () => priv,
    };
  }
}
KeyPairGenerator.getInstance = (algorithm) => new KeyPairGenerator(algorithm);

function ECGenParameterSpec(name) {
  this.name = String(name ?? '');
}
function PKCS8EncodedKeySpec(encoded) {
  this.bytes = toBuffer(encoded);
}
function X509EncodedKeySpec(encoded) {
  this.bytes = toBuffer(encoded);
}

class KeyFactory {
  constructor(algorithm) {
    this.algorithm = String(algorithm ?? '').toUpperCase();
  }
  generatePrivate(spec) {
    const encoded = spec?.bytes ?? spec;
    return crypto.createPrivateKey({ key: toBuffer(encoded), format: 'der', type: 'pkcs8' });
  }
  generatePublic(spec) {
    const encoded = spec?.bytes ?? spec;
    return crypto.createPublicKey({ key: toBuffer(encoded), format: 'der', type: 'spki' });
  }
}
KeyFactory.getInstance = (algorithm) => new KeyFactory(algorithm);

function signatureHash(algorithm) {
  const raw = String(algorithm ?? '').replace(/\s+/g, '');
  const m = /^(MD5|SHA-?1|SHA-?224|SHA-?256|SHA-?384|SHA-?512|SHA3-?256|SHA3-?512)(?:with)?(RSA|ECDSA|DSA|NONE)$/i.exec(raw);
  if (!m) throw new Error(`Packages.java.security.Signature 暂不支持算法：${algorithm}`);
  return m[1].toLowerCase()
    .replace(/^sha-?(\d+)$/, 'sha$1')
    .replace(/^sha3-?(\d+)$/, 'sha3-$1');
}

function keyOptions(key) {
  const keyType = key?.asymmetricKeyType ?? '';
  return keyType.startsWith('ec') ? { key, dsaEncoding: 'der' } : { key };
}

class Signature {
  constructor(algorithm) {
    this.algorithm = String(algorithm ?? '');
    this.hash = signatureHash(algorithm);
    this.mode = '';
    this.key = null;
    this.chunks = [];
  }
  initSign(key) {
    this.mode = 'sign';
    this.key = key;
    this.chunks = [];
    return this;
  }
  initVerify(key) {
    this.mode = 'verify';
    this.key = key;
    this.chunks = [];
    return this;
  }
  update(data) {
    this.chunks.push(toBuffer(data));
    return this;
  }
  sign() {
    if (this.mode !== 'sign') throw new Error('Signature 未 initSign');
    return signedBytes(crypto.sign(this.hash, Buffer.concat(this.chunks), keyOptions(this.key)));
  }
  verify(signature) {
    if (this.mode !== 'verify') throw new Error('Signature 未 initVerify');
    return crypto.verify(this.hash, Buffer.concat(this.chunks), keyOptions(this.key), toBuffer(signature));
  }
}
Signature.getInstance = (algorithm) => new Signature(algorithm);

class Mac {
  constructor(algorithm) {
    this.algorithm = String(algorithm || 'HmacSHA256');
    this.key = Buffer.alloc(0);
    this.chunks = [];
  }
  init(keySpec) {
    this.key = toBuffer(keySpec?.k ?? keySpec);
    return this;
  }
  update(data) {
    this.chunks.push(toBuffer(data));
    return this;
  }
  doFinal(data) {
    const raw = String(this.algorithm).replace(/^hmac/i, '');
    const normalized = raw.toLowerCase().replace(/^sha-?(\d+)$/, 'sha$1').replace(/^sha3-?(\d+)$/, 'sha3-$1');
    const allowed = new Set(['md5', 'sha1', 'sha224', 'sha256', 'sha384', 'sha512', 'sha3-256', 'sha3-512']);
    if (!allowed.has(normalized)) {
      throw new Error(`Packages.javax.crypto.Mac 暂不支持算法：${this.algorithm}`);
    }
    const chunks = data === undefined ? this.chunks : [...this.chunks, toBuffer(data)];
    return signedBytes(crypto.createHmac(normalized, this.key).update(Buffer.concat(chunks)).digest());
  }
}
Mac.getInstance = (algorithm) => new Mac(algorithm);

class StringBuilder {
  constructor(value = '') {
    this.parts = [String(value)];
  }
  append(v) {
    this.parts.push(String(v));
    return this;
  }
  toString() {
    return this.parts.join('');
  }
}

class ArrayList {
  constructor(initial) {
    this.items = Array.isArray(initial) ? [...initial] : [];
  }
  add(value) {
    this.items.push(value);
    return true;
  }
  addAll(values) {
    for (const value of values ?? []) this.items.push(value);
    return true;
  }
  get(index) {
    return this.items[Number(index)];
  }
  set(index, value) {
    const i = Number(index);
    const previous = this.items[i];
    this.items[i] = value;
    return previous;
  }
  size() {
    return this.items.length;
  }
  isEmpty() {
    return this.items.length === 0;
  }
  remove(index) {
    const i = Number(index);
    if (!Number.isInteger(i)) return this.items.pop();
    return this.items.splice(i, 1)[0];
  }
  clear() {
    this.items.length = 0;
  }
  contains(value) {
    return this.items.includes(value);
  }
  indexOf(value) {
    return this.items.indexOf(value);
  }
  iterator() {
    return javaIterator(this.items);
  }
  toArray() {
    return [...this.items];
  }
  toJSON() {
    return this.items;
  }
  toString() {
    return `[${this.items.join(', ')}]`;
  }
}

class HashMap {
  constructor() {
    this.map = new Map();
  }
  put(k, v) {
    this.map.set(String(k), v);
    return v;
  }
  get(k) {
    return this.map.get(String(k)) ?? null;
  }
  containsKey(k) {
    return this.map.has(String(k));
  }
  remove(k) {
    return this.map.delete(String(k));
  }
  size() {
    return this.map.size;
  }
  keySet() {
    return [...this.map.keys()];
  }
}

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  return Buffer.from(Array.from(data ?? [], (x) => x & 255));
}

class ByteArrayInputStream {
  constructor(data) {
    this.data = toBuffer(data);
    this.pos = 0;
  }

  read(buf) {
    if (this.pos >= this.data.length) return -1;
    const n = buf ? Math.min(buf.length, this.data.length - this.pos) : 1;
    for (let i = 0; i < n; i++) {
      const v = this.data[this.pos + i];
      buf[i] = v > 127 ? v - 256 : v;
    }
    this.pos += n;
    return n;
  }

  close() {}
}

class ByteArrayOutputStream {
  constructor() {
    this.chunks = [];
  }

  write(buf, offset = 0, length) {
    if (typeof buf === 'number') {
      this.chunks.push(Buffer.from([buf & 255]));
      return;
    }
    const data = toBuffer(buf);
    const start = Number(offset) || 0;
    const end = length === undefined ? data.length : start + Number(length);
    this.chunks.push(data.subarray(start, end));
  }

  toByteArray() {
    return signedBytes(Buffer.concat(this.chunks));
  }
}

class InputStreamReader {
  constructor(stream, charset = 'UTF-8') {
    this.stream = stream;
    this.charset = String(charset || 'UTF-8');
    const raw = stream instanceof ByteArrayInputStream
      ? stream.data.subarray(stream.pos)
      : toBuffer(stream ?? []);
    if (stream instanceof ByteArrayInputStream) stream.pos = stream.data.length;
    this.text = raw.toString(this.charset.toLowerCase().includes('gb') ? 'gbk' : 'utf8');
    this.pos = 0;
  }
  read() {
    if (this.pos >= this.text.length) return -1;
    const code = this.text.charCodeAt(this.pos);
    this.pos += 1;
    return code;
  }
  close() {}
}

class BufferedReader {
  constructor(reader) {
    this.reader = reader;
    this.pos = 0;
  }
  readLine() {
    const text = this.reader?.text ?? '';
    if (this.pos >= text.length) return null;
    let end = this.pos;
    while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end += 1;
    const line = text.slice(this.pos, end);
    if (end < text.length) {
      if (text[end] === '\r' && text[end + 1] === '\n') end += 2;
      else end += 1;
    }
    this.pos = end;
    return line;
  }
  close() {
    this.reader?.close?.();
  }
}

class GZIPInputStream extends ByteArrayInputStream {
  constructor(source) {
    const raw = source instanceof ByteArrayInputStream
      ? source.data.subarray(source.pos)
      : toBuffer(source);
    super(zlib.gunzipSync(raw));
  }
}

function javaIterator(list) {
  let i = 0;
  return { hasNext: () => i < list.length, next: () => list[i++] };
}

function headerFields(headers = {}) {
  const entries = Object.entries(headers).map(([key, value]) => {
    const list = (Array.isArray(value) ? value : [value]).filter((v) => v !== undefined && v !== null);
    return {
      getKey: () => key,
      getValue: () => ({ iterator: () => javaIterator(list.map(String)) }),
    };
  });
  return { entrySet: () => ({ iterator: () => javaIterator(entries) }) };
}

class URLConnection {
  constructor(url, transport) {
    this.url = String(url);
    this.transport = transport;
    this.method = 'GET';
    this.requestHeaders = {};
    this.bodyChunks = [];
    this.timeout = 15000;
    this.response = null;
  }

  setConnectTimeout(ms) { this.timeout = Number(ms) || this.timeout; }
  setReadTimeout(ms) { this.timeout = Number(ms) || this.timeout; }
  setInstanceFollowRedirects() {}
  setDoOutput() {}
  disconnect() {}

  setRequestMethod(method) {
    this.method = String(method || 'GET').toUpperCase();
  }

  setRequestProperty(key, value) {
    if (value !== undefined && value !== null) this.requestHeaders[String(key)] = String(value);
  }

  getOutputStream() {
    const chunks = this.bodyChunks;
    return {
      write(buf, offset = 0, length) {
        chunks.push(toBuffer(buf).subarray(offset, length === undefined ? undefined : offset + length));
      },
      flush() {},
      close() {},
    };
  }

  perform() {
    if (this.response) return this.response;
    const body = this.bodyChunks.length ? Buffer.concat(this.bodyChunks).toString('utf8') : '';
    this.response = this.transport(this.method, this.url, { headers: this.requestHeaders, body });
    return this.response;
  }

  getResponseCode() {
    return this.perform().code ?? 0;
  }

  stream() {
    return new ByteArrayInputStream(Buffer.from(this.perform().body ?? '', 'utf8'));
  }

  getInputStream() { return this.stream(); }
  getErrorStream() { return this.stream(); }
  getHeaderField(name) {
    const headers = this.perform().headers ?? {};
    const target = String(name ?? '').toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() !== target) continue;
      return Array.isArray(value) ? value[0] : value;
    }
    return null;
  }
  getHeaderFields() { return headerFields(this.perform().headers); }
}

class JavaURL {
  constructor(value, transport) {
    this.value = String(value);
    this.transport = transport;
  }

  openConnection() {
    return new URLConnection(this.value, this.transport);
  }

  toString() { return this.value; }
  toExternalForm() { return this.value; }
}

function makeByteString(buffer) {
  return {
    hex: () => buffer.toString('hex'),
    base64: () => buffer.toString('base64'),
    utf8: () => buffer.toString('utf8'),
    size: () => buffer.length,
    toByteArray: () => signedBytes(buffer),
    toString: () => buffer.toString('utf8'),
  };
}

const okioByteString = {
  of(data, offset = 0, length) {
    const buf = unsignedBuffer(data);
    const start = Number(offset) || 0;
    const size = length === undefined ? buf.length - start : Number(length);
    return makeByteString(buf.subarray(start, start + size));
  },
  encodeUtf8(text) {
    return makeByteString(Buffer.from(String(text ?? ''), 'utf8'));
  },
};

const androidBase64 = {
  DEFAULT: 0,
  NO_PADDING: 1,
  NO_WRAP: 2,
  URL_SAFE: 8,
  encodeToString(data, flags = 0) {
    let out = bytes(data).toString(flags & 8 ? 'base64url' : 'base64');
    if (flags & 1) out = out.replace(/=+$/, '');
    return out;
  },
  decode(str, flags = 0) {
    const text = String(str).replace(/\s+/g, '');
    return signedBytes(Buffer.from(text, flags & 8 ? 'base64url' : 'base64'));
  },
};

const javaBase64 = {
  getEncoder() {
    return { encodeToString: (data) => Buffer.from(Array.from(data, (x) => x & 255)).toString('base64') };
  },
  getUrlEncoder() {
    return { encodeToString: (data) => Buffer.from(Array.from(data, (x) => x & 255)).toString('base64url') };
  },
  getDecoder() {
    return { decode: (str) => signedBytes(Buffer.from(String(str), 'base64')) };
  },
};

export function createPackages({ transport } = {}) {
  const send = transport ?? (() => ({ code: 0, headers: {}, body: '' }));
  return {
    java: {
      lang: {
        String: javaString,
        StringBuilder,
        Integer: {
          parseInt: (v) => parseInt(v, 10),
          valueOf: (v) => parseInt(v, 10),
          toString: (v) => String(v),
          MAX_VALUE: 2147483647,
        },
        Long: { parseLong: (v) => Number(v), MAX_VALUE: Number.MAX_SAFE_INTEGER },
        Thread: { sleep: () => {} },
        System: {
          arraycopy(src, srcPos, dest, destPos, length) {
            for (let i = 0; i < length; i++) dest[destPos + i] = src[srcPos + i];
            return dest;
          },
          currentTimeMillis: () => Date.now(),
          getProperty: () => '',
          out: { println: () => {} },
          err: { println: () => {} },
        },
      },
      net: {
        URLEncoder: { encode: javaUrlEncode },
        URL: function (value) {
          return new JavaURL(value, send);
        },
      },
      security: {
        MessageDigest,
        SecureRandom,
        KeyPairGenerator,
        KeyFactory,
        Signature,
        spec: {
          ECGenParameterSpec,
          PKCS8EncodedKeySpec,
          X509EncodedKeySpec,
        },
      },
      math: {
        BigInteger,
      },
      util: {
        Base64: javaBase64,
        UUID: { randomUUID: () => ({ toString: () => crypto.randomUUID() }) },
        Arrays: {
          copyOf: (src, len) => Array.from(src).slice(0, len),
          copyOfRange: (src, from, to) => Array.from(src).slice(from, to),
          equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
        },
        ArrayList,
        HashMap,
        zip: { GZIPInputStream },
      },
      nio: {
        charset: {
          StandardCharsets: { UTF_8: { name: () => 'UTF-8' }, GBK: { name: () => 'GBK' } },
        },
      },
      io: {
        ByteArrayInputStream,
        ByteArrayOutputStream,
        InputStreamReader,
        BufferedReader,
      },
    },
    // 七猫四合一等源用 hutool 的 md5Hex 做签名；补这个 shim 让调试器能跑这类源
    cn: {
      hutool: {
        crypto: {
          digest: {
            DigestUtil: {
              md5Hex: (v) => crypto.createHash('md5').update(String(v), 'utf8').digest('hex'),
              sha256Hex: (v) => crypto.createHash('sha256').update(String(v), 'utf8').digest('hex'),
            },
          },
        },
      },
    },
    android: {
      util: { Base64: androidBase64 },
    },
    okio: {
      ByteString: okioByteString,
    },
    org: {
      jsoup: {
        Jsoup: {
          parse: (html) => parseJsoupDocument(html),
        },
      },
    },
    javax: {
      crypto: {
        Cipher,
        Mac,
        spec: {
          SecretKeySpec: function (b) {
            this.k = Array.from(b, (x) => x & 255);
          },
          IvParameterSpec: function (b) {
            this.v = Array.from(b, (x) => x & 255);
          },
          GCMParameterSpec: function (tagBits, b) {
            this.v = Array.from(b, (x) => x & 255);
            this.tagBits = tagBits;
          },
        },
      },
    },
  };
}
