import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {JSDOM} from 'jsdom';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const base=new URL('../../patches/',import.meta.url);
const manifest=JSON.parse(await fs.readFile(new URL('runtime-overlay.json',base),'utf8'));
const pkg=manifest.packages.find(p=>p.name==='@deepseek-ai/dsh-client-ui-sidebar-documentpreview');
const entry=pkg.files.find(f=>f.path==='lib/client.js');
const encoded=await fs.readFile(new URL(entry.patch,base));
const patch=JSON.parse(encoded),edit=patch.edits[0];
function sanitizer(t,source){
  const dom=new JSDOM('<!doctype html><html><body></body></html>',{runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const purify=vm.runInContext(source+'\npurify_default;',dom.getInternalVMContext());
  assert.equal(purify.isSupported,true);
  return{window:dom.window,purify};
}

test('embedded security patch replaces only the pinned sanitizer region and retains its license',async()=>{
  assert.equal(hash(encoded),entry.patchSha256);
  assert.equal(patch.edits.length,1);
  assert(edit.remove.startsWith('/*! @license DOMPurify 3.4.16'));
  assert(edit.remove.endsWith('var purify_default=createDOMPurify();'));
  assert(edit.insert.startsWith('//#region GhostMetal pinned DOMPurify 3.4.17 security update'));
  assert.equal(patch.beforeSha256,entry.beforeSha256);assert.equal(patch.afterSha256,entry.afterSha256);
  const prefix='//#region GhostMetal pinned DOMPurify 3.4.17 security update\nvar purify_default = (() => {\n';
  const suffix='\n})();\n//#endregion\n';
  const body=edit.insert.slice(prefix.length,-suffix.length);
  const official=body.replace('return purify_default;','export { purify_default as default };')+'//# sourceMappingURL=purify.es.mjs.map';
  assert.equal(hash(official),pkg.embeddedDependencies[0].sourceSha256,'all sanitizer code must match the complete official distribution');
  for(const license of pkg.licenses)assert.equal(hash(await fs.readFile(new URL(license.path,base))),license.sha256);
});

test('patched embedded sanitizer preserves ordinary preview content and removes active attributes',t=>{
  const {purify}=sanitizer(t,edit.insert);assert.equal(purify.version,'3.4.17');
  const clean=purify.sanitize('<h1>Example</h1><p>Text</p><script>void 0</script><img src="image.png" onerror="void 0">');
  assert(clean.includes('<h1>Example</h1>'));assert(clean.includes('<p>Text</p>'));
  assert(!clean.includes('<script'));assert(!clean.includes('onerror'));
});

// Regression shapes from the upstream advisories; payloads remain inert in jsdom.
// https://github.com/cure53/DOMPurify/security/advisories/GHSA-cg2g-xh64-v4q7
test('split template expressions in attached shadow roots fail on the old embedded code and are removed by the patch',t=>{
  for(const source of [edit.remove,edit.insert]){
    const {window,purify}=sanitizer(t,source),host=window.document.createElement('div');
    const shadow=host.attachShadow({mode:'open'});
    shadow.append(window.document.createTextNode('$'),window.document.createElement('object'),window.document.createTextNode('{1+1}'));
    purify.sanitize(host,{IN_PLACE:true,SAFE_FOR_TEMPLATES:true});
    shadow.normalize();
    if(source===edit.remove)assert.equal(shadow.textContent,'${1+1}');
    else assert(!shadow.textContent.includes('${1+1}'));
  }
});

// https://github.com/cure53/DOMPurify/security/advisories/GHSA-mrv2-3pqr-j5jr
test('detached parent and sibling subtrees have event handlers neutralized',t=>{
  for(const source of [edit.remove,edit.insert])for(const mode of ['parent','sibling']){
    const {window,purify}=sanitizer(t,source);
    window.document.body.innerHTML='<div id="root"><figure><img class="drop"><img id="child" onerror="void 0"></figure><p>Text</p></div>';
    const root=window.document.getElementById('root'),child=window.document.getElementById('child');
    purify.addHook('afterSanitizeAttributes',node=>{if(node.getAttribute?.('class')==='drop'){
      if(mode==='parent')node.parentNode.remove();else node.nextElementSibling.remove();
    }});
    purify.sanitize(root,{IN_PLACE:true});
    assert.equal(child.getAttribute('onerror'),source===edit.remove?'void 0':null);
  }
});

// https://github.com/cure53/DOMPurify/security/advisories/GHSA-c6gr-qvv4-5v3f
test('XHTML SMIL href rewriting is removed by the patched embedded sanitizer',t=>{
  const input='<svg xmlns="http://www.w3.org/2000/svg"><a><animate attributeName="href" values="x;javascript:void(0)" /></a></svg>';
  for(const source of [edit.remove,edit.insert]){
    const {purify}=sanitizer(t,source);
    const clean=purify.sanitize(input,{PARSER_MEDIA_TYPE:'application/xhtml+xml',ALLOWED_TAGS:['svg','a','animate'],ALLOWED_ATTR:['attributeName','values']});
    assert.equal(clean.includes('attributeName="href"'),source===edit.remove);
  }
});
