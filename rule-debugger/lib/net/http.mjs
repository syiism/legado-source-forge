import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import { decodeBody, detectCharset } from './charset.mjs';

export class NetworkError extends Error {
  constructor(code, message, url) {
    super(message);
    this.name = 'NetworkError';
    this.code = code;
    this.url = url;
  }
}

function normalizeHeaders(headers) {
  if (!headers) return {};
  if (typeof headers === 'string') {
    try {
      return JSON.parse(headers);
    } catch {
      return {};
    }
  }
  return { ...headers };
}

// 发送前需要把非 ASCII 字符百分号编码，但不能把 URL 里已有的 %XX 再编码成 %25XX。
// 按合法转义切片：转义段原样保留，其余段交给 encodeURI。
export function encodeUrlForRequest(url) {
  return String(url)
    .split(/(%[0-9A-Fa-f]{2})/g)
    .map((part, index) => (index % 2 === 1 ? part : encodeURI(part)))
    .join('');
}

const MAX_REDIRECTS = 5;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

// Legado 的 data URI 不走网络；带 type 选项时返回原始字节的 hex。
function dataUriResponse(url, { type, preferCharset } = {}) {
  const match = /^data:[^,]*;base64,([\s\S]*)$/i.exec(String(url).trim());
  if (!match) return null;
  const bytes = Buffer.from(match[1].replace(/\s+/g, ''), 'base64');
  const charset = type != null ? null : (preferCharset ?? 'utf-8');
  return {
    code: 200,
    headers: {},
    body: type != null ? bytes.toString('hex') : decodeBody(bytes, charset),
    bytes: bytes.length,
    url,
    charset,
    mode: 'data',
  };
}

export class HttpClient {
  constructor({
    jar,
    cassette,
    offline = false,
    timeout = 15000,
    ua,
    defaultHeaders = {},
    charset,
    onCall,
  } = {}) {
    this.jar = jar;
    this.cassette = cassette;
    this.offline = offline;
    this.timeout = timeout;
    this.ua = ua;
    this.defaultHeaders = normalizeHeaders(defaultHeaders);
    this.charset = charset;
    this.onCall = onCall;
    this.worker = null;
    this.workerPort = null;
  }

  ensureWorker() {
    if (this.worker) return;
    const { port1, port2 } = new MessageChannel();
    const worker = new Worker(new URL('./node-request-worker.mjs', import.meta.url), {
      workerData: { port: port2 },
      transferList: [port2],
    });
    worker.unref();
    port1.unref?.();
    this.worker = worker;
    this.workerPort = port1;
  }

  resetWorker() {
    try {
      this.worker?.terminate();
    } catch {}
    try {
      this.workerPort?.close();
    } catch {}
    this.worker = null;
    this.workerPort = null;
  }

  syncNodeRequest(method, url, headers, body, timeout) {
    this.ensureWorker();
    const control = new SharedArrayBuffer(4);
    const flag = new Int32Array(control);
    this.workerPort.postMessage({ method, url, headers, body, timeout, control });
    // worker 内部按 timeout 主动中止；这里多留出启动与 IPC 余量。
    const waitMs = Math.max(1, timeout) + 2000;
    const waited = Atomics.wait(flag, 0, 0, waitMs);
    const received = receiveMessageOnPort(this.workerPort);
    if (!received) {
      this.resetWorker();
      const code = waited === 'timed-out' ? 'TIMEOUT' : 'NETWORK';
      throw new NetworkError(code, `请求超时（${timeout}ms）：${method} ${url}`, url);
    }
    const response = received.message;
    if (!response.ok) {
      throw new NetworkError(response.error?.code || 'NETWORK', response.error?.message || '网络请求失败', url);
    }
    return {
      status: response.status,
      headers: response.headers ?? {},
      setCookie: response.setCookie ?? [],
      body: Buffer.from(response.body),
    };
  }

  mergedHeaders(headers, url) {
    const merged = { ...this.defaultHeaders, ...normalizeHeaders(headers) };
    if (this.ua) merged['User-Agent'] = this.ua;
    const hasCookie = Object.keys(merged).some((k) => k.toLowerCase() === 'cookie');
    if (!hasCookie) {
      const cookie = this.jar?.headerFor(url);
      if (cookie) merged.Cookie = cookie;
    }
    return merged;
  }

