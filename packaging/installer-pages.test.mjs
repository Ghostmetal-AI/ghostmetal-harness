import test from 'node:test';
import assert from 'node:assert/strict';
import {patchInstallerPages} from '../scripts/desktop/installer-pages.mjs';

const VARS = 'Var InstallerButton\nVar InstallerStatus\n';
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
const SOURCE = `${VARS}\n${CHOOSE}\n${BUTTON}\nFunction InstallerRender\n  ShowWindow $InstallerChoose 0\nFunctionEnd\n`;

test('measured, centered geometry replaces fixed button placement', () => {
  const out = patchInstallerPages(SOURCE);
  assert.match(out, /Call InstallerMeasureButtonWidth/);
  assert.match(out, /Call InstallerMeasureChooseWidth/);
  assert.match(out, /InstallerPlace \$InstallerButton \$InstallerButtonX \$\{INSTALLER_BUTTON_Y\} \$InstallerButtonWidth/);
  assert.match(out, /InstallerPlace \$InstallerChoose \$InstallerChooseX 438 \$InstallerChooseWidth 28/);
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

test('tampered upstream context is rejected', () => {
  assert.throws(() => patchInstallerPages(SOURCE.replace('232 438 136 28', '232 438 137 28')), /CONTEXT_MISMATCH/);
  // Removing a tracked variable breaks the variable-header context itself.
  const withoutVars = SOURCE.replace('Var InstallerButton\nVar InstallerStatus\n', 'Var InstallerStatus\n');
  assert.throws(() => patchInstallerPages(withoutVars), /CONTEXT_MISMATCH/);
  assert.throws(() => patchInstallerPages(SOURCE + SOURCE), /CONTEXT_MISMATCH/);
});
