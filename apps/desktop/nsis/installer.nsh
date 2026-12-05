# Custom NSIS additions for the Chickadee Chat installer/uninstaller.
#
# Wired up via `nsis.include` in electron-builder.yml rather than the
# zero-config `<buildResources>/installer.nsh` auto-discovery, deliberately:
# buildResources here would be apps/desktop/build/, and the root .gitignore
# ignores `build/`. The file would work on the machine that wrote it and be
# silently absent in CI and in every released installer. An explicit `include`
# path resolves against projectDir and throws InvalidConfigurationError when it
# can't be found, so a mistake fails the build loudly instead of quietly
# shipping an installer with no data-choice page. Do not move this into build/.
#
# What it adds: an uninstall-time choice about personal data. The stock
# assisted uninstaller removes program files only and silently leaves ALL of
# %APPDATA% behind -- settings, spaces, avatar, keybinds, the trusted-sender
# list, and the whole soundboard clip cache (including clips synced from other
# people). electron-builder's `deleteAppDataOnUninstall` would flip that to
# "always wipe", which is just as unilateral in the other direction. This asks.
# It also swaps the stock PowerShell running-app check for a fast exe-lock wait
# during an update (customCheckAppRunning) and relaunches an unelevated silent
# update directly (customInstall), both at the end of this file.

!include nsDialogs.nsh
!include LogicLib.nsh

# Defined by nsDialogs/WinMessages in most NSIS builds; define defensively so
# the state comparison below can't depend on which header happens to win.
!ifndef BST_CHECKED
  !define BST_CHECKED 1
!endif

# Declared ONLY for the uninstaller compilation pass. electron-builder runs
# makensis twice (BUILD_UNINSTALLER is defined for the uninstaller pass and
# deleted for the installer one), and everything below that touches these vars
# lives in macros that are only inserted in the uninstaller pass. Declaring
# them unconditionally leaves them unreferenced in the installer pass, which
# makensis reports as `warning 6001: Variable ... not referenced or never set`
# and electron-builder runs makensis with warnings-as-errors, so that fails
# the whole build, not just the NSIS step. Verified by hitting it.
!ifdef BUILD_UNINSTALLER
  Var UnDataCheckbox
  Var UnDeleteData
!endif

# assistedInstaller.nsh inserts this macro exactly where MUI_UNPAGE_WELCOME
# would otherwise go, so keep that page and add the data choice straight after
# it -- ahead of PAGE_INSTALL_MODE and MUI_UNPAGE_INSTFILES, i.e. before
# anything is actually removed. `customUninstallPage` is NOT the right hook: it
# runs after INSTFILES, once the uninstall has already happened.
#
# The page functions are defined INSIDE this macro on purpose. The custom
# include is prepended to the generated script, ahead of MUI2.nsh, so
# MUI_HEADER_TEXT does not exist yet at file scope; expanding here defers them
# to the insertion point, where it does. It also keeps these `un.` functions
# out of the installer compilation pass entirely (electron-builder builds the
# installer and uninstaller as two passes, and this branch of
# assistedInstaller.nsh only compiles when BUILD_UNINSTALLER is defined).
!macro customUnWelcomePage
  !insertmacro MUI_UNPAGE_WELCOME

  UninstPage custom un.dataChoicePageCreate un.dataChoicePageLeave

  Function un.dataChoicePageCreate
    !insertmacro MUI_HEADER_TEXT "Personal data" "Choose what to do with your Chickadee Chat data."

    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 34u "Your settings, spaces, avatar, keybinds and soundboard sounds are stored separately from the program files.$\r$\n$\r$\nBy default they are kept, so reinstalling Chickadee Chat restores your setup."
    Pop $0

    ${NSD_CreateCheckbox} 0 40u 100% 12u "Also delete my personal data"
    Pop $UnDataCheckbox

    ${NSD_CreateLabel} 8u 54u 92% 40u "Permanently removes your settings, spaces and all soundboard sounds, including clips synced from other people. Any Space you own loses its owner for good. This cannot be undone."
    Pop $0

    nsDialogs::Show
  FunctionEnd

  Function un.dataChoicePageLeave
    ${NSD_GetState} $UnDataCheckbox $UnDeleteData
  FunctionEnd
!macroend

# Inserted inside the uninstall Section, before the installed files are removed.
!macro customUnInstall
  # An update runs the OLD uninstaller silently with --updated, and silent mode
  # skips custom pages entirely, so $UnDeleteData would still be 0 here anyway.
  # The explicit guard makes that safety property intentional rather than
  # incidental: an update must NEVER be able to delete user data.
  ${ifNot} ${isUpdated}
    # The app registers the invite-link scheme for this user at launch (setAsDefaultProtocolClient); an update keeps it.
    DeleteRegKey HKCU "Software\Classes\chickadee-chat"
    ${If} $UnDeleteData == ${BST_CHECKED}
      # Mirrors the stock deleteAppDataOnUninstall block in uninstaller.nsh:
      # Electron always uses per-user app data, so switch context back for an
      # all-users install, and cover every folder name the app could resolve to
      # (productName vs package name) rather than hardcoding one.
      ${if} $installMode == "all"
        SetShellVarContext current
      ${endif}
      RMDir /r "$APPDATA\${APP_FILENAME}"
      !ifdef APP_PRODUCT_FILENAME
        RMDir /r "$APPDATA\${APP_PRODUCT_FILENAME}"
      !endif
      !ifdef APP_PACKAGE_NAME
        RMDir /r "$APPDATA\${APP_PACKAGE_NAME}"
      !endif
      ${if} $installMode == "all"
        SetShellVarContext all
      ${endif}
    ${EndIf}
  ${endif}
!macroend

# Defining customCheckAppRunning makes allowOnlyOneInstallerInstance.nsh skip
# these two, but the fallback below re-uses the stock check, which needs them.
!include "getProcessInfo.nsh"
Var pid

# An update's app quits on its own; a running exe cannot be opened for writing, so wait on that instead of the stock PowerShell polls.
!macro customCheckAppRunning
  StrCpy $R0 ""
  ${if} ${isUpdated}
  ${andIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${for} $R1 1 50
      ClearErrors
      FileOpen $R0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a
      ${ifNot} ${Errors}
        FileClose $R0
        StrCpy $R0 "free"
        ${break}
      ${endIf}
      Sleep 100
    ${next}
  ${endIf}
  ${if} $R0 != "free"
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro _CHECK_APP_RUNNING
  ${endIf}
!macroend

# The stock relaunch goes through Explorer so an elevated installer never starts the app as admin; unelevated, start it directly.
!macro customInstall
  ${if} ${isUpdated}
  ${andIf} ${isForceRun}
  ${andIf} ${Silent}
  ${andIfNot} ${UAC_IsAdmin}
    ClearErrors
    Exec '"$appExe" --updated'
    # Quitting here skips only the stock launch that follows customInstall; a failed Exec falls through to it.
    ${ifNot} ${Errors}
      !insertmacro quitSuccess
    ${endIf}
  ${endIf}
!macroend