  request(method, url, { headers, body = '', charset, type } = {}) {
    const m = String(method || 'GET').toUpperCase();
    const started = Date.now();
    const prefer = charset ?? this.charset;

    const local = dataUriResponse(url, { type, preferCharset: prefer });
    if (local) {
      this.onCall?.({ method: m, url, status: local.code, bytes: local.bytes, ms: Date.now() - started, mode: local.mode, charset: local.charset });
      return local;
    }

    const hit = this.cassette?.get(m, url, body);
    if (hit) {
      const rawBytes = Buffer.from(hit.body ?? '', 'utf8');
      const cs = type != null ? null : detectCharset({ headers: hit.headers, bytes: rawBytes, prefer });
      this.jar?.fromSetCookie(url, hit.setCookie);
      const out = {
        code: hit.status,
        headers: hit.headers ?? {},
        body: type != null ? rawBytes.toString('hex') : hit.body ?? '',
        bytes: rawBytes.length,
        url: hit.finalUrl || url,
        charset: cs,
        mode: 'replay',
      };
      this.onCall?.({ method: m, url, status: out.code, bytes: out.bytes, ms: Date.now() - started, mode: 'replay', charset: cs });
      return out;
    }

    if (this.offline) {
      const err = this.cassette
        ? this.cassette.miss(m, url, body)
        : new NetworkError('OFFLINE', `离线模式禁止网络请求：${m} ${url}`, url);
      this.onCall?.({ method: m, url, status: 0, bytes: 0, ms: Date.now() - started, mode: 'error', charset: null, error: err.code ?? 'ERROR' });
      throw err;
    }

    let result;
    try {
      result = this.live(m, url, headers ?? {}, body, prefer, type);
    } catch (err) {
      this.onCall?.({ method: m, url, status: 0, bytes: 0, ms: Date.now() - started, mode: 'error', charset: null, error: err.code ?? 'ERROR' });
      throw err;
    }
    if (this.cassette?.record) {
      this.cassette.store({
        key: this.cassette.constructor.key(m, url, body),
        method: m,
        url,
        status: result.code,
        headers: result.headers,
        finalUrl: result.url,
        setCookie: result.setCookie,
        body: result._rawBody ?? result.body,
      });
    }
    this.onCall?.({ method: m, url, status: result.code, bytes: result.bytes, ms: Date.now() - started, mode: 'live', charset: result.charset });
    return result;
  }

  live(method, url, headers, body, preferCharset, type) {
    let currentUrl = url;
    let currentMethod = String(method || 'GET').toUpperCase();
    let currentBody = body;
    let redirects = 0;
    while (true) {
      // 每一跳都重新合并 jar：重定向响应里的 Set-Cookie 必须作用于下一跳。
      const merged = this.mergedHeaders(headers, currentUrl);
      const hop = this.nodeOnce(currentMethod, currentUrl, merged, currentBody, preferCharset);
      this.jar?.fromSetCookie(currentUrl, hop.setCookie);
      const location = hop.headers.location;
      if (location && REDIRECT_STATUS.has(hop.status)) {
        if (redirects >= MAX_REDIRECTS) {
          throw new NetworkError('TOO_MANY_REDIRECTS', `重定向超过 ${MAX_REDIRECTS} 次：${url}`, url);
        }
        let nextUrl = '';
        try {
          nextUrl = new URL(location, currentUrl).toString();
        } catch {
          nextUrl = '';
        }
        if (nextUrl) {
          redirects += 1;
          if (currentMethod !== 'HEAD' && [301, 302, 303].includes(hop.status)) {
            currentMethod = 'GET';
            currentBody = '';
          }
          currentUrl = nextUrl;
          continue;
        }
      }
      return {
        code: hop.status,
        headers: hop.headers,
        body: type != null ? hop.bodyBuf.toString('hex') : hop.text,
        _rawBody: hop.text,
        bytes: hop.bodyBuf.length,
        url: currentUrl,
        charset: type != null ? null : hop.charset,
        setCookie: hop.setCookie,
        mode: 'live',
      };
    }
  }

  nodeOnce(method, url, headers, body, preferCharset) {
    // OkHttp 会把非 ASCII 查询参数按 UTF-8 百分号编码；注意不能把已有的 %XX 二次编码。
    const requestUrl = encodeUrlForRequest(url);
    const response = this.syncNodeRequest(method, requestUrl, headers, body, this.timeout);
    const bodyBuf = response.body;
    const respHeaders = response.headers;
    const charset = detectCharset({ headers: respHeaders, bytes: bodyBuf, prefer: preferCharset });
    return {
      status: response.status,
      headers: respHeaders,
      setCookie: response.setCookie,
      bodyBuf,
      text: decodeBody(bodyBuf, charset),
      charset,
    };
  }
}
