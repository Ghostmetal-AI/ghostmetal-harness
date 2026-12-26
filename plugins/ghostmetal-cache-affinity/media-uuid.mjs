import { createHash } from 'node:crypto';

const MEDIA_FIELDS = Object.freeze({
  image_url: 'image_url',
  video_url: 'video_url',
  input_video: 'input_video',
});

export function computeMediaUuid(partType, detail, dataUrl) {
  return createHash('sha256')
    .update(JSON.stringify([String(partType ?? ''), String(detail ?? ''), String(dataUrl ?? '')]))
    .digest('hex');
}

export function extractInlineMedia(part) {
  if (!part || typeof part !== 'object' || Array.isArray(part)) return null;
  const field = MEDIA_FIELDS[part.type];
  if (!field) return null;
  const mediaObj = part[field];
  if (!mediaObj || typeof mediaObj !== 'object' || Array.isArray(mediaObj)) return null;
  const dataUrl = mediaObj.url;
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const detail = typeof mediaObj.detail === 'string' ? mediaObj.detail : '';
  return { field, mediaObj, dataUrl, detail };
}

function readHeaderCI(headers, targetName) {
  if (!headers) return '';
  const target = targetName.toLowerCase();
  if (typeof headers.get === 'function') {
    return String(headers.get(target) ?? '').trim();
  }
  if (typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === target && v != null) return String(v).trim();
    }
  }
  return '';
}

function parseJsonSafe(rawBody) {
  if (rawBody && typeof rawBody === 'object') return rawBody;
  if (typeof rawBody !== 'string') return null;
  const trimmed = rawBody.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

export function classifyMedia409(status, headers, rawBody) {
  if (status !== 409) return null;
  const state = readHeaderCI(headers, 'x-ghostmetal-state').toLowerCase();
  const parsed = parseJsonSafe(rawBody);
  const bodyCode = String(parsed?.error?.code ?? parsed?.code ?? '').trim().toLowerCase();
  if (state === 'media_cache_miss' || bodyCode === 'media_cache_miss') {
    const rawMissing = parsed?.missing_uuids ?? parsed?.error?.missing_uuids;
    const missingUuids = new Set();
    if (Array.isArray(rawMissing)) {
      for (const id of rawMissing) {
        if (typeof id === 'string' && id.trim().length > 0 && id.length <= 128) {
          missingUuids.add(id.trim());
        }
      }
    }
    return { kind: 'media_cache_miss', missingUuids };
  }
  if (state === 'media_uuid_unsupported' || bodyCode === 'media_uuid_unsupported') {
    return { kind: 'media_uuid_unsupported' };
  }
  return null;
}

function isValidUuid(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= 128;
}

export function createMediaUuidStore({ maxScopes = 128, maxBlobsPerSession = 512 } = {}) {
  const scopes = new Map();
  const blobsBySession = new Map();
  const stats = { sentWithData: 0, sentAsRef: 0, warmedMarks: 0, cacheMisses: 0, unsupportedFallbacks: 0 };

  function scopeKey(sessionId, model) {
    return `${String(sessionId)}\0${String(model)}`;
  }

  function getScope(sessionId, model, create = false) {
    const key = scopeKey(sessionId, model);
    let scope = scopes.get(key);
    if (!scope && create) {
      scope = { warmed: new Set(), unsupported: false };
      scopes.set(key, scope);
      if (scopes.size > maxScopes) {
        const oldest = scopes.keys().next().value;
        if (oldest !== key) scopes.delete(oldest);
      }
    }
    return scope;
  }

  function getSessionBlobs(sessionId, create = false) {
    const key = String(sessionId);
    let blobs = blobsBySession.get(key);
    if (!blobs && create) {
      blobs = new Map();
      blobsBySession.set(key, blobs);
      if (blobsBySession.size > maxScopes) {
        const oldest = blobsBySession.keys().next().value;
        if (oldest !== key) blobsBySession.delete(oldest);
      }
    }
    return blobs;
  }

  function rememberBlob(sessionId, uuid, entry) {
    const blobs = getSessionBlobs(sessionId, true);
    if (blobs.has(uuid)) blobs.delete(uuid);
    blobs.set(uuid, entry);
    if (blobs.size > maxBlobsPerSession) {
      const oldest = blobs.keys().next().value;
      if (oldest !== uuid) blobs.delete(oldest);
    }
  }

  function prepareRequest(body, { sessionId, model, forceFullUuids = null, disableNullRefs = false } = {}) {
    const sentUuids = new Set();
    const nullRefUuids = new Set();
    if (!body || !Array.isArray(body.messages) || !sessionId || !model) {
      return { body, sentUuids, nullRefUuids, changed: false };
    }
    const scope = getScope(sessionId, model, true);
    if (scope.unsupported || disableNullRefs) {
      return { body, sentUuids, nullRefUuids, changed: false };
    }

    let messagesChanged = false;
    const nextMessages = body.messages.map((message) => {
      if (!message || !Array.isArray(message.content)) return message;
      let contentChanged = false;
      const nextContent = message.content.map((part) => {
        const media = extractInlineMedia(part);
        if (!media) return part;
        const uuid = isValidUuid(part.uuid)
          ? part.uuid
          : computeMediaUuid(part.type, media.detail, media.dataUrl);
        rememberBlob(sessionId, uuid, { type: part.type, field: media.field, mediaObj: media.mediaObj });
        sentUuids.add(uuid);
        const forcedFull = forceFullUuids && forceFullUuids.has(uuid);
        if (scope.warmed.has(uuid) && !forcedFull) {
          contentChanged = true;
          nullRefUuids.add(uuid);
          stats.sentAsRef++;
          return { ...part, [media.field]: null, uuid };
        }
        stats.sentWithData++;
        if (part.uuid === uuid) return part;
        contentChanged = true;
        return { ...part, [media.field]: media.mediaObj, uuid };
      });
      if (!contentChanged) return message;
      messagesChanged = true;
      return { ...message, content: nextContent };
    });

    return {
      body: messagesChanged ? { ...body, messages: nextMessages } : body,
      sentUuids,
      nullRefUuids,
      changed: messagesChanged,
    };
  }

  function markWarmed(sessionId, model, uuids) {
    if (!sessionId || !model || !uuids) return;
    const scope = getScope(sessionId, model, true);
    if (scope.unsupported) return;
    for (const uuid of uuids) {
      if (isValidUuid(uuid)) {
        scope.warmed.add(uuid);
        stats.warmedMarks++;
      }
    }
  }

  function markMiss(sessionId, model, missingUuids) {
    const scope = getScope(sessionId, model, false);
    if (!scope || !missingUuids) return;
    stats.cacheMisses++;
    for (const uuid of missingUuids) {
      scope.warmed.delete(uuid);
    }
  }

  function markUnsupported(sessionId, model) {
    const scope = getScope(sessionId, model, true);
    scope.unsupported = true;
    scope.warmed.clear();
    stats.unsupportedFallbacks++;
  }

  function isUnsupported(sessionId, model) {
    return getScope(sessionId, model, false)?.unsupported === true;
  }

  function getData(sessionId, uuid) {
    return getSessionBlobs(sessionId, false)?.get(uuid);
  }

  return {
    prepareRequest,
    markWarmed,
    markMiss,
    markUnsupported,
    isUnsupported,
    getData,
    status: () => ({ ...stats, scopes: scopes.size }),
  };
}
