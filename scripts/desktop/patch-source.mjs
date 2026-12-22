import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import os from 'node:os';
import {patchMandatoryStatus} from './mandatory-status.mjs';
import {patchLinuxTray} from './linux-tray.mjs';
import {patchAbsentUpdateSource} from './update-source.mjs';
import {patchInstallerPages,patchInstallerTheme} from './installer-pages.mjs';
import {patchInstallerRetention,patchInstallerConfiguration,patchInstallerEntry,patchInstallerLocale} from './installer-retention.mjs';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
export function desktopTempRoot({platform=process.platform,env=process.env,tmpdir=os.tmpdir()}={}){
 // Windows packaged LibreOffice paths under apps/desktop/.desktop-build can
 // cross Windows MAX_PATH (260 chars) when os.tmpdir() has a long username
 // (e.g. C:\Users\synthetic-user\AppData\Local\Temp). Prefer a shorter explicit
 // runner/build temp root when available.
 if(platform==='win32'){
  for(const key of ['GM_DESKTOP_TEMP','RUNNER_TEMP']){
   const candidate=env[key];
   if(candidate&&path.win32.isAbsolute(candidate)&&candidate.length<tmpdir.length)return candidate;
  }
 }
 return tmpdir;
}
const hash=b=>createHash('sha256').update(b).digest('hex');
const BACKGROUND_NOTICE_COPY = Object.freeze({
  en: 'GhostMetal will stay in the system tray so you can reopen it anytime. Use the tray menu to quit.',
  zh: 'GhostMetal 将保留在系统托盘中，可随时重新打开窗口。如需完全退出，请使用托盘菜单。',
  ja: 'GhostMetal はシステムトレイに常駐し、いつでもウィンドウを再度開けます。完全に終了するにはトレイメニューを使用してください。',
  es: 'GhostMetal permanecerá en la bandeja del sistema para que puedas volver a abrirlo cuando quieras. Usa el menú de la bandeja para salir.',
  fr: "GhostMetal restera dans la barre d'état système pour que vous puissiez rouvrir la fenêtre à tout moment. Utilisez le menu de la barre d'état pour quitter.",
  de: 'GhostMetal bleibt in der Taskleiste, sodass Sie das Fenster jederzeit wieder öffnen können. Zum Beenden nutzen Sie das Taskleisten-Menü.',
  ru: 'GhostMetal останется в системном трее — окно можно открыть снова в любой момент. Для полного выхода используйте меню в трее.',
  pt: 'O GhostMetal permanecerá na bandeja do sistema para você reabrir a janela quando quiser. Use o menu da bandeja para sair.',
});
export function patchDesktopLocale(s){
  if([...s.matchAll(/^  welcomeDescription: .+,$/gm)].length!==8)throw Error('GM_NATIVE_LOCALE_COUNT_MISMATCH');
  if([...s.matchAll(/^  backgroundNoticeBody: .+,$/gm)].length!==8)throw Error('GM_NATIVE_BACKGROUND_NOTICE_COUNT_MISMATCH');
  s=s.replaceAll('DeepSeek Harness','GhostMetal').replace(/^  welcomeDescription: .+,$/gm,"  welcomeDescription: 'Private AI. On hardware we own.',");
  let currentLocale=null;
  let replaced=0;
  s=s.replace(/^(export const ([a-z]{2}) = \{|  backgroundNoticeBody: .+,)$/gm,line=>{
    const start=line.match(/^export const ([a-z]{2}) = \{$/);
    if(start){currentLocale=start[1];return line;}
    if(!currentLocale||!Object.hasOwn(BACKGROUND_NOTICE_COPY,currentLocale))throw Error('GM_NATIVE_BACKGROUND_NOTICE_LOCALE_UNKNOWN: '+currentLocale);
    replaced++;
    return `  backgroundNoticeBody: ${JSON.stringify(BACKGROUND_NOTICE_COPY[currentLocale])},`;
  });
  if(replaced!==8)throw Error('GM_NATIVE_BACKGROUND_NOTICE_REPLACE_MISMATCH');
  return s;
}
function once(text,before,after){
  if(text.split(before).length!==2)throw Error('UPSTREAM_PATCH_CONTEXT_MISMATCH: '+before.slice(0,80));
  return text.replace(before,after);
}
const edits={
 'apps/desktop/scripts/desktop-build-paths.mjs':s=>{
   s=s.replaceAll("'mac-arm64' | 'mac-x64' | 'win-x64'","'mac-arm64' | 'mac-x64' | 'win-x64' | 'linux-x64'");
   s=once(s,"new Set(['mac-arm64', 'mac-x64', 'win-x64'])","new Set(['mac-arm64', 'mac-x64', 'win-x64', 'linux-x64'])");
   return once(s,"'win-x64': { platform: 'win32', arch: 'x64' },","'win-x64': { platform: 'win32', arch: 'x64' },\n    'linux-x64': { platform: 'linux', arch: 'x64' },");
 },
 'apps/desktop/scripts/desktop-build-paths.d.mts':s=>{
   s=once(s,"import type { DesktopAutoUpdateTarget } from './desktop-auto-update-environment.mjs'","type DesktopAutoUpdateTarget = import('./desktop-auto-update-environment.mjs').DesktopAutoUpdateTarget | 'linux-x64'");
   s=s.replaceAll("'darwin' | 'win32'","'darwin' | 'win32' | 'linux'");
   return once(s,'export function desktopTargetPlatform(target: DesktopAutoUpdateTarget): {',`export function desktopTargetPlatform(target: import('./desktop-auto-update-environment.mjs').DesktopAutoUpdateTarget): {
  readonly platform: 'darwin' | 'win32'
  readonly arch: 'arm64' | 'x64'
}
export function desktopTargetPlatform(target: DesktopAutoUpdateTarget): {`);
 },
 'apps/desktop/scripts/dev.ts':s=>{
   s=once(s,'  prepareDevelopmentProject({',"  const gmDevTarget = resolveDesktopBuildTarget()\n  if (gmDevTarget === 'linux-x64') throw new Error('Use the GM Desktop build driver for Linux previews')\n  prepareDevelopmentProject({");
   return once(s,'target: resolveDesktopBuildTarget(),','target: gmDevTarget,');
 },
 'apps/desktop/scripts/retain-desktop-ci.ts':s=>{
   const guard="  if (target === 'linux-x64') throw new Error('GM Linux previews use their own private artifact workflow; upstream publication is disabled')";
   s=once(s,'export function resolveDesktopRetentionRunner(env: NodeJS.ProcessEnv): string {\n  const target = resolveDesktopBuildTarget(env)','export function resolveDesktopRetentionRunner(env: NodeJS.ProcessEnv): string {\n  const target = resolveDesktopBuildTarget(env)\n'+guard);
   return once(s,'export async function retainDesktopCi(env: NodeJS.ProcessEnv, appRoot = resolve(import.meta.dirname, \'..\')): Promise<string> {\n  const target = resolveDesktopBuildTarget(env)','export async function retainDesktopCi(env: NodeJS.ProcessEnv, appRoot = resolve(import.meta.dirname, \'..\')): Promise<string> {\n  const target = resolveDesktopBuildTarget(env)\n'+guard);
 },
 'apps/desktop/scripts/prepare-cli.ts':s=>s.replaceAll("'darwin' | 'win32'","'darwin' | 'win32' | 'linux'").replace("if (platform === 'darwin') chmodSync","if (platform !== 'win32') chmodSync"),
 'apps/desktop/cli/dsh.cmd':s=>once(s,'DeepSeek Harness.exe','GhostMetal.exe'),
 'apps/desktop/cli/dsh':s=>once(s,'ELECTRON_RUN_AS_NODE=1 exec "$resources/../MacOS/DeepSeek Harness"',`case "$(uname -s)" in
  Darwin) executable="$resources/../MacOS/GhostMetal" ;;
  Linux) executable="$resources/../ghostmetal" ;;
  *) echo 'Unsupported GhostMetal platform' >&2; exit 1 ;;
esac
ELECTRON_RUN_AS_NODE=1 exec "$executable"`),
 'apps/desktop/scripts/prepare-runtime.ts':s=>once(s,"platform === 'win32' ? 'electron.exe' : 'Electron.app/Contents/MacOS/Electron'","platform === 'win32' ? 'electron.exe' : platform === 'linux' ? 'electron' : 'Electron.app/Contents/MacOS/Electron'"),
 'apps/desktop/scripts/prepare-dsh.ts':s=>once(s,"process.platform === 'win32' ? 'electron.exe' : 'Electron.app/Contents/MacOS/Electron'","process.platform === 'win32' ? 'electron.exe' : process.platform === 'linux' ? 'electron' : 'Electron.app/Contents/MacOS/Electron'"),
 'apps/desktop/scripts/smoke-runtime.ts':s=>{
   // GitHub-hosted Intel macOS runners can deadlock a headless LibreOffice `soffice`
   // conversion until office-kit kills it on timeout. Bound per-conversion timeout
   // to 90s, avoid Node undici's 300s headersTimeout, and retry transient timeouts.
   s=once(s,"import { fileURLToPath } from 'node:url'",`import { fileURLToPath } from 'node:url'
import { request as httpRequest } from 'node:http'

type GmLocalResponse = { ok: boolean; text: () => Promise<string>; json: () => Promise<unknown>; arrayBuffer: () => Promise<ArrayBuffer> }

function gmLocalGet(url: URL, cookie: string, timeoutMs: number): Promise<GmLocalResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: 'GET', headers: { cookie }, timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => { chunks.push(chunk) })
      res.on('end', () => {
        const body = Buffer.concat(chunks)
        const ok = (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300
        resolve({
          ok,
          text: async () => body.toString('utf8'),
          json: async () => JSON.parse(body.toString('utf8')) as unknown,
          arrayBuffer: async () => new Uint8Array(body).buffer,
        })
      })
      res.on('error', reject)
    })
    req.setTimeout(timeoutMs, () => { req.destroy(new Error(\`desktop runtime: HTTP GET timed out after \${timeoutMs}ms: \${url.pathname}\`)) })
    req.on('error', reject)
    req.end()
  })
}

async function gmLocalGetRetry(url: URL, cookie: string, timeoutMs: number, maxAttempts = 4): Promise<GmLocalResponse> {
  let last: GmLocalResponse | undefined
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await gmLocalGet(url, cookie, timeoutMs)
    if (res.ok) return res
    last = res
    const body = await res.text()
    if (attempt < maxAttempts && /timed out|code:\s*'timeout'/i.test(body)) {
      console.log(\`desktop runtime: retrying \${url.pathname} after transient LibreOffice timeout (attempt \${attempt}/\${maxAttempts})\`)
      await new Promise(resolve => setTimeout(resolve, 2000))
      continue
    }
    return res
  }
  return last!
}`);
   s=once(s,"writeFileSync(join(profile, 'cordis.patch.yml'), '- id: webserver\\n  config:\\n    host: 127.0.0.1\\n    port: 0\\n')",
     "writeFileSync(join(profile, 'cordis.patch.yml'), '- id: webserver\\n  config:\\n    host: 127.0.0.1\\n    port: 0\\n- id: office-kit\\n  config:\\n    timeoutMs: 90000\\n')");
   s=once(s,"const converted = await fetch(new URL(`/desktop-smoke-office/${extension}`, ready.url), {\n        headers: { cookie }, signal: AbortSignal.timeout(120_000),\n      })",
     "const converted = await gmLocalGetRetry(new URL(`/desktop-smoke-office/${extension}`, ready.url), cookie, 150_000)");
   return once(s,"const operations = await fetch(new URL(`/desktop-smoke-office-operations/${extension}`, ready.url), {\n        headers: { cookie }, signal: AbortSignal.timeout(240_000),\n      })",
     "const operations = await gmLocalGetRetry(new URL(`/desktop-smoke-office-operations/${extension}`, ready.url), cookie, 360_000)");
 },
 'apps/desktop/scripts/electron-builder-config.mjs':s=>{
   s=patchInstallerConfiguration(s);
   s=once(s,"      if (resolvedPlatform !== 'win32') return true","      // Directory previews do not contain or execute the NSIS installer helper.\n      if (resolvedPlatform !== 'win32' || env.GM_DESKTOP_PACKAGE_MODE === 'directory') return true");
   s=once(s,"const policy = packagesMacOS && unsigned ? undefined : resolveDesktopPolicyEnvironment(env)","const policy = unsigned ? undefined : resolveDesktopPolicyEnvironment(env)");
   s=once(s,"protocols: [{ name: 'DeepSeek Harness', schemes: ['dsh'] }],","protocols: [{ name: 'GhostMetal', schemes: ['ghostmetal'] }],");
   s=once(s,"productName: 'DeepSeek Harness',","productName: 'GhostMetal',");
   s=once(s,"NSMicrophoneUsageDescription: 'DeepSeek Harness uses your microphone to transcribe speech into message drafts.',","NSMicrophoneUsageDescription: 'GhostMetal uses your microphone to transcribe speech into message drafts.',");
   s=once(s,'      dshDesktopAppId: appId,',"      dshDesktopAppId: appId,\n      name: 'ghostmetal',\n      author: { name: 'GhostMetal' },\n      homepage: 'https://ghostmetal.io',\n      description: 'GhostMetal Desktop — Private AI. On hardware we own.',");
   s=once(s,'    asarUnpack: unpack,',"    // External Python processes cannot read ASAR; keep public plugin workers/assets physical.\n    asarUnpack: [...unpack, '**/dsh/plugins/**/*'],");
   // Keep the hash-verified GM Python worker layer untouched by @electron/osx-sign
   // (ad-hoc signing mutates .so/.dylib bytes and invalidates manifest.json hashes).
   s=once(s,"'/Contents/Resources/runtime/primary-runtime(?:/|$)'","'/Contents/Resources/runtime/primary-runtime(?:/|$)', '/Contents/Resources/runtime/gm-python-workers(?:/|$)'");
   s=once(s,"artifactName: `deepseek-harness-","artifactName: `ghostmetal-");
   s=once(s,"linux: {\n      category: 'Development',\n      target: ['AppImage'],","deb: { packageName: 'ghostmetal' },\n    linux: {\n      executableName: 'ghostmetal',\n      maintainer: 'GhostMetal',\n      icon: fileURLToPath(new URL('../resources/icon-windows.png', import.meta.url)),\n      category: 'Development',\n      target: ['AppImage', 'deb'],");
   return s;
 },
 'apps/desktop/src/main.ts':s=>{
   s=patchMandatoryStatus(s);
   s=patchAbsentUpdateSource(s);
   s=patchLinuxTray(s);
   s=once(s,"applicationName: 'DeepSeek Harness',","applicationName: 'GhostMetal',");
   s=once(s,"import { WELCOME_IPC, needsWelcome, type WelcomeNotice } from './welcome-api.ts'","import type { WelcomeNotice } from './welcome-api.ts'");
   for(const line of ['  let openedAttempt: string | undefined\n','  let returnedAttempt: string | undefined\n','  let previousAccountStatus: string | undefined\n','  let stopAccount: (() => void) | undefined\n'])s=once(s,line,'');
   const accountStart=s.indexOf('        stopAccount?.()\n        const accountBackend = welcomeBackend.account');
   const accountEnd=s.indexOf('        }, (enabled) => { analyticsEnabled = enabled })',accountStart);
   if(accountStart<0||accountEnd<0)throw Error('GM_NATIVE_ACCOUNT_PATCH_CONTEXT_MISMATCH');
   s=s.slice(0,accountStart)+'        // GM authentication is owned by the workspace GM account service.\n'+s.slice(accountEnd+'        }, (enabled) => { analyticsEnabled = enabled })\n'.length);
   s=s.replaceAll('        stopAccount?.()\n','').replaceAll('    stopAccount?.()\n','');
   s=once(s,`    if (!enteredWorkspace && needsWelcome({ loggedIn: state.loggedIn, hasApiKey: state.hasApiKey })) {
      // A later login must retain its own activation policy instead of replaying startup focus.
      raiseAfterUpdate = false
      await showWelcome()
    } else {
      await enterWorkspace()
    }`,`    // The native shell opens the full workspace even before a GM key is saved.
    // Existing GM account UI owns onboarding; a DeepSeek account is never required.
    await enterWorkspace()`);
   s=once(s,"let focusPrimaryWindow = (): void => {}",`// Keep GhostMetal's profile isolated from upstream DSH installations.
app.setName('GhostMetal')
process.env.DSH_HOME = process.env.GM_HOME || process.env.GM_PREVIEW_HOME || join(app.getPath('userData'), 'harness')
process.env.DSH_TELEMETRY_DISABLED = '1'
let focusPrimaryWindow = (): void => {}`);
   s=once(s,"    if (process.platform === 'win32') window.setBackgroundColor(chromeFallbackFill())",`    if (process.platform === 'win32') {
      window.setBackgroundColor(chromeFallbackFill())
      window.setTitleBarOverlay({ color: chromeFallbackFill(), symbolColor: nativeTheme.shouldUseDarkColors ? '#f9fafb' : '#0f1115' })
    }`);
   s=once(s,"  mainWindow = createMainWindow()","  nativeTheme.themeSource = 'dark'\n  mainWindow = createMainWindow()");
   s=once(s,"app.setAsDefaultProtocolClient('dsh')","app.setAsDefaultProtocolClient('ghostmetal')");
   return once(s,"url === 'dsh://open' || url === 'dsh://open/'","url === 'ghostmetal://open' || url === 'ghostmetal://open/'");
 },
 'apps/desktop/src/welcome-backend.ts':s=>{
   s=once(s,"loggedIn: (await account.state()).status === 'credential-stored',","loggedIn: false, // GhostMetal does not authenticate through DeepSeek accounts.");
   return once(s,`      const enabled = await invoke({ namespace: 'productAnalytics', method: 'enabled', args: {} }, AbortSignal.timeout(1000))
      if (typeof enabled !== 'boolean') throw new Error('desktop analytics: invalid collection policy')
      return enabled`,`      return false // Public GhostMetal builds do not enable upstream telemetry.`);
 },
 'apps/desktop/src/locale.ts':s=>patchDesktopLocale(s),
 'apps/desktop/installer/extract-report.h':s=>once(s,'DeepSeek Harness installer: extraction failed','GhostMetal installer: extraction failed'),
 'apps/desktop/installer/pages.nsh':s=>patchInstallerPages(s),
 'apps/desktop/installer/uninstall.nsh':patchInstallerRetention,
 'apps/desktop/scripts/installer.nsh':s=>patchInstallerTheme(patchInstallerEntry(s)),
 'apps/desktop/src/project-manager.ts':s=>{
   s=once(s,"import { join } from 'node:path'","import { join, dirname } from 'node:path'\nimport { pathToFileURL } from 'node:url'");
   s=once(s,"async applyRelease(): Promise<void> {\n    await this.withLock(() => {","async applyRelease(): Promise<void> {\n    await this.withLock(async () => {");
   return once(s,"createPluginProfile(this.paths.profile)\n      removeLinkProjections",`createPluginProfile(this.paths.profile)
      const gmBootstrap = pathToFileURL(join(this.runtime.dsh, 'gm', 'distribution.mjs')).href
      const { prepareDesktopProfile } = await import(gmBootstrap)
      await prepareDesktopProfile({ runtimeRoot: this.runtime.dsh, home: dirname(dirname(this.paths.profile)), profileDir: this.paths.profile })
      removeLinkProjections`);
 },
};
for(const locale of ['de_DE','en_US','es_ES','fr_FR','ja_JP','pt_BR','ru_RU','zh_CN']){
 edits['apps/desktop/installer/locales/'+locale+'.json']=s=>patchInstallerLocale(s,locale);
}
export async function patchSource(source){
 const base=await fs.realpath(path.join(ROOT,'.build/upstream'));
 source=await fs.realpath(path.resolve(source));
 const temporary=path.dirname(source),tempBase=path.basename(temporary),tempParent=path.dirname(temporary);
 const allowedTempRoots=new Set([await fs.realpath(os.tmpdir()),await fs.realpath(desktopTempRoot())]);
 const temporaryBuild=path.basename(source)==='source'&&(tempBase.startsWith('gm-')||tempBase.startsWith('gm-desktop-'))&&allowedTempRoots.has(tempParent);
 if(!source.startsWith(base+path.sep)&&!temporaryBuild)throw Error('DESKTOP_SOURCE_OUTSIDE_BUILD');
 const lock=JSON.parse(await fs.readFile(path.join(ROOT,'upstream.lock.json'),'utf8'));
 const extraction=JSON.parse(await fs.readFile(path.join(source,'gm-source-extraction.json'),'utf8'));
 if(extraction.upstreamCommit!==lock.commit||extraction.archiveSha256!==lock.archive.sha256)throw Error('DESKTOP_SOURCE_PROVENANCE_MISMATCH');
 const expected=JSON.parse(await fs.readFile(path.join(ROOT,'packaging/upstream-source-files.json'),'utf8'));
 const changes=[];
 for(const [name,edit] of Object.entries(edits)){
   const before=await fs.readFile(path.join(source,name));
   if(hash(before)!==expected.files[name])throw Error('DESKTOP_SOURCE_PREIMAGE_MISMATCH: '+name);
   const after=Buffer.from(edit(before.toString('utf8').replaceAll('\r\n','\n')));
   changes.push({name,beforeSha256:hash(before),afterSha256:hash(after),after});
 }
 const security=JSON.parse(await fs.readFile(path.join(ROOT,'packaging/source-security/manifest.json'),'utf8'));
 if(security.upstreamCommit!==lock.commit)throw Error('DESKTOP_SECURITY_SOURCE_MISMATCH');
 for(const row of security.files){
   if(!['pnpm-workspace.yaml','pnpm-lock.yaml'].includes(row.file))throw Error('DESKTOP_SECURITY_FILE_NOT_ALLOWED');
   const before=await fs.readFile(path.join(source,row.file)),after=await fs.readFile(path.join(ROOT,'packaging/source-security',row.file));
   if(hash(before)!==row.beforeSha256||hash(after)!==row.afterSha256)throw Error('DESKTOP_SECURITY_LOCK_MISMATCH: '+row.file);
   changes.push({name:row.file,beforeSha256:row.beforeSha256,afterSha256:row.afterSha256,after});
 }
 for(const change of changes)await fs.writeFile(path.join(source,change.name),change.after);
 const receipt={schema:1,upstreamCommit:lock.commit,changes:changes.map(({after,...row})=>row),status:'GM_DESKTOP_SOURCE_PATCHED',releaseQualified:false};
 await fs.writeFile(path.join(source,'gm-source-patches.json'),JSON.stringify(receipt,null,2)+'\n');
 return receipt;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{console.log(JSON.stringify(await patchSource(process.argv[2]),null,2));}catch(error){console.error(error.message);process.exitCode=1;}
}
