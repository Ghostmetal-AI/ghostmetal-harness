# Optional Laya runtime notices

The GhostMetal adapter is independently written. The optional installer downloads
the pinned upstream Laya package and model; neither model weights nor a personal
model cache are included in the application source.

- Laya 0.4.30, Convai Innovations: Apache-2.0. A copy is retained in
  `LICENSE.laya`, downloaded unchanged from the
  [tagged source](https://raw.githubusercontent.com/NandhaKishorM/laya/v0.4.30/LICENSE).
  Package files are installed unchanged from the verified wheel.
- `convaiinnovations/laya-multilingual` at
  `e4e9ddf21a7b1903b7acffd8814ad4307bf63a67`: its
  [pinned model card](https://huggingface.co/convaiinnovations/laya-multilingual/blob/e4e9ddf21a7b1903b7acffd8814ad4307bf63a67/README.md)
  declares Apache-2.0. Downloaded originals are not modified; the local loader's
  tokenizer normalization is isolated in a separate loader directory.
- The Python runtime wheels retain their original `.dist-info` license and
  metadata files inside the private virtual environment. Their names, versions,
  download URLs and full SHA256 digests are recorded in `pins.json`.

These notices identify upstream artifacts and their declared licenses. They do
not assert that a successful download constitutes native platform qualification.
