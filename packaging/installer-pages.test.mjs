import test from 'node:test';
import assert from 'node:assert/strict';
import {patchInstallerPages, patchInstallerTheme} from '../scripts/desktop/installer-pages.mjs';

const VARS = 'Var InstallerButton\nVar InstallerStatus\n';
const PLACE = [
  '!macro InstallerPlace HWND X Y W H',
  "    System::Call 'kernel32::MulDiv(i ${X}, i $InstallerDpi, i 96) i.r0'",
  "    System::Call 'kernel32::MulDiv(i ${Y}, i $InstallerDpi, i 96) i.r1'",
  "    System::Call 'kernel32::MulDiv(i ${W}, i $InstallerDpi, i 96) i.r2'",
  "    System::Call 'kernel32::MulDiv(i ${H}, i $InstallerDpi, i 96) i.r3'",
  "    System::Call 'user32::MoveWindow(p ${HWND}, i r0, i r1, i r2, i r3, i 1)'",
  '!macroend\n',
].join('\n');
const BRAND = [
  '    ${If} $InstallerDpi <= 96',
  '        ${NSD_SetStretchedImage} $4 "$PLUGINSDIR\\$5.bmp" $InstallerImage',
  '    ${Else}',
  '        ${NSD_SetStretchedImage} $4 "$PLUGINSDIR\\$5-2x.bmp" $InstallerImage',
  '    ${EndIf}\n',
].join('\n');
const CHOOSE = [
  '    ${NSD_CreateButton} 0 0 0 0 "$(INSTALLER_CHOOSE_PATH)"',
  '    Pop $InstallerChoose',
  '    !insertmacro InstallerPlace $InstallerChoose 232 438 136 28',
  '    ${NSD_OnClick} $InstallerChoose InstallerExpandPath\n',
].join('\n');
const BUTTON = [
  '    ${NSD_CreateButton} 0 0 0 0 "$(INSTALLER_INSTALL)"',
  '    Pop $InstallerButton',
  '    !insertmacro InstallerPlace $InstallerButton ${INSTALLER_BUTTON_X} ${INSTALLER_BUTTON_Y} ${INSTALLER_BUTTON_WIDTH} ${INSTALLER_BUTTON_HEIGHT}',
  '    SendMessage $InstallerButton ${WM_SETFONT} $InstallerFont 1\n',
].join('\n');
const SOURCE = `${VARS}\n${PLACE}\n${BRAND}\n${CHOOSE}\n${BUTTON}\nFunction InstallerRender\n  ShowWindow $InstallerChoose 0\nFunctionEnd\n`;

test('measured, centered geometry places physical X/W without double DPI scaling and renders brand via GDI+ bicubic', () => {
  const out = patchInstallerPages(SOURCE);
  assert.match(out, /!macro InstallerPlacePhysicalXW HWND X Y W H/);
  assert.match(out, /Call InstallerDrawBrand/);
  assert.match(out, /GdipLoadImageFromFile\(w R0, \*p \.R1\) i\.R2/);
  assert.match(out, /GdipSetInterpolationMode\(p R4, i 7\)/);
  assert.match(out, /GdipSetPixelOffsetMode\(p R4, i 4\)/);
  assert.match(out, /GdipDrawImageRectI\(p R4, p R1, i 0, i 0, i R7, i R8\)/);
  assert.match(out, /Call InstallerMeasureButtonWidth/);
  assert.match(out, /Call InstallerMeasureChooseWidth/);
  assert.match(out, /InstallerPlacePhysicalXW \$InstallerButton \$InstallerButtonX \$\{INSTALLER_BUTTON_Y\} \$InstallerButtonWidth/);
  assert.match(out, /InstallerPlacePhysicalXW \$InstallerChoose \$InstallerChooseX 438 \$InstallerChooseWidth 28/);
  assert.doesNotMatch(out, /InstallerPlace \$InstallerButton \$InstallerButtonX/);
  assert.doesNotMatch(out, /InstallerPlace \$InstallerChoose \$InstallerChooseX/);
  assert.match(out, /IntOp \$InstallerButtonX \$InstallerSize - \$7/);
  assert.match(out, /IntOp \$InstallerChooseX \$InstallerSize - \$7/);
  assert.match(out, /GetTextExtentPoint32W\(p r4, w r0, i r2, p r6\)/);
  assert.match(out, /"\$\(INSTALLER_FINISH\)"/);
  assert.doesNotMatch(out, /InstallerPlace \$InstallerChoose 232 438 136 28/);
  assert.doesNotMatch(out, /InstallerPlace \$InstallerButton \$\{INSTALLER_BUTTON_X\}/);
  // Both texts of the primary button are measured; the longer one wins.
  assert.equal((out.match(/Call InstallerMeasureWidth/g) ?? []).length, 3);
  // Patch is idempotent-hostile: the same tree must not patch twice.
  assert.throws(() => patchInstallerPages(out), /CONTEXT_MISMATCH/);
});

test('installer defaults to dark theme while preserving explicit /THEME overrides', () => {
  const entry = '  StrCpy $InstallerPath $INSTDIR\n  StrCpy $InstallerTheme "auto"\n  ${GetOptions} $0 "/THEME=" $1\n';
  const out = patchInstallerTheme(entry);
  assert.match(out, /^  StrCpy \$InstallerTheme "dark"$/m);
  assert.doesNotMatch(out, /StrCpy \$InstallerTheme "auto"/);
  assert.match(out, /\$\{GetOptions\} \$0 "\/THEME=" \$1/);
  assert.throws(() => patchInstallerTheme(out), /CONTEXT_MISMATCH/);
});

test('tampered upstream context is rejected', () => {
  assert.throws(() => patchInstallerPages(SOURCE.replace('232 438 136 28', '232 438 137 28')), /CONTEXT_MISMATCH/);
  assert.throws(() => patchInstallerPages(SOURCE.replace('$5-2x.bmp', '$5-3x.bmp')), /CONTEXT_MISMATCH/);
  // Removing a tracked variable breaks the variable-header context itself.
  const withoutVars = SOURCE.replace('Var InstallerButton\nVar InstallerStatus\n', 'Var InstallerStatus\n');
  assert.throws(() => patchInstallerPages(withoutVars), /CONTEXT_MISMATCH/);
  assert.throws(() => patchInstallerPages(SOURCE + SOURCE), /CONTEXT_MISMATCH/);
});
