# Optional portable Windows installer compiler

The ordinary Desktop build still uses the upstream MSVC path. The optional LLVM-MinGW path compiles the same pinned native C++ helper without installing Visual Studio, changing the system PATH, or requesting elevation. It does not substitute a placeholder helper or qualify a complete product installer.

`windows-installer-toolchain.json` pins the official [LLVM-MinGW 20261104 archive](https://github.com/mstorsjo/llvm-mingw/releases/tag/20261104), its source commit, the complete extracted compiler inventory, every native source/test input and the NSIS compiler inventory. An archive or tree mismatch is an error, including changes to headers, libraries or compiler configuration files. NSIS is the same pinned distribution used by the upstream electron-builder dependency.

Download the exact archive URL in the lock file into a build cache. Extract into a **new** directory with:

```
python -B scripts/desktop/extract-windows-toolchain.py --archive <absolute-zip> --output <new-absolute-directory> --lock packaging/windows-installer-toolchain.json
```

Use an independently acquired, hash-verified NSIS directory matching the lock. Run from a Windows x64 build host with absolute input paths:

```
node scripts/desktop/windows-installer-toolchain.mjs --source <verified-upstream-source> --toolchain <extracted-compiler-root> --nsis <verified-nsis-root> --output <new-build-directory>
```

The output directory must not already exist. A failed attempt retains its receipt and logs. The helper compiles a 32-bit DLL with static compiler runtime linkage, then verifies all ten undecorated exports and system-only DLL imports. Five upstream test programs execute in a fresh directory with no compiler on PATH; light and dark raster checks run separately. A real per-user NSIS fixture executes repeated `cdecl` calls and verifies that the native protected-data guard preserves a synthetic file. No product installation, registry write or user-profile access is part of this fixture.

`portable-installer.json` binds the compiler tree, source inputs, executed fixtures, DLL, bitmaps, notices and build scripts. `PORTABLE_NATIVE_INSTALLER_HELPER_PASSED` proves only that helper scope. Before using its outputs in a product installer, verify the receipt and every output hash, generate the localized strings from the same retained-data source configuration, package the already qualified application, and separately execute installation, launch, update/rollback and uninstall-preservation checks. Existing NARB qualification requirements remain unchanged. Signing and distribution qualification are separate.

Ship the `notices` files with any distribution containing the statically linked helper; do not include the compiler itself in the application. Compilation maps private source directories to stable `/usr/src` paths and rejects their presence in the helper binary.
