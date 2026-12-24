import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const VALID_STATUSES = new Set([
  'UNSIGNED_PREVIEW_PACKAGED',
  'UNSIGNED_UNPACKED_PREVIEW',
  'SIGNED_PREVIEW_PACKAGED',
]);

const ASSET_MAP = Object.freeze({
  'win-x64:.exe': {
    file: 'GhostMetal-Alpha-win-x64-setup.exe',
    key: 'win-x64',
    platform: 'windows',
    arch: 'x64',
    format: 'nsis-installer',
    label: 'Windows (x64 Installer)',
  },
  'win-x64:.zip': {
    file: 'GhostMetal-Alpha-win-x64-portable.zip',
    key: 'win-x64-portable',
    platform: 'windows',
    arch: 'x64',
    format: 'portable-zip',
    label: 'Windows (x64 Portable ZIP)',
  },
  'mac-arm64:.dmg': {
    file: 'GhostMetal-Alpha-mac-arm64.dmg',
    key: 'mac-arm64',
    platform: 'macos',
    arch: 'arm64',
    format: 'dmg',
    label: 'macOS (Apple Silicon)',
  },
  'mac-x64:.dmg': {
    file: 'GhostMetal-Alpha-mac-x64.dmg',
    key: 'mac-x64',
    platform: 'macos',
    arch: 'x64',
    format: 'dmg',
    label: 'macOS (Intel)',
  },
  'linux-x64:.AppImage': {
    file: 'GhostMetal-Alpha-linux-x64.AppImage',
    key: 'linux-x64-appimage',
    platform: 'linux',
    arch: 'x64',
    format: 'appimage',
    label: 'Linux (x64 AppImage)',
  },
  'linux-x64:.deb': {
    file: 'GhostMetal-Alpha-linux-amd64.deb',
    key: 'linux-x64-deb',
    platform: 'linux',
    arch: 'x64',
    format: 'deb',
    label: 'Linux (Debian/Ubuntu .deb)',
  },
});

async function sha256File(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

function formatBytes(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function resolveExtension(filename) {
  for (const ext of ['.AppImage', '.exe', '.dmg', '.deb', '.zip']) {
    if (filename.endsWith(ext)) return ext;
  }
  return path.extname(filename);
}

async function findReceipts(dir, found = []) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await findReceipts(full, found);
    else if (entry.isFile() && entry.name === 'build.json') found.push(full);
  }
  return found;
}

