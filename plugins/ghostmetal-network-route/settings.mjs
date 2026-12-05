import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const PROXY_MODES = new Set(['system', 'direct', 'custom']);
export const PROXY_PROTOCOLS = new Set(['http', 'https', 'socks5', 'socks5h']);

export const DEFAULT_PROXY_SETTINGS = Object.freeze({
  mode: 'system',
  protocol: 'http',
  host: '',
  port: '',
  username: '',
  password: '',
  bypass: '',
});

export function normalizeProxySettings(input = {}, previous = DEFAULT_PROXY_SETTINGS) {
  const mode = input.mode !== undefined ? String(input.mode).trim().toLowerCase() : (previous.mode ?? 'system');
  if (!PROXY_MODES.has(mode)) throw Object.assign(new Error('Invalid proxy mode'), { code: 'INVALID_PROXY_MODE' });

  const protocol = input.protocol !== undefined ? String(input.protocol).trim().toLowerCase() : (previous.protocol ?? 'http');
  if (!PROXY_PROTOCOLS.has(protocol)) throw Object.assign(new Error('Invalid proxy protocol'), { code: 'INVALID_PROXY_PROTOCOL' });

  const host = input.host !== undefined ? String(input.host).trim() : String(previous.host ?? '').trim();
  const portRaw = input.port !== undefined ? String(input.port).trim() : String(previous.port ?? '').trim();
  const username = input.username !== undefined ? String(input.username).trim() : String(previous.username ?? '').trim();
  const bypass = input.bypass !== undefined ? String(input.bypass).trim() : String(previous.bypass ?? '').trim();

  let password;
  if (input.clearPassword === true) password = '';
  else if (typeof input.password === 'string' && input.password.length > 0) password = input.password;
  else password = String(previous.password ?? '');

  if (mode === 'custom') {
    if (!host || /[\s/\\@?#\r\n]/.test(host)) {
      throw Object.assign(new Error('Provide a valid proxy host (hostname or IP without scheme or path).'), { code: 'INVALID_PROXY_HOST' });
    }
    const portNum = Number(portRaw);
    if (!portRaw || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw Object.assign(new Error('Provide a valid proxy port from 1 to 65535.'), { code: 'INVALID_PROXY_PORT' });
    }
    if (/[\r\n]/.test(username) || /[\r\n]/.test(password)) {
      throw Object.assign(new Error('Proxy credentials cannot contain line breaks.'), { code: 'INVALID_PROXY_CREDENTIALS' });
    }
  }

  return { mode, protocol, host, port: portRaw, username, password, bypass };
}

export function buildCustomProxyUrl(settings) {
  if (!settings || settings.mode !== 'custom' || !settings.host || !settings.port) return null;
  const auth = settings.username
    ? `${encodeURIComponent(settings.username)}${settings.password ? ':' + encodeURIComponent(settings.password) : ''}@`
    : '';
  const hostPart = settings.host.includes(':') && !settings.host.startsWith('[') ? `[${settings.host}]` : settings.host;
  return `${settings.protocol}://${auth}${hostPart}:${settings.port}`;
}

export function parseBypassList(bypass) {
  return String(bypass ?? '').split(/[;,\s]+/).map(x => x.trim()).filter(Boolean);
}

export function publicProxySettings(settings) {
  const s = settings ?? DEFAULT_PROXY_SETTINGS;
  return {
    mode: s.mode,
    protocol: s.protocol,
    host: s.host,
    port: s.port,
    username: s.username,
    hasPassword: Boolean(s.password),
    bypass: s.bypass,
  };
}

export class ProxySettingsStore {
  constructor(filename) {
    this.filename = filename ? path.resolve(filename) : null;
    this.current = this.#load();
  }
  #load() {
    if (!this.filename) return { ...DEFAULT_PROXY_SETTINGS };
    try {
      const raw = JSON.parse(fs.readFileSync(this.filename, 'utf8'));
      return normalizeProxySettings(raw, DEFAULT_PROXY_SETTINGS);
    } catch {
      return { ...DEFAULT_PROXY_SETTINGS };
    }
  }
  get() {
    return { ...this.current };
  }
  publicView() {
    return publicProxySettings(this.current);
  }
  update(patch = {}) {
    const next = normalizeProxySettings(patch, this.current);
    if (this.filename) {
      fs.mkdirSync(path.dirname(this.filename), { recursive: true });
      const tmp = `${this.filename}.${randomUUID()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
      try { fs.renameSync(tmp, this.filename); }
      catch (err) { try { fs.unlinkSync(tmp); } catch {} throw err; }
    }
    this.current = next;
    return this.get();
  }
}
