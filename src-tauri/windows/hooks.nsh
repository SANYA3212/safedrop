; Хуки установщика SafeDrop (Tauri NSIS, bundle.windows.nsis.installerHooks).

; Перед установкой: DLL меню держит открытой Проводник, и установка той же версии
; поверх останавливалась на «Error opening file for writing». Перезаписать открытую
; DLL нельзя, а переименовать можно: старую отодвигаем, Проводник доработает с ней.
; Отодвинутые в прошлый раз удаляем (занятые останутся до следующей установки).
!macro NSIS_HOOK_PREINSTALL
  Delete "$INSTDIR\shell\*.old"
  IfFileExists "$INSTDIR\shell\safedrop-shell-${VERSION}.dll" 0 sd_shell_ready
    Delete "$INSTDIR\shell\safedrop-shell-${VERSION}.dll"
    IfFileExists "$INSTDIR\shell\safedrop-shell-${VERSION}.dll" 0 sd_shell_ready
      System::Call 'kernel32::GetTickCount()i.r0'
      Rename "$INSTDIR\shell\safedrop-shell-${VERSION}.dll" "$INSTDIR\shell\safedrop-shell-$0.old"
  sd_shell_ready:
  ClearErrors
!macroend

; Перед удалением: убрать пункт «Отправить в SafeDrop» из основного меню Windows 11
; (пакет SafeDrop.ExplorerMenu, см. src-tauri/shellpkg). Регистрация текущего
; пользователя снимается без прав администратора; если пакета нет — ничего не делает.
!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "Get-AppxPackage SafeDrop.ExplorerMenu | Remove-AppxPackage -ErrorAction SilentlyContinue"'
  Pop $0
  Delete "$INSTDIR\shell\*.old"
!macroend
