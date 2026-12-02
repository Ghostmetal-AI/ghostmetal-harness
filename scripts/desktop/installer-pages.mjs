import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const hash=b=>createHash('sha256').update(b).digest('hex');
function once(text,before,after){
  if(text.split(before).length!==2)throw Error('INSTALLER_PATCH_CONTEXT_MISMATCH: '+before.slice(0,80));
  return text.replace(before,after);
}
const PLACE_BEFORE='!macro InstallerPlace HWND X Y W H\n'
 +'    System::Call \'kernel32::MulDiv(i ${X}, i $InstallerDpi, i 96) i.r0\'\n'
 +'    System::Call \'kernel32::MulDiv(i ${Y}, i $InstallerDpi, i 96) i.r1\'\n'
 +'    System::Call \'kernel32::MulDiv(i ${W}, i $InstallerDpi, i 96) i.r2\'\n'
 +'    System::Call \'kernel32::MulDiv(i ${H}, i $InstallerDpi, i 96) i.r3\'\n'
 +'    System::Call \'user32::MoveWindow(p ${HWND}, i r0, i r1, i r2, i r3, i 1)\'\n'
 +'!macroend';
const PLACE_AFTER=PLACE_BEFORE+'\n'
 +'\n'
 +'; Horizontal coordinates are already measured in physical pixels; scale only Y and H.\n'
 +'!macro InstallerPlacePhysicalXW HWND X Y W H\n'
 +'    System::Call \'kernel32::MulDiv(i ${Y}, i $InstallerDpi, i 96) i.r1\'\n'
 +'    System::Call \'kernel32::MulDiv(i ${H}, i $InstallerDpi, i 96) i.r3\'\n'
 +'    System::Call \'user32::MoveWindow(p ${HWND}, i ${X}, i r1, i ${W}, i r3, i 1)\'\n'
 +'!macroend';
const BRAND_BEFORE='    ${If} $InstallerDpi <= 96\n'
 +'        ${NSD_SetStretchedImage} $4 "$PLUGINSDIR\\$5.bmp" $InstallerImage\n'
 +'    ${Else}\n'
 +'        ${NSD_SetStretchedImage} $4 "$PLUGINSDIR\\$5-2x.bmp" $InstallerImage\n'
 +'    ${EndIf}';
const BRAND_AFTER='    Call InstallerDrawBrand';
const helperFunctions='; Resample the brand artwork through GDI+ HighQualityBicubic into an exact\n'
 +'; physical-pixel HBITMAP so Win32 never stretches it with nearest-neighbor.\n'
 +'Function InstallerDrawBrand\n'
 +'    Push $R0\n'
 +'    Push $R1\n'
 +'    Push $R2\n'
 +'    Push $R3\n'
 +'    Push $R4\n'
 +'    Push $R5\n'
 +'    Push $R7\n'
 +'    Push $R8\n'
 +'    ${If} $InstallerDpi <= 96\n'
 +'        StrCpy $R0 "$PLUGINSDIR\\$5.bmp"\n'
 +'    ${Else}\n'
 +'        StrCpy $R0 "$PLUGINSDIR\\$5-2x.bmp"\n'
 +'    ${EndIf}\n'
 +'    StrCpy $InstallerImage 0\n'
 +"    System::Call 'kernel32::MulDiv(i ${INSTALLER_WINDOW_SIZE}, i $InstallerDpi, i 96) i.R7'\n"
 +"    System::Call 'kernel32::MulDiv(i ${INSTALLER_BRAND_HEIGHT}, i $InstallerDpi, i 96) i.R8'\n"
 +"    System::Call 'gdiplus::GdipLoadImageFromFile(w R0, *p .R1) i.R2'\n"
 +'    ${If} $R2 == 0\n'
 +"        System::Call 'gdiplus::GdipCreateBitmapFromScan0(i R7, i R8, i 0, i 0x26200A, p 0, *p .R5) i.R2'\n"
 +'        ${If} $R2 == 0\n'
 +"            System::Call 'gdiplus::GdipGetImageGraphicsContext(p R5, *p .R4) i.R2'\n"
 +'            ${If} $R2 == 0\n'
 +"                System::Call 'gdiplus::GdipGraphicsClear(p R4, i $InstallerBgArgb)'\n"
 +"                System::Call 'gdiplus::GdipSetSmoothingMode(p R4, i 4)'\n"
 +"                System::Call 'gdiplus::GdipSetInterpolationMode(p R4, i 7)'\n"
 +"                System::Call 'gdiplus::GdipSetPixelOffsetMode(p R4, i 4)'\n"
 +"                System::Call 'gdiplus::GdipDrawImageRectI(p R4, p R1, i 0, i 0, i R7, i R8)'\n"
 +"                System::Call 'gdiplus::GdipCreateHBITMAPFromBitmap(p R5, *p .R3, i $InstallerBgArgb) i.R2'\n"
 +'                ${If} $R2 == 0\n'
 +'                    StrCpy $InstallerImage $R3\n'
 +'                    SendMessage $4 ${STM_SETIMAGE} ${IMAGE_BITMAP} $InstallerImage\n'
 +'                ${EndIf}\n'
 +"                System::Call 'gdiplus::GdipDeleteGraphics(p R4)'\n"
 +'            ${EndIf}\n'
 +"            System::Call 'gdiplus::GdipDisposeImage(p R5)'\n"
 +'        ${EndIf}\n'
 +"        System::Call 'gdiplus::GdipDisposeImage(p R1)'\n"
 +'    ${EndIf}\n'
 +'    ${If} $InstallerImage == 0\n'
 +'        ${NSD_SetStretchedImage} $4 $R0 $InstallerImage\n'
 +'    ${EndIf}\n'
 +'    Pop $R8\n'
 +'    Pop $R7\n'
 +'    Pop $R5\n'
 +'    Pop $R4\n'
 +'    Pop $R3\n'
 +'    Pop $R2\n'
 +'    Pop $R1\n'
 +'    Pop $R0\n'
 +'FunctionEnd\n'
 +'\n'
 +'; Localized labels can exceed the Figma width; measure the actual text and\n'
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
 +'    Push $0\n'
 +'    Push $1\n'
 +'    Push $7\n'
 +'    Push $8\n'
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
 +"    System::Call 'kernel32::MulDiv(i 280, i $InstallerDpi, i 96) i.r8'\n"
 +'    ${If} $7 > $8\n'
 +'        StrCpy $7 $8\n'
 +'    ${EndIf}\n'
 +'    StrCpy $InstallerButtonWidth $7\n'
 +'    IntOp $InstallerButtonX $InstallerSize - $7\n'
 +'    IntOp $InstallerButtonX $InstallerButtonX / 2\n'
 +'    Pop $8\n'
 +'    Pop $7\n'
 +'    Pop $1\n'
 +'    Pop $0\n'
 +'FunctionEnd\n'
 +'\n'
 +'Function InstallerMeasureChooseWidth\n'
 +'    Push $0\n'
 +'    Push $1\n'
 +'    Push $7\n'
 +'    Push $8\n'
 +'    StrCpy $0 "$(INSTALLER_CHOOSE_PATH)"\n'
 +'    StrCpy $1 $InstallerSmallFont\n'
 +'    Call InstallerMeasureWidth\n'
 +"    System::Call 'kernel32::MulDiv(i 44, i $InstallerDpi, i 96) i.r8'\n"
 +'    IntOp $7 $InstallerMeasuredWidth + $8\n'
 +"    System::Call 'kernel32::MulDiv(i 136, i $InstallerDpi, i 96) i.r8'\n"
 +'    ${If} $7 < $8\n'
 +'        StrCpy $7 $8\n'
 +'    ${EndIf}\n'
 +"    System::Call 'kernel32::MulDiv(i 360, i $InstallerDpi, i 96) i.r8'\n"
 +'    ${If} $7 > $8\n'
 +'        StrCpy $7 $8\n'
 +'    ${EndIf}\n'
 +'    StrCpy $InstallerChooseWidth $7\n'
 +'    IntOp $InstallerChooseX $InstallerSize - $7\n'
 +'    IntOp $InstallerChooseX $InstallerChooseX / 2\n'
 +'    Pop $8\n'
 +'    Pop $7\n'
 +'    Pop $1\n'
 +'    Pop $0\n'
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
 +'    !insertmacro InstallerPlacePhysicalXW $InstallerChoose $InstallerChooseX 438 $InstallerChooseWidth 28\n'
 +'    ${NSD_OnClick} $InstallerChoose InstallerExpandPath';
