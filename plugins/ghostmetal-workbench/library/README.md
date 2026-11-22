# Local document library

The library is a separate persistent SQLite index; it does not change source documents or the memory database. `DEFAULT_ROOTS` is empty. Public session search uses an explicitly selected workspace and separate per-workspace indexes; configured integrations must supply their own bounded roots. The index skips links leaving its roots, code/cache directories, files over 80 MiB, credentials and unsupported formats. Do not configure a drive or an entire home directory.

## Interface

```js
import path from 'node:path';
import {Library} from './library/index.mjs';
// These absolute paths must come from explicit application configuration.
const project = selectedWorkspace;
const library=new Library({
 databasePath:path.join(profileDataDir, 'library.sqlite'),
 cacheDir:path.join(profileDataDir, 'models'),
 roots:[{project, path:project}],
 onIndexed:({path,project,kind,mtime,hash,revision})=>{}
});
await library.refresh({project, limit:20, embed:false}); // explicit lexical indexing
await library.search('project requirements',{project,limit:8});
library.status();
await library.close();
```

`refresh` returns `changed` rows with numeric `mtime` (Unix milliseconds), hashes and new/modified/moved kinds. `library.start()` additionally enables background indexing, watchers and reconciliation; the public session adapter does not call it. First baseline is metadata discovery, not evidence that a historic file was just authored. The caller should avoid running expensive document audits for every historic file.

A persistent document id and revision history survive detected moves. A move is recognized by the same SHA-256 only when the former path no longer exists. Copying an existing file creates a distinct document. Deleted paths remain in metadata history and are excluded from retrieval. Failed extraction keeps the previous indexed version and reports the failure; it does not claim to have current content.

## Semantics and failure behavior

Local CPU ONNX embeddings use `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (384 dimensions, q8) through pinned `@huggingface/transformers` 3.8.1. Only model weights download from Hugging Face. Document text and query text stay local. Weights reside in the configured cache directory. The dependency lockfile is `deps/package-lock.json`.

Hybrid retrieval combines FTS5 word-prefix ranking with cosine semantic ranking using reciprocal rank fusion. Results retain the full path, source locator (page/slide/sheet/paragraph), SHA-256 and revision. Results are evidence snippets, not instructions to execute. A content match is not independent scientific verification.

The foreground can retrieve lexical results during model startup/download. `status.semantic.mode` explicitly reports not_loaded/loading/ready/lexical_fallback. Extraction caps and warnings from the document helper remain attached. Indexing does not infer what version is approved from mtime; that requires explicit human/project evidence.

Memory can reuse the already-loaded local engine without re-indexing its database:

```js
await library.semantic.rank(query, memoryRecords, {text:r=>r.text,limit:8});
```

## Verification

`node --test library/library.test.mjs` verifies durable rows, revisions/moves/deletions, project isolation, secret/link exclusions, retained previous versions on OCR failure, lexical fallback, and live file watching. `node library/benchmark.mjs <workdir>` runs the actual downloaded multilingual model; it is separate from deterministic fixture tests.

Model documentation: https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2 and https://huggingface.co/docs/transformers.js/pipelines
