import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
const require = createRequire(new URL('../../../runtime/package.json', import.meta.url));
const MAX_STDIN_BYTES = 1024 * 1024;
const chunks = [];
let totalBytes = 0;
let converter;
try {
  for await (const c of process.stdin) {
    const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    totalBytes += buf.length;
    if (totalBytes > MAX_STDIN_BYTES) {
      throw Object.assign(new Error('Render request exceeded 1 MiB stdin limit.'), { code: 'input_limit' });
    }
    chunks.push(buf);
  }
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const kit = await import(pathToFileURL(require.resolve('@deepseek-ai/libreoffice-kit')).href);
  converter = await kit.createConverter({ timeoutMs: request.timeoutMs ?? 180000, maxInputBytes: 128 * 1024 * 1024 });
  const result = await converter.renderImages({
    inputPath: request.path, outputDir: request.outputDir,
    dpi: request.dpi ?? 120, maxPages: request.maxRenderPages ?? 200,
  });
  process.stdout.write(JSON.stringify({ ok: true, result }));
} catch (e) {
  process.stdout.write(JSON.stringify({ ok: false, error: { code: e.code ?? 'render_failed', message: e.message } }));
  process.exitCode = 1;
} finally { if (converter) await converter.dispose(); }
