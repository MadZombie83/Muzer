; Muzer per-user Windows installer (NSIS 3.x).
; Build with: node scripts/windows/build-installer.mjs
; The installer copies the single-file Muzer executable, adds Start Menu shortcuts
; and registers an uninstaller. It never removes the user's catalog or history.

Unicode True
ManifestDPIAware true
SetCompressor /SOLID zlib

!include "MUI2.nsh"
!include "LogicLib.nsh"

!ifndef APP_EXE
  !define APP_EXE "${__FILEDIR__}\..\..\release\Muzer-Windows-x64.exe"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "${__FILEDIR__}\..\..\release\Muzer-Setup-Windows-x64.exe"
!endif
!ifndef APP_VERSION
  !define APP_VERSION "2.0.0"
!endif
!ifndef APP_VERSION_QUAD
  !define APP_VERSION_QUAD "2.0.0.0"
!endif

Name "Muzer"
BrandingText "Muzer - tidy your music folders"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\Muzer"
InstallDirRegKey HKCU "Software\Muzer" "InstallDir"
RequestExecutionLevel user
Icon "${__FILEDIR__}\muzer.ico"
UninstallIcon "${__FILEDIR__}\muzer.ico"

VIProductVersion "${APP_VERSION_QUAD}"
VIAddVersionKey /LANG=1033 "ProductName" "Muzer"
VIAddVersionKey /LANG=1033 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "FileDescription" "Muzer installer"
VIAddVersionKey /LANG=1033 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "CompanyName" "Chezburber Studios"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Copyright (c) 2026 Chezburber Studios. All rights reserved."
VIAddVersionKey /LANG=1033 "Comments" "https://github.com/MadZombie83/Muzer"

!define MUI_ICON "${__FILEDIR__}\muzer.ico"
!define MUI_UNICON "${__FILEDIR__}\muzer.ico"
!define MUI_ABORTWARNING

!define MUI_FINISHPAGE_RUN "$INSTDIR\Muzer.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Start Muzer"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${__FILEDIR__}\..\..\LICENSE.txt"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "Muzer" SEC01
  SectionIn RO
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  SetOverwrite on
  File "/oname=Muzer.exe" "${APP_EXE}"
  IfErrors failed
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors failed

  CreateDirectory "$SMPROGRAMS\Muzer"
  CreateShortcut "$SMPROGRAMS\Muzer\Muzer.lnk" "$INSTDIR\Muzer.exe" "" "$INSTDIR\Muzer.exe" 0
  CreateShortcut "$SMPROGRAMS\Muzer\Muzer Demo.lnk" "$INSTDIR\Muzer.exe" "--demo" "$INSTDIR\Muzer.exe" 0
  CreateShortcut "$SMPROGRAMS\Muzer\Uninstall Muzer.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0

  WriteRegStr HKCU "Software\Muzer" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "DisplayName" "Muzer"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "Publisher" "Chezburber Studios"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "URLInfoAbout" "https://github.com/MadZombie83/Muzer"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "URLUpdateInfo" "https://github.com/MadZombie83/Muzer/releases/latest"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "DisplayIcon" "$INSTDIR\Muzer.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "NoRepair" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer" "EstimatedSize" 192500
  Goto done
  failed:
    SetErrorLevel 1
    Abort "Installation incomplete. Close Muzer if it is running, then check disk space and permissions."
  done:
SectionEnd

Section "Desktop shortcut" SEC02
  SetShellVarContext current
  CreateShortcut "$DESKTOP\Muzer.lnk" "$INSTDIR\Muzer.exe" "" "$INSTDIR\Muzer.exe" 0
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$DESKTOP\Muzer.lnk"
  Delete "$SMPROGRAMS\Muzer\Muzer.lnk"
  Delete "$SMPROGRAMS\Muzer\Muzer Demo.lnk"
  Delete "$SMPROGRAMS\Muzer\Uninstall Muzer.lnk"
  RMDir "$SMPROGRAMS\Muzer"
  Delete "$INSTDIR\Muzer.exe"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Muzer"
  DeleteRegKey HKCU "Software\Muzer"
  ; The SQLite catalog, history and cache in %LOCALAPPDATA%\Muzer stay in place on purpose.
SectionEnd
