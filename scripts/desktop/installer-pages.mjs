import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const hash=b=>createHash('sha256').update(b).digest('hex');
function once(text,before,after){
  if(text.split(before).length!==2)throw Error('INSTALLER_PATCH_CONTEXT_MISMATCH: '+before.slice(0,80));
  return text.replace(before,after);
}
const helperFunctions='; Localized labels can exceed the Figma width; measure the actual text and\n'
 +'; center the rounded shape so every language stays on a single line.\n'
 +'Function InstallerMeasureWidth\n'
 +'    Push $2\n'
 +'    Push $3\n'
 +'    Push $4\n'
 +'    Push $5\n'
 +'    Push $6\n'
 +"    System::Call 'user32::GetDC(p $HWNDPARENT) p.r4'\n"
 +"    System::Call 'gdi32::SelectObject(p r4, p r1) p.r5'\n"
 +'    StrLen $2 $0\n'
 +'    System::Alloc 8\n'
 +'    Pop $6\n'
 +"    System::Call 'gdi32::GetTextExtentPoint32W(p r4, w r0, i r2, p r6)'\n"
 +'    System::Call \'*$6(i .r3)\'\n'
 +'    System::Free $6\n'
 +"    System::Call 'gdi32::SelectObject(p r4, p r5)'\n"
 +"    System::Call 'user32::ReleaseDC(p $HWNDPARENT, p r4)'\n"
 +'    StrCpy $InstallerMeasuredWidth $3\n'
 +'    Pop $6\n'
 +'    Pop $5\n'
 +'    Pop $4\n'
 +'    Pop $3\n'
 +'    Pop $2\n'
 +'FunctionEnd\n'
 +'\n'
 +'Function InstallerMeasureButtonWidth\n'
 +'    StrCpy $0 "$(INSTALLER_INSTALL)"\n'
 +'    StrCpy $1 $InstallerFont\n'
 +'    Call InstallerMeasureWidth\n'
 +'    StrCpy $7 $InstallerMeasuredWidth\n'
 +'    StrCpy $0 "$(INSTALLER_FINISH)"\n'
 +'    StrCpy $1 $InstallerFont\n'
 +'    Call InstallerMeasureWidth\n'
 +'    ${If} $InstallerMeasuredWidth > $7\n'
 +'        StrCpy $7 $InstallerMeasuredWidth\n'
 +'    ${EndIf}\n'
 +"    System::Call 'kernel32::MulDiv(i 44, i $InstallerDpi, i 96) i.r8'\n"
 +'    IntOp $7 $7 + $8\n'
 +"    System::Call 'kernel32::MulDiv(i ${INSTALLER_BUTTON_WIDTH}, i $InstallerDpi, i 96) i.r8'\n"
 +'    ${If} $7 < $8\n'
 +'        StrCpy $7 $8\n'
 +'    ${EndIf}\n'
 +"    System::Call 'kernel32::MulDiv(i 240, i $InstallerDpi, i 96) i.r8'\n"
 +'    ${If} $7 > $8\n'
 +'        StrCpy $7 $8\n'
 +'    ${EndIf}\n'
 +'    StrCpy $InstallerButtonWidth $7\n'
 +'    IntOp $InstallerButtonX $InstallerSize - $7\n'
 +'    IntOp $InstallerButtonX $InstallerButtonX / 2\n'
 +'FunctionEnd\n'
 +'\n'
 +'Function InstallerMeasureChooseWidth\n'
 +'    StrCpy $0 "$(INSTALLER_CHOOSE_PATH)"\n'
 +'    StrCpy $1 $InstallerSmallFont\n'
 +'    Call InstallerMeasureWidth\n'
 +"    System::Call 'kernel32::MulDiv(i 44, i $InstallerDpi, i 96) i.r8'\n"
 +'    IntOp $7 $InstallerMeasuredWidth + $8\n'
 +"    System::Call 'kernel32::MulDiv(i 136, i $InstallerDpi, i 96) i.r8'\n"
 +'    ${If} $7 < $8\n'
 +'        StrCpy $7 $8\n'
 +'    ${EndIf}\n'
 +"    System::Call 'kernel32::MulDiv(i 300, i $InstallerDpi, i 96) i.r8'\n"
 +'    ${If} $7 > $8\n'
 +'        StrCpy $7 $8\n'
 +'    ${EndIf}\n'
 +'    StrCpy $InstallerChooseWidth $7\n'
 +'    IntOp $InstallerChooseX $InstallerSize - $7\n'
 +'    IntOp $InstallerChooseX $InstallerChooseX / 2\n'
 +'FunctionEnd\n'
 +'\n';
const CHOOSE_BEFORE='    ${NSD_CreateButton} 0 0 0 0 "$(INSTALLER_CHOOSE_PATH)"\n'
 +'    Pop $InstallerChoose\n'
 +'    !insertmacro InstallerPlace $InstallerChoose 232 438 136 28\n'
 +'    ${NSD_OnClick} $InstallerChoose InstallerExpandPath';
const CHOOSE_AFTER='    ${NSD_CreateButton} 0 0 0 0 "$(INSTALLER_CHOOSE_PATH)"\n'
 +'    Pop $InstallerChoose\n'
 +'    SendMessage $InstallerChoose ${WM_SETFONT} $InstallerSmallFont 1\n'
 +'    Call InstallerMeasureChooseWidth\n'
 +'    !insertmacro InstallerPlace $InstallerChoose $InstallerChooseX 438 $InstallerChooseWidth 28\n'
 +'    ${NSD_OnClick} $InstallerChoose InstallerExpandPath';
const BUTTON_BEFORE='    ${NSD_CreateButton} 0 0 0 0 "$(INSTALLER_INSTALL)"\n'
 +'    Pop $InstallerButton\n'
 +'    !insertmacro InstallerPlace $InstallerButton ${INSTALLER_BUTTON_X} ${INSTALLER_BUTTON_Y} ${INSTALLER_BUTTON_WIDTH} ${INSTALLER_BUTTON_HEIGHT}\n'
 +'    SendMessage $InstallerButton ${WM_SETFONT} $InstallerFont 1';
const BUTTON_AFTER='    ${NSD_CreateButton} 0 0 0 0 "$(INSTALLER_INSTALL)"\n'
 +'    Pop $InstallerButton\n'
 +'    SendMessage $InstallerButton ${WM_SETFONT} $InstallerFont 1\n'
 +'    Call InstallerMeasureButtonWidth\n'
 +'    !insertmacro InstallerPlace $InstallerButton $InstallerButtonX ${INSTALLER_BUTTON_Y} $InstallerButtonWidth ${INSTALLER_BUTTON_HEIGHT}';
export function patchInstallerPages(s){
  s=once(s,'Var InstallerButton\nVar InstallerStatus',
    'Var InstallerButton\nVar InstallerButtonWidth\nVar InstallerButtonX\nVar InstallerChooseWidth\nVar InstallerChooseX\nVar InstallerMeasuredWidth\nVar InstallerStatus');
  s=once(s,CHOOSE_BEFORE,CHOOSE_AFTER);
  s=once(s,BUTTON_BEFORE,BUTTON_AFTER);
  return once(s,'Function InstallerRender',helperFunctions+'Function InstallerRender');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{const fs=await import('node:fs/promises');const out=patchInstallerPages(await fs.readFile(process.argv[2],'utf8'));
    console.log(JSON.stringify({afterSha256:hash(Buffer.from(out))}));}
  catch(error){console.error(error.message);process.exitCode=1;}
}