const BUTTON_BEFORE='    ${NSD_CreateButton} 0 0 0 0 "$(INSTALLER_INSTALL)"\n'
 +'    Pop $InstallerButton\n'
 +'    !insertmacro InstallerPlace $InstallerButton ${INSTALLER_BUTTON_X} ${INSTALLER_BUTTON_Y} ${INSTALLER_BUTTON_WIDTH} ${INSTALLER_BUTTON_HEIGHT}\n'
 +'    SendMessage $InstallerButton ${WM_SETFONT} $InstallerFont 1';
const BUTTON_AFTER='    ${NSD_CreateButton} 0 0 0 0 "$(INSTALLER_INSTALL)"\n'
 +'    Pop $InstallerButton\n'
 +'    SendMessage $InstallerButton ${WM_SETFONT} $InstallerFont 1\n'
 +'    Call InstallerMeasureButtonWidth\n'
 +'    !insertmacro InstallerPlacePhysicalXW $InstallerButton $InstallerButtonX ${INSTALLER_BUTTON_Y} $InstallerButtonWidth ${INSTALLER_BUTTON_HEIGHT}';
export function patchInstallerPages(s){
  s=once(s,'Var InstallerButton\nVar InstallerStatus',
    'Var InstallerButton\nVar InstallerButtonWidth\nVar InstallerButtonX\nVar InstallerChooseWidth\nVar InstallerChooseX\nVar InstallerMeasuredWidth\nVar InstallerStatus');
  s=once(s,PLACE_BEFORE,PLACE_AFTER);
  s=once(s,BRAND_BEFORE,BRAND_AFTER);
  s=once(s,CHOOSE_BEFORE,CHOOSE_AFTER);
  s=once(s,BUTTON_BEFORE,BUTTON_AFTER);
  return once(s,'Function InstallerRender',helperFunctions+'Function InstallerRender');
}
export function patchInstallerTheme(s){
  return once(s,'  StrCpy $InstallerTheme "auto"\n','  StrCpy $InstallerTheme "dark"\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{const fs=await import('node:fs/promises');const out=patchInstallerPages(await fs.readFile(process.argv[2],'utf8'));
    console.log(JSON.stringify({afterSha256:hash(Buffer.from(out))}));}
  catch(error){console.error(error.message);process.exitCode=1;}
}
