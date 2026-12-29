; The two places the uninstall hook deletes from. A test overrides them
; (apps/engine/tests/test_uninstaller.py) so it can run the hook for real.
!ifndef ELLS_DATA_DIR
  !define ELLS_DATA_DIR "$APPDATA\ells"
!endif
!ifndef ELLS_SHORTCUT
  !define ELLS_SHORTCUT "$DESKTOP\ells.lnk"
!endif

; NSIS opens the uninstaller in the middle of the primary monitor. Started from
; Windows Settings on another monitor it was easy to miss, so move it to the
; monitor the mouse pointer is on, and bring it to the front.
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.EllsShowNearPointer
Function un.EllsShowNearPointer
  System::Store S
  ; $2,$3 = pointer position
  System::Call "*(i, i) p .r1"
  System::Call "user32::GetCursorPos(p r1)"
  System::Call "*$1(i .r2, i .r3)"
  System::Free $1
  ; $5..$8 = work area (left, top, right, bottom) of that monitor
  System::Call "user32::MonitorFromPoint(i r2, i r3, i 2) p .r4"
  System::Call "*(i 40, i, i, i, i, i, i, i, i, i) p .r1"
  System::Call "user32::GetMonitorInfoW(p r4, p r1) i .r0"
  System::Call "*$1(i, i, i, i, i, i .r5, i .r6, i .r7, i .r8)"
  System::Free $1
  ${If} $0 <> 0
    ; $2..$4,$9 = this window (left, top, right, bottom)
    System::Call "*(i, i, i, i) p .r1"
    System::Call "user32::GetWindowRect(p $HWNDPARENT, p r1)"
    System::Call "*$1(i .r2, i .r3, i .r4, i .r9)"
    System::Free $1
    IntOp $4 $4 - $2
    IntOp $9 $9 - $3
    IntOp $7 $7 - $5
    IntOp $7 $7 - $4
    IntOp $7 $7 / 2
    IntOp $5 $5 + $7
    IntOp $8 $8 - $6
    IntOp $8 $8 - $9
    IntOp $8 $8 / 2
    IntOp $6 $6 + $8
    ; SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE
    System::Call "user32::SetWindowPos(p $HWNDPARENT, p 0, i r5, i r6, i 0, i 0, i 0x15)"
  ${EndIf}
  BringToFront
  System::Store L
FunctionEnd

; A desktop shortcut without asking, next to the Start menu one the installer already makes.
!macro NSIS_HOOK_POSTINSTALL
  CreateShortcut "$DESKTOP\ells.lnk" "$INSTDIR\ells.exe"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    Delete "${ELLS_SHORTCUT}"
    ; The records stay unless the person ticked "delete application data" (never ticked by itself, nor when silent).
    ${If} $DeleteAppDataCheckboxState = 1
      SetShellVarContext current
      RMDir /r "${ELLS_DATA_DIR}"
    ${EndIf}
  ${EndIf}
!macroend
