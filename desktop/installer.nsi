Unicode true
Name "同席会议"
OutFile "setup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\TongxiMeeting"
SetCompressor zlib
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
LoadLanguageFile "${NSISDIR}/Contrib/Language files/SimpChinese.nlf"
Section
SetOutPath "$INSTDIR"
SetOverwrite try
ClearErrors
File /r "payload/*"
IfErrors 0 copied
MessageBox MB_ICONSTOP "安装失败。请关闭正在运行的同席会议，再重新安装。"
Abort
copied:
WriteUninstaller "$INSTDIR\Uninstall.exe"
CreateShortcut "$SMPROGRAMS\同席会议.lnk" "$INSTDIR\Tongxi.exe"
WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TongxiMeeting" "DisplayName" "同席会议"
WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TongxiMeeting" "DisplayVersion" "1.0.0"
WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TongxiMeeting" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
@UNINSTALL@
Delete "$SMPROGRAMS\同席会议.lnk"
DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TongxiMeeting"
Delete "$INSTDIR\Uninstall.exe"
RMDir "$INSTDIR"
SectionEnd
