import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {sanitizedChildEnv} from '../ghostmetal-assurance/security.mjs';

// Runtime readiness must never decide whether the plugin and its diagnostics exist.
// Keep registration synchronous; run the bounded preflight after registration.
export function createRuntimeReadiness(runtime, config = {}, notify = () => {}) {
  let state = {status: 'pending', ready: false, checkedAt: null, preflight: null, error: null};
  let pending;
  const timeout = config.preflightTimeoutMs ?? 60000;
  if (!Number.isInteger(timeout) || timeout < 50 || timeout > 120000) throw new Error('preflightTimeoutMs must be an integer from 50 to 120000');
  const redact = text => {
    let value = String(text ?? '');
    for (const [key, secret] of Object.entries(process.env)) if (/KEY|TOKEN|SECRET|PASSWORD/i.test(key) && secret?.length > 5) value = value.split(secret).join('[REDACTED]');
    return value.replace(/Bearer\s+[^\s'";,]+/gi, 'Bearer [REDACTED]').slice(0, 2000);
  };
  const transition = patch => { state = {...state, ...patch}; try { notify({...state}); } catch {} };
  const fail = (code, message) => transition({status: 'failed', ready: false, checkedAt: new Date().toISOString(), error: {code, message: redact(message)}});
  const checkFile = (value, label) => {
    if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error(`${label} requires an absolute path`);
    if (!fs.statSync(value).isFile()) throw new Error(`${label} is not a file`);
  };
  async function check() {
    transition({status: 'checking', ready: false, error: null});
    try {
      if(runtime.resolutionError)throw Object.assign(new Error(runtime.resolutionError.message),{code:runtime.resolutionError.code});
      checkFile(runtime.python, 'ARTIFACT_RUNTIME_PYTHON');
      if (!runtime.preflight) {
        // Explicitly distinguish path availability from verified package readiness.
        transition({status: 'available', ready: true, checkedAt: new Date().toISOString(), preflight: null});
        return;
      }
      checkFile(runtime.preflight, 'ARTIFACT_RUNTIME_PREFLIGHT');
      const stdout = await new Promise((resolve, reject) => {
        execFile(runtime.python, [runtime.preflight, '--repair'], {encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 1024 * 1024, env: sanitizedChildEnv({PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8'}, {includeUserDirs: true, includeProxy: true})}, (error, output) => {
          if (error) {
            const failure = new Error(error.killed ? `Preflight exceeded ${timeout}ms` : `Preflight exited unsuccessfully (${error.code ?? 'unknown'})`);
            failure.code = error.killed ? 'ARTIFACT_RUNTIME_PREFLIGHT_TIMEOUT' : 'ARTIFACT_RUNTIME_PREFLIGHT_EXEC_FAILED';
            reject(failure);
          } else resolve(output);
        });
      });
      let report;
      try { report = JSON.parse(stdout); } catch { const error = new Error('Preflight returned invalid JSON'); error.code = 'ARTIFACT_RUNTIME_PREFLIGHT_INVALID_JSON'; throw error; }
      if (report?.status !== 'passed') { const error = new Error('Preflight did not report passed'); error.code = 'ARTIFACT_RUNTIME_PREFLIGHT_FAILED'; throw error; }
      transition({status: 'passed', ready: true, checkedAt: new Date().toISOString(), preflight: {status: report.status, elapsedSeconds: report.elapsed_seconds, networkUsed: report.network_used}, error: null});
    } catch (error) { fail(error.code?.startsWith?.('ARTIFACT_RUNTIME_') ? error.code : 'ARTIFACT_RUNTIME_UNAVAILABLE', error.message); }
  }
  function start() { return pending ??= check(); }
  return {
    start,
    snapshot: () => structuredClone(state),
    async requireReady() {
      await start();
      if (!state.ready) { const error = new Error(`${state.error?.code ?? 'ARTIFACT_RUNTIME_UNAVAILABLE'}: ${state.error?.message ?? state.status}`); error.code = state.error?.code ?? 'ARTIFACT_RUNTIME_UNAVAILABLE'; throw error; }
      return structuredClone(state);
    },
  };
}
