// Exact harmless sentinels used in tests. Test directories are not exempt from scanning.
const SYNTHETIC = new Set([
  'gm1_synthetic_AAAAAAAAAAA','gm1_synthetic_BBBBBBBBBBB','gm1_SYNTHETIC_NOT_A_REAL_KEY',
  'gm1_test_key_AAAAAAAAAAA','gm1_test_key_BBBBBBBBBBB',
]);
const SYNTHETIC_USER_DIRS = /^(?:synthetic-user|example|user|runner|builder|public|default|shared|app|root|nobody|test|tester|alice|bob)$/i;
export function inspectSource(relative,text){
  const findings=[];
  const userPaths=text.match(/(?:[A-Za-z]:[/\\]+Users[/\\]+|\/Users\/|\/home\/)([A-Za-z0-9._-]+)/gi)??[];
  if(userPaths.some(match=>!SYNTHETIC_USER_DIRS.test(match.replace(/^(?:[A-Za-z]:[/\\]+Users[/\\]+|\/Users\/|\/home\/)/i,''))))findings.push('machine-specific-user-path');
  const isTest=relative.includes('/tests/')||relative.startsWith('tests/')||/\.test\.[mc]?js$/.test(relative);
  const tokens=text.match(/\b(?:gm1_[A-Za-z0-9_-]{10,}|(?:sk[-_]|gh[pousr]_|github_pat_|hf_|xox[baprs]-)[A-Za-z0-9_-]{20,})\b/g)??[];
  if(tokens.some(value=>!((isTest||relative==='scripts/source-policy.mjs')&&SYNTHETIC.has(value))))findings.push('credential-shaped-literal');
  if(/-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/.test(text))findings.push('private-key');
  return findings;
}
