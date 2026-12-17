import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { splitTrailingJson, evaluateRuleString, evaluateRuleList } from '../rule.mjs';
import {
  md5Encode,
  md5Encode16,
  base64Encode,
  base64Decode,
  base64DecodeBytes,
  hexEncode,
  hexDecode,
  hexDecodeBytes,
  digestHex,
  digestBase64,
  hmacHex,
  hmacBase64,
  createSymmetricCrypto,
  createAsymmetricCrypto,
  createSign,
  signedBytesOf,
} from '../crypto.mjs';
import { normalizeCharset } from '../net/charset.mjs';
import { selectChain, evaluateSelector, looksLikeHtml } from '../analyze/html.mjs';

export class UnsupportedApiError extends Error {
  constructor(api, hint) {
    super(`${api} 在离线调试器中不可用${hint ? `：${hint}` : ''}`);
    this.name = 'UnsupportedApiError';
    this.code = 'UNSUPPORTED_API';
    this.api = api;
  }
}

const DEFAULT_UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

function pad(n, width = 2) {
  return String(n).padStart(width, '0');
}

function formatDate(ts, format = 'yyyy/MM/dd HH:mm', offsetMinutes = null) {
  const time = Number(ts) || Date.now();
  const date = new Date(offsetMinutes === null ? time : time + offsetMinutes * 60000);
  const g = (name) => (offsetMinutes === null ? date[`get${name}`]() : date[`getUTC${name}`]());
  return String(format).replace(/yyyy|SSS|MM|dd|HH|mm|ss/g, (token) => {
    if (token === 'yyyy') return String(g('FullYear'));
    if (token === 'MM') return pad(g('Month') + 1);
    if (token === 'dd') return pad(g('Date'));
    if (token === 'HH') return pad(g('Hours'));
    if (token === 'mm') return pad(g('Minutes'));
    if (token === 'ss') return pad(g('Seconds'));
    if (token === 'SSS') return pad(g('Milliseconds'), 3);
    return token;
  });
}

