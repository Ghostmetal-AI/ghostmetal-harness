import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {validModelId, ImageRoutingError} from './router.js';
const EMPTY = () => ({version: 1, defaultModel: 'auto', sessions: {}});
const SESSION = /^[a-zA-Z0-9_-]{1,200}$/;
const validSession = value => typeof value === 'string' && SESSION.test(value) && !['__proto__','constructor','prototype'].includes(value);
export function preferencePath(root = process.env.GM_STATE_DIR ?? process.env.DSH_HOME) {
  return root ? path.join(path.resolve(root), 'image-settings', 'preferences.json') : null;
}
export class ImagePreferences {
  constructor(filename = preferencePath()) { this.filename = filename; this.memory = EMPTY(); this.tail = Promise.resolve(); }
  async read() {
    if (!this.filename) return structuredClone(this.memory);
    try {
      const info = await fs.stat(this.filename);
      if (info.size > 256 * 1024) throw Error('oversize');
      const value = JSON.parse(await fs.readFile(this.filename, 'utf8'));
      if (value.version !== 1 || !validModelId(value.defaultModel) || !value.sessions || typeof value.sessions !== 'object' || Array.isArray(value.sessions)) throw Error('invalid');
      if (Object.entries(value.sessions).some(([id,model]) => !validSession(id) || !validModelId(model))) throw Error('invalid');
      return {version: 1, defaultModel: value.defaultModel, sessions: {...value.sessions}};
    } catch (error) {
      if (error.code === 'ENOENT') return EMPTY();
      throw new ImageRoutingError('Не удалось прочитать настройки изображений. Выбор модели не изменён автоматически.', 'IMAGE_PREFERENCES_UNAVAILABLE');
    }
  }
  async status(sessionId) {
    if (sessionId !== undefined && !validSession(sessionId)) throw new ImageRoutingError('Некорректный идентификатор чата.', 'IMAGE_INVALID_SESSION');
    const value = await this.read();
    const override = sessionId && Object.hasOwn(value.sessions,sessionId) ? value.sessions[sessionId] : null;
    return {defaultModel: value.defaultModel, sessionModel: override, effectiveModel: override ?? value.defaultModel, persistent: !!this.filename};
  }
  async set({model, sessionId} = {}) {
    if ((model !== null && !validModelId(model)) || (sessionId !== undefined && !validSession(sessionId)) || (model === null && !sessionId)) throw new ImageRoutingError('Некорректная настройка модели.', 'IMAGE_INVALID_PREFERENCE');
    const job = this.tail.catch(() => {}).then(async () => {
      const value = await this.read();
      if (sessionId) { if (model === null) delete value.sessions[sessionId]; else value.sessions[sessionId] = model; }
      else value.defaultModel = model;
      if (Object.keys(value.sessions).length > 2000) throw new ImageRoutingError('Достигнут лимит отдельных настроек чатов. Удалите ненужный выбор модели.', 'IMAGE_PREFERENCE_LIMIT');
      if (!this.filename) this.memory = value;
      else {
        const temporary = `${this.filename}.${randomUUID()}.tmp`;
        try {
          await fs.mkdir(path.dirname(this.filename), {recursive: true});
          await fs.writeFile(temporary, JSON.stringify(value), {mode: 0o600, flag: 'wx'});
          await fs.rename(temporary, this.filename);
        } catch {
          await fs.unlink(temporary).catch(() => {});
          throw new ImageRoutingError('Настройка модели не сохранена. Предыдущий выбор остаётся действующим.', 'IMAGE_PREFERENCES_UNAVAILABLE');
        }
      }
      return this.status(sessionId);
    });
    this.tail = job; return job;
  }
}
export async function readImagePreference(sessionId, filename = preferencePath()) {
  return (await new ImagePreferences(filename).status(sessionId)).effectiveModel;
}
