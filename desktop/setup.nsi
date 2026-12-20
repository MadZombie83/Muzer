Unicode true
Target amd64-unicode
Name "Muzer Desktop"
OutFile "../release/Muzer-Desktop-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\Muzer-Desktop-2"
RequestExecutionLevel user
Icon "../scripts/windows/muzer.ico"
SetCompressor zlib
Page instfiles
Section
SetOutPath "$INSTDIR"
File /r "..\release\desktop-win32\*"
WriteUninstaller "$INSTDIR\Uninstall.exe"
CreateShortcut "$SMPROGRAMS\Muzer Desktop.lnk" "$INSTDIR\Muzer.exe"
CreateShortcut "$SMPROGRAMS\Muzer Desktop Demo.lnk" "$INSTDIR\Muzer.exe" "--demo"
CreateShortcut "$DESKTOP\Muzer Desktop.lnk" "$INSTDIR\Muzer.exe"
IfSilent +2
Exec '"$INSTDIR\Muzer.exe"'
SectionEnd
Section "Uninstall"
Delete "$SMPROGRAMS\Muzer Desktop.lnk"
Delete "$SMPROGRAMS\Muzer Desktop Demo.lnk"
Delete "$DESKTOP\Muzer Desktop.lnk"
!include "../release/uninstall.nsh"
Delete "$INSTDIR\Uninstall.exe"
RMDir "$INSTDIR"
SectionEnd
