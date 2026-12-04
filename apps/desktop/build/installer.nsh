; Installs the Microsoft Visual C++ runtime that speech to text needs, if this PC lacks it.
!macro customInstall
  IfFileExists "$INSTDIR\resources\vcredist\vc_redist.x64.exe" 0 vcredist_done
    SetRegView 64
    ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
    SetRegView lastused
    StrCmp $0 "1" vcredist_cleanup
      DetailPrint "Installing the Microsoft Visual C++ runtime…"
      ExecWait '"$INSTDIR\resources\vcredist\vc_redist.x64.exe" /install /quiet /norestart'
    vcredist_cleanup:
    RMDir /r "$INSTDIR\resources\vcredist"
  vcredist_done:
!macroend
