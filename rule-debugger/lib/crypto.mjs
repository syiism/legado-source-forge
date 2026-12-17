import crypto from 'node:crypto';

const utf8 = (s) => Buffer.from(String(s), 'utf8');

export function signedBytes(buf) {
  return Array.from(buf, (b) => (b > 127 ? b - 256 : b));
}

export function unsignedBuffer(data, encoding = 'utf8') {
  if (Array.isArray(data)) return Buffer.from(data.map((x) => x & 255));
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  return Buffer.from(String(data), encoding);
}

export function md5Encode(str) {
  return crypto.createHash('md5').update(utf8(str)).digest('hex');
}

export function md5Encode16(str) {
  return md5Encode(str).slice(8, 24);
}

export function base64Encode(data) {
  return unsignedBuffer(data).toString('base64');
}

export function base64Decode(str) {
  return Buffer.from(String(str).replace(/\s+/g, ''), 'base64').toString('utf8');
}

export function base64DecodeBytes(str) {
  return signedBytes(Buffer.from(String(str).replace(/\s+/g, ''), 'base64'));
}

export function hexEncode(str) {
  return unsignedBuffer(str).toString('hex');
}

export function hexDecode(hex) {
  return Buffer.from(String(hex), 'hex').toString('utf8');
}

export function hexDecodeBytes(hex) {
  return signedBytes(Buffer.from(String(hex), 'hex'));
}

function digestAlgorithm(name) {
  const key = String(name ?? 'md5').toLowerCase().replace(/[\s_-]/g, '');
  const map = {
    md5: 'md5',
    md516: 'md5',
    sha1: 'sha1',
    sha256: 'sha256',
    sha384: 'sha384',
    sha512: 'sha512',
    sha3: 'sha3-256',
    sha3256: 'sha3-256',
    sha3512: 'sha3-512',
  };
  const alg = map[key];
  if (!alg) throw new Error(`Unknown digest algorithm: ${name}`);
  return { alg, isMd516: key === 'md516' };
}

export function digestHex(data, algorithm = 'md5') {
  const { alg, isMd516 } = digestAlgorithm(algorithm);
  const hex = crypto.createHash(alg).update(unsignedBuffer(data)).digest('hex');
  return isMd516 ? hex.slice(8, 24) : hex;
}

export function digestBase64(data, algorithm = 'md5') {
  const { alg } = digestAlgorithm(algorithm);
  return crypto.createHash(alg).update(unsignedBuffer(data)).digest('base64');
}

function hmacAlgorithm(name) {
  const raw = String(name ?? 'HmacSHA256').replace(/^hmac/i, '');
  return digestAlgorithm(raw || 'sha256').alg;
}

// Legado JsEncodeUtils: HMacHex(data, algorithm, key) / HMacBase64(data, algorithm, key).
// Keep the exact argument order so source code written for Legado behaves identically here.
export function hmacHex(data, algorithm = 'HmacSHA256', key = '') {
  return crypto.createHmac(hmacAlgorithm(algorithm), unsignedBuffer(key)).update(unsignedBuffer(data)).digest('hex');
}

export function hmacBase64(data, algorithm = 'HmacSHA256', key = '') {
  return crypto.createHmac(hmacAlgorithm(algorithm), unsignedBuffer(key)).update(unsignedBuffer(data)).digest('base64');
}

function parseTransformation(transformation) {
  const parts = String(transformation || 'AES/ECB/PKCS5Padding').split('/');
  return {
    alg: (parts[0] || 'AES').toUpperCase(),
    mode: (parts[1] || 'ECB').toUpperCase(),
    padding: parts[2] || 'PKCS5Padding',
  };
}

function cipherName({ alg, mode }, keyLength) {
  const normalized = { DESEDE: 'DESEDE', TRIPLEDES: 'DESEDE' }[alg] ?? alg;
  if (normalized === 'AES') {
    const bits = { 16: 128, 24: 192, 32: 256 }[keyLength];
    if (!bits) throw new Error(`Invalid AES key length: ${keyLength} bytes`);
    return `aes-${bits}-${mode.toLowerCase()}`;
  }
  if (normalized === 'DES') {
    // OpenSSL 3 默认 provider 关闭单 DES；3DES 三组相同密钥在数学上等价于单 DES
    return mode === 'ECB' ? 'des-ede3' : `des-ede3-${mode.toLowerCase()}`;
  }
  if (normalized === 'DESEDE') {
    return mode === 'ECB' ? 'des-ede3' : `des-ede3-${mode.toLowerCase()}`;
  }
  throw new Error(`Unsupported symmetric algorithm: ${alg}`);
}