export async function assembleRelease({
  inputDir,
  outputDir,
  tag,
  repository = 'Ghostmetal-AI/ghostmetal-harness',
  commit = '',
  requireTargets = [],
  channel = 'alpha',
  publishedAt = new Date().toISOString(),
  mergeManifest = '',
}) {
  if (!inputDir || !outputDir) throw new Error('INPUT_AND_OUTPUT_REQUIRED');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,64}$/.test(tag || '')) throw new Error('INVALID_RELEASE_TAG');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw new Error('INVALID_REPOSITORY');

  const receipts = await findReceipts(path.resolve(inputDir));
  if (!receipts.length) throw new Error('NO_BUILD_RECEIPTS_FOUND');

  await fs.rm(outputDir, { recursive: true, force: true });
  await fs.mkdir(outputDir, { recursive: true });

  const assets = [];
  const downloads = {};
  const targetsSeen = new Set();
  const seenFiles = new Set();
  let upstreamCommit = '';

  for (const receiptPath of receipts.sort()) {
    const receipt = JSON.parse(await fs.readFile(receiptPath, 'utf8'));
    if (!VALID_STATUSES.has(receipt.status)) {
      throw new Error(`INVALID_RECEIPT_STATUS:${receipt.target || 'unknown'}:${receipt.status || 'missing'}`);
    }
    const target = String(receipt.target || '');
    if (!target) throw new Error(`RECEIPT_MISSING_TARGET:${receiptPath}`);
    if (!Array.isArray(receipt.artifacts) || receipt.artifacts.length === 0) {
      throw new Error(`RECEIPT_MISSING_ARTIFACTS:${target}`);
    }
    if (receipt.upstreamCommit) upstreamCommit = receipt.upstreamCommit;
    targetsSeen.add(target);

    const receiptDir = path.dirname(receiptPath);
    for (const item of receipt.artifacts) {
      const ext = resolveExtension(item.file || '');
      const spec = ASSET_MAP[`${target}:${ext}`];
      if (!spec) continue;
      if (seenFiles.has(spec.file)) throw new Error(`DUPLICATE_RELEASE_ASSET:${spec.file}`);

      const srcPath = path.join(receiptDir, item.file);
      const stat = await fs.stat(srcPath);
      if (!stat.isFile() || stat.size < 1024) throw new Error(`INVALID_ARTIFACT_FILE:${srcPath}`);

      const actualSha = await sha256File(srcPath);
      if (item.sha256 && actualSha !== item.sha256) {
        throw new Error(`ARTIFACT_HASH_MISMATCH:${item.file}:${actualSha}!=${item.sha256}`);
      }

      const dstPath = path.join(outputDir, spec.file);
      await fs.copyFile(srcPath, dstPath);
      seenFiles.add(spec.file);

      const assetSigned = Boolean(item.signed ?? (receipt.signed && receipt.status === 'SIGNED_PREVIEW_PACKAGED'));
      const assetProvider = assetSigned ? String(item.signingProvider || receipt.signingProvider || '') || undefined : undefined;

      const entry = {
        key: spec.key,
        target,
        platform: spec.platform,
        arch: spec.arch,
        format: spec.format,
        label: spec.label,
        file: spec.file,
        originalFile: item.file,
        bytes: stat.size,
        sha256: actualSha,
        signed: assetSigned,
        ...(assetProvider ? { signingProvider: assetProvider } : {}),
        downloadUrl: `https://github.com/${repository}/releases/download/${tag}/${spec.file}`,
      };
      assets.push(entry);
      downloads[spec.key] = entry;
    }
  }

  if (mergeManifest) {
    const prevManifest = JSON.parse(await fs.readFile(path.resolve(mergeManifest), 'utf8'));
    if (prevManifest?.schema !== 1 || prevManifest.tag !== tag || prevManifest.repository !== repository) {
      throw new Error('MERGE_MANIFEST_IDENTITY_MISMATCH');
    }
    const allowedFiles = new Set(Object.values(ASSET_MAP).map((spec) => spec.file));
    for (const prev of Array.isArray(prevManifest.assets) ? prevManifest.assets : []) {
      if (!prev || typeof prev !== 'object' || !allowedFiles.has(prev.file)) continue;
      if (seenFiles.has(prev.file) || downloads[prev.key]) continue;
      if (!/^[a-f0-9]{64}$/.test(prev.sha256 || '') || !Number.isSafeInteger(prev.bytes) || prev.bytes < 1024) {
        throw new Error(`MERGE_MANIFEST_INVALID_ASSET:${prev.file}`);
      }
      const expectedUrl = `https://github.com/${repository}/releases/download/${tag}/${prev.file}`;
      if (prev.downloadUrl !== expectedUrl) {
        throw new Error(`MERGE_MANIFEST_URL_MISMATCH:${prev.file}`);
      }
      seenFiles.add(prev.file);
      if (prev.target) targetsSeen.add(String(prev.target));
      assets.push(prev);
      downloads[prev.key] = prev;
    }
    if (!upstreamCommit && prevManifest.upstreamCommit) upstreamCommit = prevManifest.upstreamCommit;
  }

  for (const reqTarget of requireTargets) {
    if (!targetsSeen.has(reqTarget)) throw new Error(`MISSING_REQUIRED_TARGET:${reqTarget}`);
  }
  if (!assets.length) throw new Error('NO_INSTALLER_ASSETS_ASSEMBLED');

  assets.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

  const checksumLines = assets.map((a) => `${a.sha256}  ${a.file}`).join('\n') + '\n';
  await fs.writeFile(path.join(outputDir, 'SHA256SUMS.txt'), checksumLines, 'utf8');

  const winAsset = downloads['win-x64'];
  const windowsSigned = Boolean(winAsset?.signed);
  const windowsProvider = winAsset?.signingProvider;
  const allSigned = assets.every((a) => a.signed);

  const manifest = {
    schema: 1,
    product: 'GhostMetal Desktop',
    channel,
    tag,
    repository,
    commit: commit || undefined,
    upstreamCommit: upstreamCommit || undefined,
    publishedAt,
    signed: allSigned,
    windowsSigned,
    ...(windowsProvider ? { windowsSigningProvider: windowsProvider } : {}),
    notarized: false,
    checksumsUrl: `https://github.com/${repository}/releases/download/${tag}/SHA256SUMS.txt`,
    downloads,
    assets,
  };
  await fs.writeFile(path.join(outputDir, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  const rows = assets
    .map((a) => {
      const sig = a.signed ? (a.signingProvider || 'Signed') : (a.platform === 'macos' ? 'Ad-hoc' : 'Unsigned');
      return `| ${a.label} | [\`${a.file}\`](${a.downloadUrl}) | ${formatBytes(a.bytes)} | ${sig} | \`${a.sha256.slice(0, 16)}...\` |`;
    })
    .join('\n');

  const topNotice = windowsSigned
    ? `> **Alpha release:** Windows installer is signed (${windowsProvider || 'Authenticode'}). macOS builds are ad-hoc signed (not Apple notarized yet) and Linux packages are unsigned; all installers include \`SHA256SUMS.txt\` and GitHub Build Provenance Attestations.`
    : `> **Unsigned Alpha release:** Native installers are built and gate-checked on GitHub-hosted runners, without Windows Authenticode or Apple Developer ID signing yet. All installers include \`SHA256SUMS.txt\` and GitHub Build Provenance Attestations.`;

  const windowsInstallLine = windowsSigned
    ? `- **Windows (x64):** Run \`GhostMetal-Alpha-win-x64-setup.exe\` (signed via ${windowsProvider || 'Authenticode'}). Installs per-user (no admin prompt); uninstalling preserves chats, attachments, settings, and encrypted credentials.`
    : `- **Windows (x64):** Run \`GhostMetal-Alpha-win-x64-setup.exe\`. If Windows SmartScreen warns about an unrecognized app, click **More info -> Run anyway**. Installs per-user (no admin prompt); uninstalling preserves chats, attachments, settings, and encrypted credentials.`;

  const signPathAttribution = windowsSigned && /signpath/i.test(windowsProvider || '')
    ? `\nFree code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/). See [Code Signing Policy](https://github.com/${repository}/blob/${tag}/docs/code-signing-policy.md).\n`
    : '';

  const linuxInstallLines = [
    '  - Debian/Ubuntu: `sudo apt install ./GhostMetal-Alpha-linux-amd64.deb`',
    ...(downloads['linux-x64-appimage']
      ? ['  - AppImage: `chmod +x GhostMetal-Alpha-linux-x64.AppImage && ./GhostMetal-Alpha-linux-x64.AppImage` (add `--appimage-extract-and-run` if FUSE is unavailable).']
      : []),
  ].join('\n');

  const notes = `# GhostMetal Desktop ${tag} (Alpha)

${topNotice}

## Downloads

| Platform | Installer | Size | Signing | SHA-256 (prefix) |
|---|---|---|---|---|
${rows}

Full checksums: [\`SHA256SUMS.txt\`](https://github.com/${repository}/releases/download/${tag}/SHA256SUMS.txt) · Machine-readable manifest: [\`release-manifest.json\`](https://github.com/${repository}/releases/download/${tag}/release-manifest.json)
${signPathAttribution}
## First-Launch Notes

${windowsInstallLine}
- **macOS (Apple Silicon & Intel):** Open the \`.dmg\` and drag **GhostMetal** to **Applications**. Before first launch, clear the quarantine flag in Terminal:
  \`\`\`bash
  xattr -cr "/Applications/GhostMetal.app"
  \`\`\`
  *(Or right-click -> Open / allow in **System Settings -> Privacy & Security**.)*
- **Linux (x64):**
${linuxInstallLines}

## Sign In

Open GhostMetal and click **Sign in with browser** (or paste a \`gm1_...\` GhostMetal API key). Keys are stored in your OS credential vault (Windows DPAPI, macOS Keychain, or Linux Secret Service). No DeepSeek account is required and upstream telemetry is disabled.

## Verify Integrity

\`\`\`bash
# Verify GitHub Build Provenance Attestation
gh attestation verify GhostMetal-Alpha-win-x64-setup.exe --repo ${repository}

# Verify SHA-256 (macOS / Linux)
sha256sum -c --ignore-missing SHA256SUMS.txt
\`\`\`

\`\`\`powershell
# Verify SHA-256 (Windows PowerShell)
Get-FileHash .\\GhostMetal-Alpha-win-x64-setup.exe -Algorithm SHA256
\`\`\`
`;
  await fs.writeFile(path.join(outputDir, 'RELEASE_NOTES.md'), notes, 'utf8');

  return { status: 'RELEASE_ASSEMBLED', tag, outputDir, assetCount: assets.length, targets: [...targetsSeen].sort(), manifest };
}

function readArg(name) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const reqRaw = readArg('--require-targets') || '';
  const requireTargets = reqRaw ? reqRaw.split(',').map((s) => s.trim()).filter(Boolean) : [];
  assembleRelease({
    inputDir: readArg('--input'),
    outputDir: readArg('--output'),
    tag: readArg('--tag'),
    repository: readArg('--repo') || 'Ghostmetal-AI/ghostmetal-harness',
    commit: readArg('--commit') || '',
    requireTargets,
    mergeManifest: readArg('--merge-manifest') || '',
  })
    .then((res) => { console.log(JSON.stringify(res, null, 2)); })
    .catch((err) => { console.error(err.message); process.exitCode = 1; });
}
