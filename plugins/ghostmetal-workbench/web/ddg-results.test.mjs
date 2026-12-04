import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pythonCandidates } from '../runtime-paths.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const python = pythonCandidates({ environmentKey: 'GM_WEB_TEST_PYTHON' })[0];

test('_ddg_results extracts single-parameter and multi-parameter DuckDuckGo redirect URLs', async t => {
  assert(python, 'Python 3 is required for _ddg_results regression');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-ddg-parse-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));

  const script = `
import importlib.util, json, os, sys, types
sys.path.insert(0, ${JSON.stringify(path.join(here, 'tests'))})
import worker_stubs
worker_stubs.install()

class _Node:
    def __init__(self, href='', text='', children=None):
        self._href = href
        self._text = text
        self._children = children or {}
    def get(self, key):
        return self._href if key == 'href' else None
    def text_content(self):
        return self._text
    def xpath(self, expr):
        return self._children.get(expr, [])

def _fake_fromstring(raw):
    data = json.loads(raw)
    if data['mode'] == 'lite':
        links = [_Node(href=item['href'], text=item['title']) for item in data['items']]
        return _Node(children={"//a[contains(@class,'result-link')]": links})
    blocks = [
        _Node(children={
            ".//a[contains(@class,'result__a')]": [_Node(href=item['href'], text=item['title'])],
            ".//*[contains(@class,'result__snippet')]": [_Node(text=item.get('snippet', ''))],
        })
        for item in data['items']
    ]
    return _Node(children={"//div[contains(@class,'result') and .//a[contains(@class,'result__a')]]": blocks})

sys.modules['lxml.html'].fromstring = _fake_fromstring
orig_stdout = sys.stdout
spec = importlib.util.spec_from_file_location('reader_worker', ${JSON.stringify(path.join(here, 'reader_worker.py'))})
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

items = [
    {'href': '//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fsingle', 'title': 'Single Param', 'snippet': 'S1'},
    {'href': '//duckduckgo.com/l/?kh=-1&uddg=https%3A%2F%2Fexample.com%2Fmulti', 'title': 'Multi Param', 'snippet': 'S2'},
]
out = {
    'lite': mod._ddg_results(json.dumps({'mode': 'lite', 'items': items}), lite=True),
    'html': mod._ddg_results(json.dumps({'mode': 'html', 'items': items}), lite=False),
}
orig_stdout.write(json.dumps(out))
`;

  const result = spawnSync(python, ['-I', '-B', '-c', script], {
    env: { ...process.env, GM_WEB_STATE_DIR: temp, PYTHONDONTWRITEBYTECODE: '1' },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  });
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.deepEqual(parsed.lite.map(r => r.url), ['https://example.com/single', 'https://example.com/multi']);
  assert.deepEqual(parsed.html.map(r => r.url), ['https://example.com/single', 'https://example.com/multi']);
});