function headerObject(headers) {
  if (!headers) return {};
  if (typeof headers === 'string') {
    try {
      const parsed = JSON.parse(headers);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return { ...headers };
}

function normalizeAjaxOptions(options) {
  if (options === undefined || options === null) return {};
  if (typeof options === 'string') return { headers: headerObject(options) };
  if (typeof options === 'number') return {};
  return {
    method: options.method,
    headers: headerObject(options.headers),
    body: options.body,
    charset: options.charset,
    type: options.type,
  };
}

function splitUrlOptions(text) {
  const raw = String(text);
  const split = splitTrailingJson(raw);
  return split ? { url: split.prefix, options: split.json } : { url: raw, options: {} };
}

function serializeBody(body) {
  if (body === undefined || body === null) return '';
  if (typeof body === 'object') return JSON.stringify(body);
  return String(body);
}

function makeResponse(res) {
  return {
    body: () => res.body,
    code: () => res.code,
    headers: () => ({ ...res.headers }),
    url: () => res.url,
    toString: () => res.body,
  };
}

export function makeJavaBindings({ client, store, hooks, sourceApi, currentResult = () => '' }) {
  const onceWarn = new Set();
  const strictApi = Boolean(hooks.strictApi);
  const warnOnce = (api, message) => {
    if (strictApi) throw new UnsupportedApiError(api, message);
    if (onceWarn.has(api)) return;
    onceWarn.add(api);
    hooks.warn(message);
  };

  const decodeBytes = (bytes, charset) => {
    const label = normalizeCharset(charset) ?? 'utf-8';
    try {
      return new TextDecoder(label).decode(Buffer.from(Array.from(bytes ?? [], (x) => x & 255)));
    } catch {
      return Buffer.from(Array.from(bytes ?? [], (x) => x & 255)).toString('utf8');
    }
  };

  const encodeBytes = (text, charset) => {
    const label = normalizeCharset(charset) ?? 'utf-8';
    if (label !== 'utf-8') throw new UnsupportedApiError('java.strToBytes', `离线只支持 UTF-8 编码，收到 ${charset}`);
    return signedBytesOf(Buffer.from(String(text), 'utf8'));
  };

  const unsupported = (api, hint) => () => {
    throw new UnsupportedApiError(api, hint);
  };

  const perform = (method, rawUrl, extra = {}) => {
    const { url, options } = splitUrlOptions(rawUrl);
    const httpMethod = options.method || extra.method || method;
    const body = extra.body !== undefined && extra.body !== null ? extra.body : options.body;
    const params = {
      headers: { ...headerObject(options.headers), ...headerObject(extra.headers) },
      // Legado 的 AnalyzeUrl 对 GET/HEAD 忽略 body（OkHttp 不允许 GET 带体）
      body: httpMethod === 'POST' ? serializeBody(body) : '',
      charset: extra.charset ?? options.charset,
      type: extra.type ?? options.type,
    };
    return client.request(httpMethod, url, params);
  };

  const performSafe = (method, url, extra) => {
    try {
      return { res: perform(method, url, extra) };
    } catch (err) {
      if (err.code === 'OFFLINE' || err.code === 'CASSETTE_MISS') throw err;
      hooks.warn(`网络请求失败：${err.message}`);
      return { error: err };
    }
  };

  const httpResponse = (method, url, extra) => {
    const result = performSafe(method, url, extra);
    return makeResponse(result.res ?? { code: 0, headers: {}, body: result.error?.message ?? '', url: String(url) });
  };

  const java = {
    toast: (msg) => hooks.log('toast', String(msg)),
    longToast: (msg) => hooks.log('longToast', String(msg)),
    log: (msg) => hooks.log('log', String(msg)),
    logType: () => '',
    refreshExplore: () => hooks.noop('java.refreshExplore'),
    reLoginView: () => hooks.noop('java.reLoginView'),
    upLoginData: () => hooks.noop('java.upLoginData'),
    refreshJSLib: () => hooks.noop('java.refreshJSLib'),
    refreshContent: () => hooks.noop('java.refreshContent'),
    showBrowser: () => hooks.noop('java.showBrowser'),
    showReadingBrowser: () => hooks.noop('java.showReadingBrowser'),
    open: () => hooks.noop('java.open'),
    openUrl: () => hooks.noop('java.openUrl'),
    qread: () => hooks.noop('java.qread'),
    setContent: () => hooks.noop('java.setContent'),
    getAppVariant: () => 'legado',
    deviceID: () => 'debugger-device',
    androidId: () => '9774d56d682e549c',
    getWebViewUA: () => DEFAULT_UA,
    randomUUID: () => randomUUID(),

    getElement(rule) {
      const html = currentResult();
      if (!looksLikeHtml(html)) { warnOnce('getElement', 'java.getElement 当前 result 不是 HTML，返回空集合'); return selectChain('', String(rule ?? '')); }
      return selectChain(html, String(rule ?? ''));
    },
    getElements(rule) {
      const html = currentResult();
      if (!looksLikeHtml(html)) { warnOnce('getElements', 'java.getElements 当前 result 不是 HTML，返回空集合'); return selectChain('', String(rule ?? '')); }
      return selectChain(html, String(rule ?? ''));
    },
    getElementList(rule) {
      const els = java.getElement(rule);
      return Array.from(els);
    },
    getElementsList(rule) {
      const els = java.getElements(rule);
      return Array.from(els);
    },
    queryCss(rule) {
      const html = currentResult();
      return looksLikeHtml(html) ? evaluateSelector(html, String(rule ?? '')) : '';
    },

    getSource: () => sourceApi,
    put: (key, value) => store.put(key, value),
    // Legado 有两个 get 重载：get(key) 读变量，get(url, headers) 发 HTTP 请求。
    get(first, second) {
      if (arguments.length < 2) return store.get(first);
      return httpResponse('GET', first, { headers: second });
    },
    getString(rule, content) {
      const value = content === undefined || content === null || content === '' ? currentResult() : content;
      return evaluateRuleString(value, rule);
    },
    getStringList(rule, content) {
      const value = content === undefined || content === null || content === '' ? currentResult() : content;
      return evaluateRuleList(value, rule);
    },

    ajax(url, options) {
      const result = performSafe('GET', url, normalizeAjaxOptions(options));
      return result.res ? result.res.body : (result.error?.message ?? '');
    },
    ajaxAll(urls, options) {
      return Array.from(urls ?? []).map((url) => {
        const result = performSafe('GET', url, normalizeAjaxOptions(options));
        return makeResponse(result.res ?? { code: 0, headers: {}, body: result.error?.message ?? '', url: String(url) });
      });
    },
    ajaxTestAll(urls, options) {
      return java.ajaxAll(urls, options);
    },
    connect(url, headers) {
      return httpResponse('GET', url, { headers });
    },
    head(url, headers) {
      return httpResponse('HEAD', url, { headers });
    },
    post(url, body, headers) {
      return httpResponse('POST', url, { headers, body });
    },

    md5Encode,
    md5Encode16,
    base64Encode,
    base64Decode,
    base64DecodeToByteArray: base64DecodeBytes,
    hexEncodeToString: hexEncode,
    hexDecodeToString: hexDecode,
    hexDecodeToByteArray: hexDecodeBytes,
    digestHex,
    digestBase64Str: digestBase64,
    HMacHex: hmacHex,
    HMacBase64: hmacBase64,
    createSymmetricCrypto,
    createAsymmetricCrypto,
    createSign,
    strToBytes: encodeBytes,
    bytesToStr: decodeBytes,
    encodeURI(str, enc = 'UTF-8') {
      const label = normalizeCharset(enc) ?? 'utf-8';
      if (label !== 'utf-8') {
        throw new UnsupportedApiError('java.encodeURI', `离线只支持 UTF-8 编码，收到 ${enc}`);
      }
      return encodeURIComponent(String(str))
        .replace(/[!'()~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
        .replace(/%20/g, '+');
    },
    timeFormat(ts) {
      return formatDate(ts);
    },
    timeFormatUTC(ts, format, sh = 0) {
      return formatDate(ts, format, Number(sh) * 60);
    },
    htmlFormat(str) {
      warnOnce('htmlFormat', 'java.htmlFormat 需要 HTML 解析，已原样返回');
      return String(str);
    },
    t2s(text) {
      warnOnce('t2s', 'java.t2s（繁转简）需要字库，已原样返回');
      return String(text);
    },
    s2t(text) {
      warnOnce('s2t', 'java.s2t（简转繁）需要字库，已原样返回');
      return String(text);
    },
    toNumChapter: (title) => String(title ?? ''),
    toURL: (url, base) => {
      try {
        return new URL(String(url), base || undefined).toString();
      } catch {
        return String(url);
      }
    },
    getReadBookConfig: () => ({}),
    getThemeMode: () => 0,
    getThemeConfig: () => ({}),
    getVerificationCode: () => {
      warnOnce('java.getVerificationCode', 'java.getVerificationCode 需要真机 WebView 验证码识别，离线返回空串');
      return '';
    },

    // 真机 UI 类调用：fire-and-forget 的改为记录型 no-op，避免把已经成功的正文规则整条判失败
    startBrowser: () => {
      warnOnce('java.startBrowser', 'java.startBrowser 需要真机 WebView，已记录并跳过');
      return '';
    },
    startBrowserAwait: unsupported('java.startBrowserAwait', '返回值依赖真机交互（cookie/URL），离线无法模拟'),
    startBrowserDp: () => {
      warnOnce('java.startBrowserDp', 'java.startBrowserDp 需要真机 WebView，已记录并跳过');
      return '';
    },
    webView: unsupported('java.webView', '需要真机 WebView'),
    webViewGetSource: unsupported('java.webViewGetSource', '需要真机 WebView'),
    webViewGetOverrideUrl: unsupported('java.webViewGetOverrideUrl', '需要真机 WebView'),
    openVideoPlayer: () => {
      warnOnce('java.openVideoPlayer', 'java.openVideoPlayer 需要真机播放器，已记录并跳过');
      return '';
    },
    downloadFile: unsupported('java.downloadFile', '需要真机下载器'),
    cacheFile: unsupported('java.cacheFile', '需要真机缓存目录'),
    importScript: unsupported('java.importScript', '离线不加载外部脚本'),

    getFile: (path) => fs.readFileSync(String(path), 'utf8'),
    readFile: (path) => fs.readFileSync(String(path), 'utf8'),
    readTxtFile: (path) => fs.readFileSync(String(path), 'utf8'),
    deleteFile: (path) => fs.rmSync(String(path), { force: true }),
    getTxtInFolder: unsupported('java.getTxtInFolder', '需要真机目录'),
    getZipStringContent: unsupported('java.getZipStringContent', '需要真机压缩包'),
    getZipByteArrayContent: unsupported('java.getZipByteArrayContent', '需要真机压缩包'),
    getRarStringContent: unsupported('java.getRarStringContent', '需要真机压缩包'),
    get7zStringContent: unsupported('java.get7zStringContent', '需要真机压缩包'),
    unzipFile: unsupported('java.unzipFile', '需要真机压缩包'),
    un7zFile: unsupported('java.un7zFile', '需要真机压缩包'),
    unrarFile: unsupported('java.unrarFile', '需要真机压缩包'),
    unArchiveFile: unsupported('java.unArchiveFile', '需要真机压缩包'),
    queryBase64TTF: unsupported('java.queryBase64TTF', '需要字体解析'),
    queryTTF: unsupported('java.queryTTF', '需要字体解析'),
    replaceFont: unsupported('java.replaceFont', '需要字体解析'),
  };

  return java;
}
