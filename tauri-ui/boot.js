const markEl = document.getElementById('boot-mark');
const statusEl = document.getElementById('boot-status');
const progressEl = document.getElementById('boot-progress');
const progressFillEl = document.getElementById('boot-progress-fill');
const errorEl = document.getElementById('boot-error');
const actionsEl = document.getElementById('boot-actions');
const retryBtn = document.getElementById('boot-retry');

const STAGE_PROGRESS = Object.freeze({
  initial: { min: 0.08, cap: 0.16 },
  spawning_sidecar: { min: 0.18, cap: 0.26 },
  preparing_profile: { min: 0.30, cap: 0.40 },
  starting_dsh: { min: 0.42, cap: 0.84 },
  connecting_session: { min: 0.88, cap: 0.92 },
  authenticating: { min: 0.94, cap: 0.97 },
  opening: { min: 1.0, cap: 1.0 },
});

let currentMessage = 'Starting local runtime...';
let startedAt = Date.now();
let elapsedTimer = null;
let progress = STAGE_PROGRESS.initial.min;
let progressCap = STAGE_PROGRESS.initial.cap;
let progressTimer = null;

function renderProgress() {
  const clamped = Math.max(0, Math.min(1, progress));
  if (progressFillEl) {
    progressFillEl.style.transform = `scaleX(${clamped.toFixed(4)})`;
  }
  if (progressEl) {
    progressEl.setAttribute('aria-valuenow', String(Math.round(clamped * 100)));
  }
}

function advanceProgressStage(stageKey) {
  const stage = STAGE_PROGRESS[stageKey];
  if (!stage) return;
  if (stage.min > progress) progress = stage.min;
  if (stage.cap > progressCap) progressCap = stage.cap;
  renderProgress();
}

function resetProgress() {
  progress = STAGE_PROGRESS.initial.min;
  progressCap = STAGE_PROGRESS.initial.cap;
  if (progressEl) progressEl.hidden = false;
  renderProgress();
}

function renderLoadingStatus() {
  const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
  statusEl.textContent = elapsedSec >= 3
    ? `${currentMessage} (${elapsedSec}s)`
    : currentMessage;
}

function stopBootTimers() {
  if (elapsedTimer !== null) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
  if (progressTimer !== null) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
}

function startBootTimers() {
  stopBootTimers();
  startedAt = Date.now();
  elapsedTimer = setInterval(renderLoadingStatus, 1000);
  progressTimer = setInterval(() => {
    if (progress < progressCap) {
      progress = Math.min(progressCap, progress + (progressCap - progress) * 0.08);
      renderProgress();
    }
  }, 250);
}

function setLoading(message, stageKey) {
  currentMessage = message;
  markEl.dataset.state = 'loading';
  if (progressEl) progressEl.hidden = false;
  if (stageKey) advanceProgressStage(stageKey);
  renderLoadingStatus();
  errorEl.hidden = true;
  errorEl.textContent = '';
  actionsEl.hidden = true;
  retryBtn.disabled = true;
}

function setError(message, detail) {
  stopBootTimers();
  markEl.dataset.state = 'error';
  statusEl.textContent = message;
  if (progressEl) progressEl.hidden = true;
  errorEl.textContent = detail || 'Unknown error';
  errorEl.hidden = false;
  actionsEl.hidden = false;
  retryBtn.disabled = false;
}

function formatError(err) {
  if (typeof err === 'string') return err;
  if (err && typeof err.message === 'string') return err.message;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

async function bootstrap() {
  let unlistenProgress = null;
  resetProgress();
  startBootTimers();
  setLoading('Starting local runtime...', 'initial');
  try {
    const tauri = window.__TAURI__;
    if (!tauri || !tauri.core || typeof tauri.core.invoke !== 'function') {
      throw new Error('Tauri IPC bridge is unavailable.');
    }

    if (tauri.event && typeof tauri.event.listen === 'function') {
      try {
        unlistenProgress = await tauri.event.listen('sidecar-boot-progress', (ev) => {
          const msg = ev?.payload?.message;
          const stage = ev?.payload?.progress;
          if (typeof msg === 'string' && msg.trim()) {
            setLoading(msg.trim(), typeof stage === 'string' ? stage : undefined);
          } else if (typeof stage === 'string') {
            advanceProgressStage(stage);
          }
        });
      } catch {}
    }

    const info = await tauri.core.invoke('sidecar_bootstrap');
    if (!info || !info.port || !info.bearerToken) {
      throw new Error('Invalid sidecar bootstrap payload.');
    }

    const baseUrl = `http://127.0.0.1:${info.port}`;
    setLoading('Authenticating local session...', 'authenticating');

    const authResponse = await fetch(`${baseUrl}/__gm_tauri/auth`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${info.bearerToken}`,
      },
      credentials: 'include',
    });

    if (!authResponse.ok) {
      throw new Error(`Local session authentication failed (HTTP ${authResponse.status}).`);
    }

    const enterCode = authResponse.headers.get('X-GM-Enter-Code');
    setLoading('Opening GhostMetal...', 'opening');
    stopBootTimers();
    if (typeof unlistenProgress === 'function') {
      unlistenProgress();
      unlistenProgress = null;
    }
    if (enterCode) {
      window.location.replace(`${baseUrl}/__gm_tauri/enter?code=${encodeURIComponent(enterCode)}`);
    } else {
      window.location.replace(`${baseUrl}/`);
    }
  } catch (err) {
    if (typeof unlistenProgress === 'function') {
      unlistenProgress();
      unlistenProgress = null;
    }
    setError('Could not start GhostMetal local runtime. Click Retry to try again.', formatError(err));
  }
}

retryBtn.addEventListener('click', () => {
  void bootstrap();
});

void bootstrap();