export function createSymmetricCrypto(transformation, key, iv) {
  const spec = parseTransformation(transformation);
  const normalizeKey = (bytes) => {
    if (spec.alg === 'DES') {
      if (bytes.length !== 8) throw new Error(`Invalid DES key length: ${bytes.length} bytes`);
      return Buffer.concat([bytes, bytes, bytes]);
    }
    if (spec.alg === 'DESEDE' || spec.alg === 'TRIPLEDES') {
      if (bytes.length !== 24) throw new Error(`Invalid 3DES key length: ${bytes.length} bytes`);
    }
    return bytes;
  };
  let keyBytes = normalizeKey(unsignedBuffer(key));
  let ivBytes = iv === undefined || iv === null || iv === '' ? null : unsignedBuffer(iv);
  let autoPadding = !/NoPadding/i.test(spec.padding);
  const name = (bytes) => cipherName(spec, bytes.length);

  const run = (direction, data) => {
    const bytes = unsignedBuffer(data);
    const algorithm = name(keyBytes);
    const needsIv = spec.mode !== 'ECB';
    if (needsIv && (!ivBytes || ivBytes.length === 0)) throw new Error(`${spec.alg}/${spec.mode} requires an iv`);
    const cipher = direction === 'encrypt'
      ? crypto.createCipheriv(algorithm, keyBytes, needsIv ? ivBytes : null)
      : crypto.createDecipheriv(algorithm, keyBytes, needsIv ? ivBytes : null);
    if (spec.mode === 'GCM') {
      if (direction === 'encrypt') {
        return Buffer.concat([cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
      }
      const tag = bytes.subarray(bytes.length - 16);
      const body = bytes.subarray(0, bytes.length - 16);
      cipher.setAuthTag(tag);
      return Buffer.concat([cipher.update(body), cipher.final()]);
    }
    cipher.setAutoPadding(autoPadding);
    return Buffer.concat([cipher.update(bytes), cipher.final()]);
  };

  return {
    setKey(next) {
      keyBytes = normalizeKey(unsignedBuffer(next));
      return this;
    },
    setIv(next) {
      ivBytes = next === undefined || next === null || next === '' ? null : unsignedBuffer(next);
      return this;
    },
    setAutoPadding(flag) {
      autoPadding = Boolean(flag);
      return this;
    },
    encrypt(data) {
      return signedBytes(run('encrypt', data));
    },
    encryptBase64(data) {
      return run('encrypt', data).toString('base64');
    },
    encryptHex(data) {
      return run('encrypt', data).toString('hex');
    },
    decrypt(data) {
      return signedBytes(run('decrypt', data));
    },
    decryptBase64(data) {
      return signedBytes(run('decrypt', Buffer.from(String(data).replace(/\s+/g, ''), 'base64')));
    },
    decryptHex(data) {
      return signedBytes(run('decrypt', Buffer.from(String(data), 'hex')));
    },
    decryptStr(data) {
      return run('decrypt', Buffer.from(String(data).replace(/\s+/g, ''), 'base64')).toString('utf8');
    },
  };
}

function toPem(value, label) {
  const text = String(value).trim();
  if (text.includes('-----BEGIN')) return text;
  const wrapped = text.replace(/\s+/g, '').replace(/(.{64})/g, '$1\n');
  return `-----BEGIN ${label}-----\n${wrapped}\n-----END ${label}-----`;
}

function privateDecryptPkcs1(keyObject, data) {
  // Node 24 / OpenSSL 3 rejects RSA_PKCS1_PADDING for privateDecrypt. Decrypt with
  // RSA_NO_PADDING and strip PKCS#1 v1.5 padding ({0x00, 0x02, PS, 0x00, M}) ourselves.
  const block = crypto.privateDecrypt({ key: keyObject, padding: crypto.constants.RSA_NO_PADDING }, unsignedBuffer(data));
  if (block.length < 11 || block[0] !== 0x00 || block[1] !== 0x02) {
    throw new Error('RSA PKCS#1 v1.5 解密失败：密文或私钥不匹配');
  }
  const sep = block.indexOf(0x00, 2);
  if (sep < 10) throw new Error('RSA PKCS#1 v1.5 解密失败：填充无效');
  return block.subarray(sep + 1);
}

function makePrivateKeyObject(value) {
  const text = String(value ?? '').trim();
  if (text.includes('-----BEGIN')) return crypto.createPrivateKey(text);
  try {
    return crypto.createPrivateKey(toPem(text, 'PRIVATE KEY'));
  } catch {
    return crypto.createPrivateKey(toPem(text, 'RSA PRIVATE KEY'));
  }
}

function makePublicKeyObject(value) {
  const text = String(value ?? '').trim();
  if (text.includes('PRIVATE KEY')) return crypto.createPublicKey(text);
  if (text.includes('-----BEGIN')) return crypto.createPublicKey(text);
  try {
    return crypto.createPublicKey(toPem(text, 'PUBLIC KEY'));
  } catch {
    return crypto.createPublicKey(toPem(text, 'RSA PUBLIC KEY'));
  }
}

export function createAsymmetricCrypto(transformation, key, privateKey) {
  const noPadding = /NoPadding/i.test(String(transformation));
  let publicKeyPem = key === undefined || key === null ? '' : String(key);
  let privateKeyPem = privateKey === undefined || privateKey === null ? '' : String(privateKey);

  const getPublicKey = () => {
    if (!publicKeyPem && !privateKeyPem) throw new Error('createAsymmetricCrypto: 未设置公钥或私钥');
    return makePublicKeyObject(publicKeyPem || privateKeyPem);
  };
  const getPrivateKey = () => {
    if (!privateKeyPem) throw new Error('createAsymmetricCrypto: 未设置私钥');
    return makePrivateKeyObject(privateKeyPem);
  };

  const api = {
    // Legado exposes setPublicKey/setPrivateKey on the object returned by
    // createAsymmetricCrypto(transformation). The optional (key, privateKey)
    // constructor arguments are kept for convenience and backward compatibility.
    setPublicKey(next) {
      publicKeyPem = String(next ?? '');
      return api;
    },
    setPrivateKey(next) {
      privateKeyPem = String(next ?? '');
      return api;
    },
    encrypt(data) {
      if (noPadding) {
        return signedBytes(crypto.publicEncrypt({ key: getPublicKey(), padding: crypto.constants.RSA_NO_PADDING }, unsignedBuffer(data)));
      }
      return signedBytes(crypto.publicEncrypt({ key: getPublicKey(), padding: crypto.constants.RSA_PKCS1_PADDING }, unsignedBuffer(data)));
    },
    encryptBase64(data) {
      const bytes = noPadding
        ? crypto.publicEncrypt({ key: getPublicKey(), padding: crypto.constants.RSA_NO_PADDING }, unsignedBuffer(data))
        : crypto.publicEncrypt({ key: getPublicKey(), padding: crypto.constants.RSA_PKCS1_PADDING }, unsignedBuffer(data));
      return bytes.toString('base64');
    },
    decrypt(data) {
      if (noPadding) {
        return signedBytes(crypto.privateDecrypt({ key: getPrivateKey(), padding: crypto.constants.RSA_NO_PADDING }, unsignedBuffer(data)));
      }
      return signedBytes(privateDecryptPkcs1(getPrivateKey(), data));
    },
    decryptBase64(data) {
      const bytes = Buffer.from(String(data).replace(/\s+/g, ''), 'base64');
      if (noPadding) {
        return signedBytes(crypto.privateDecrypt({ key: getPrivateKey(), padding: crypto.constants.RSA_NO_PADDING }, bytes));
      }
      return signedBytes(privateDecryptPkcs1(getPrivateKey(), bytes));
    },
    decryptStr(data) {
      const bytes = Buffer.from(String(data).replace(/\s+/g, ''), 'base64');
      if (noPadding) {
        return crypto.privateDecrypt({ key: getPrivateKey(), padding: crypto.constants.RSA_NO_PADDING }, bytes).toString('utf8');
      }
      return privateDecryptPkcs1(getPrivateKey(), bytes).toString('utf8');
    },
  };
  return api;
}

function signAlgorithmParts(name) {
  const raw = String(name ?? 'SHA256withRSA').replace(/\s+/g, '');
  const m = /^(MD5|SHA-?1|SHA-?224|SHA-?256|SHA-?384|SHA-?512|SHA3-?256|SHA3-?512)(?:with)?(RSA|ECDSA|DSA|NONE)$/i.exec(raw);
  if (!m) throw new Error(`Unsupported signature algorithm: ${name}`);
  const hash = m[1].toLowerCase()
    .replace(/^sha-?(\d+)$/, 'sha$1')
    .replace(/^sha3-?(\d+)$/, 'sha3-$1');
  return { hash, keyType: m[2].toUpperCase() };
}

export function createSign(algorithm = 'SHA256withRSA') {
  const { hash, keyType } = signAlgorithmParts(algorithm);
  let publicKeyPem = '';
  let privateKeyPem = '';

  const api = {
    setPublicKey(next) { publicKeyPem = String(next ?? ''); return api; },
    setPrivateKey(next) { privateKeyPem = String(next ?? ''); return api; },
    sign(data) {
      if (!privateKeyPem) throw new Error('createSign: 未设置私钥');
      const key = makePrivateKeyObject(privateKeyPem);
      const options = keyType === 'RSA' ? { key, padding: crypto.constants.RSA_PKCS1_PADDING } : key;
      return signedBytes(crypto.sign(hash, unsignedBuffer(data), options));
    },
    signHex(data) {
      return Buffer.from(api.sign(data).map((b) => b & 255)).toString('hex');
    },
    signBase64(data) {
      return Buffer.from(api.sign(data).map((b) => b & 255)).toString('base64');
    },
    verify(data, signature) {
      if (!publicKeyPem) throw new Error('createSign: 未设置公钥');
      const sig = Array.isArray(signature) ? Buffer.from(signature.map((b) => b & 255)) : unsignedBuffer(signature);
      const key = makePublicKeyObject(publicKeyPem);
      const options = keyType === 'RSA' ? { key, padding: crypto.constants.RSA_PKCS1_PADDING } : key;
      return crypto.verify(hash, unsignedBuffer(data), options, sig);
    },
    verifyHex(data, signatureHex) {
      return api.verify(data, Buffer.from(String(signatureHex), 'hex'));
    },
    verifyBase64(data, signatureBase64) {
      return api.verify(data, Buffer.from(String(signatureBase64).replace(/\s+/g, ''), 'base64'));
    },
  };
  return api;
}

export function signedBytesOf(data) {
  return signedBytes(unsignedBuffer(data));
}
