; LocalReel desktop v1 installer (Inno Setup 6).
;
; One per-user Setup owns the stable entry and the operating-system
; registration. Version payloads live in releases\<version>-<digest> and are
; written only through localreel-maintenance, which verifies every file and a
; crash-safe active pointer. The old MSI / setup.exe path is history only.

#ifndef MyAppVersion
#define MyAppVersion "0.0.0"
#endif
#ifndef StageDir
#define StageDir "..\build\desktop-v1\stage"
#endif
#ifndef OutputDir
#define OutputDir "..\output\desktop-v1-review\builds\w2"
#endif
#ifndef LicenseFile
#define LicenseFile "license.rtf"
#endif
#ifndef SetupIcon
#define SetupIcon "localreel.ico"
#endif

[Setup]
; New product identity: never reuse the old WiX UpgradeCodes.
#ifdef FixtureRoot
AppId=LocalReel-Disposable-Fixture
CreateUninstallRegKey=no
DefaultDirName={#FixtureRoot}
UsePreviousAppDir=no
UsePreviousTasks=no
Compression=none
#else
AppId={{9B4F1E3C-7A2D-4E6B-8C9F-1D2E3F4A5B6C}
DefaultDirName={localappdata}\Programs\LocalReel
UsePreviousAppDir=yes
UsePreviousTasks=yes
Compression=lzma2/max
#endif
SetupMutex=LocalReel-Desktop-Maintenance-v1
AppName=LocalReel
AppVersion={#MyAppVersion}
VersionInfoVersion={#MyAppVersion}
AppPublisher=LocalReel
AppCopyright=Copyright LocalReel
DefaultGroupName=LocalReel
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile={#SetupIcon}
UninstallDisplayIcon={app}\LocalReel.exe
OutputDir={#OutputDir}
OutputBaseFilename=LocalReel-Setup-{#MyAppVersion}-windows-x64
SolidCompression=yes
WizardStyle=modern
DisableWelcomePage=no
DisableDirPage=no
DisableReadyPage=no
LicenseFile={#LicenseFile}
ChangesAssociations=no
ChangesEnvironment=no
CloseApplications=no
RestartIfNeededByRun=no
AllowNoIcons=yes
MinVersion=10.0.17763
; SignTool is intentionally left unset for unsigned test builds.

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "chinesesimplified"; MessagesFile: "ChineseSimplified.isl"

[Messages]
english.ConfirmUninstall=Remove %1 from this computer?%n%nYour videos, library, watch progress and settings will be kept. Independent servers are unaffected.
chinesesimplified.ConfirmUninstall=确定卸载 %1 吗？%n%n仅移除桌面程序和快捷方式。视频、媒体库、观看进度和设置将保留，独立服务器不受影响。
chinesesimplified.UninstalledAll=%1 桌面程序已卸载。媒体库和个人数据已保留。

[CustomMessages]
english.Busy=Close all LocalReel desktop windows and try again.
chinesesimplified.Busy=请关闭所有 LocalReel 桌面窗口后重试。
english.Refused=Cannot verify this folder or version. Use an empty folder or the original installation with the same or a newer release.
chinesesimplified.Refused=无法确认目录归属或版本。请选择空目录，或使用原安装目录和相同或更高版本的安装包。
english.Failed=Maintenance failed. Keep the installation folder and retry. Your media has not been removed.
chinesesimplified.Failed=维护未完成。请保留原目录并重试，原始视频未删除。
english.StartMenu=Create a Start Menu shortcut
chinesesimplified.StartMenu=创建开始菜单快捷方式

#ifndef FixtureRoot
[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "startmenuicon"; Description: "{cm:StartMenu}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: checkedonce
#endif

[Files]
Source: "{#StageDir}\maintenance\localreel-maintenance.exe"; DestName: "preflight.exe"; Flags: dontcopy
Source: "{#StageDir}\maintenance\payload\release.json"; Flags: dontcopy
Source: "{#StageDir}\maintenance\payload\*"; DestDir: "{tmp}\package"; Flags: ignoreversion recursesubdirs createallsubdirs deleteafterinstall
Source: "{#StageDir}\LocalReel.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\maintenance\localreel-maintenance.exe"; DestDir: "{app}\maintenance"; Flags: ignoreversion
#ifndef FixtureRoot
Source: "..\scripts\desktop-backup.ps1"; DestDir: "{app}\maintenance"; Flags: ignoreversion
#endif
Source: "{#LicenseFile}"; DestDir: "{app}\maintenance"; DestName: "LICENSE.rtf"; Flags: ignoreversion; AfterInstall: ApplyRelease

#ifndef FixtureRoot
[Icons]
Name: "{group}\LocalReel"; Filename: "{app}\LocalReel.exe"; IconFilename: "{app}\LocalReel.exe"; IconIndex: 0; Tasks: startmenuicon
Name: "{autodesktop}\LocalReel"; Filename: "{app}\LocalReel.exe"; IconFilename: "{app}\LocalReel.exe"; IconIndex: 0; Tasks: desktopicon

#else
[Icons]
Name: "{app}\fixture-menu"; Filename: "{app}\LocalReel.exe"; IconFilename: "{app}\LocalReel.exe"; IconIndex: 0
#endif

#ifndef FixtureRoot
[Run]
Filename: "{app}\LocalReel.exe"; Description: "{cm:LaunchProgram,LocalReel}"; Flags: nowait postinstall skipifsilent

#endif

[UninstallDelete]
Type: dirifempty; Name: "{app}\releases\.staging"
Type: dirifempty; Name: "{app}\releases"
Type: files; Name: "{app}\state\maintenance.lock"
Type: files; Name: "{app}\state\desktop.lock"
Type: files; Name: "{app}\state\last-recovery.json"
Type: dirifempty; Name: "{app}\state"
Type: dirifempty; Name: "{app}\maintenance\payload"
Type: dirifempty; Name: "{app}\maintenance"
Type: dirifempty; Name: "{app}"

[Code]
var
  Lease: TFileStream;

procedure ReleaseLease;
begin
  if Lease <> nil then begin
    Lease.Free;
    Lease := nil;
  end;
end;

function AcquireLease: Boolean;
var
  FileName: String;
  Attempts: Integer;
begin
  Result := True;
  if not DirExists(ExpandConstant('{app}\state')) then exit;
  FileName := ExpandConstant('{app}\state\desktop.lock');
  if not FileExists(FileName) then
    if not SaveStringToFile(FileName, '', True) then begin Result := False; exit; end;
  Attempts := 1;
  if ExpandConstant('{param:LRUPDATE|0}') = '1' then Attempts := 150;
  repeat
    try
      Lease := TFileStream.Create(FileName, fmOpenReadWrite or fmShareExclusive);
      exit;
    except
      Attempts := Attempts - 1;
      if Attempts > 0 then Sleep(100);
    end;
  until Attempts = 0;
  Result := False;
end;

function RunTool(Exe, Params: String): Boolean;
var
  ResultCode: Integer;
begin
  Result := Exec(Exe, Params, '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Log(Format('LocalReel maintenance exit %d', [ResultCode]));
  Result := Result and (ResultCode = 0);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := CustomMessage('Refused');
  ReleaseLease;
#ifdef FixtureRoot
  if CompareText(ExpandConstant('{app}'), '{#FixtureRoot}') <> 0 then exit;
#endif
  if not FileExists(ExpandConstant('{tmp}\preflight.exe')) then ExtractTemporaryFile('preflight.exe');
  if not FileExists(ExpandConstant('{tmp}\release.json')) then ExtractTemporaryFile('release.json');
  { Verify ownership before AcquireLease can create a lock in the target.
    Check again under the lease before replacing any files. }
  if not RunTool(ExpandConstant('{tmp}\preflight.exe'),
      ExpandConstant('preflight --root "{app}" --package "{tmp}"')) then exit;
  if not AcquireLease then begin Result := CustomMessage('Busy'); exit; end;
  if not RunTool(ExpandConstant('{tmp}\preflight.exe'),
      ExpandConstant('preflight --root "{app}" --package "{tmp}"')) then begin
    ReleaseLease;
    exit;
  end;
  Result := '';
end;

procedure ApplyRelease;
begin
  if not RunTool(ExpandConstant('{app}\maintenance\localreel-maintenance.exe'),
      ExpandConstant('apply --root "{app}" --package "{tmp}\package"')) then
    RaiseException(CustomMessage('Failed'));
end;

{ Only the obsolete flat link from this installation may be removed.
  Keep any working legacy installation, custom targets and arguments. }
procedure CleanLegacyMenuLink;
var
  LinkPath, OldTarget: String;
  Shell, Shortcut: Variant;
begin
#ifdef FixtureRoot
  LinkPath := ExpandConstant('{app}\legacy.lnk');
#else
  LinkPath := ExpandConstant('{userprograms}\LocalReel.lnk');
#endif
  OldTarget := ExpandConstant('{app}\desktop\LocalReel.exe');
  if (not FileExists(LinkPath)) or FileExists(OldTarget) then exit;
  try
    Shell := CreateOleObject('WScript.Shell');
    Shortcut := Shell.CreateShortcut(LinkPath);
    if (CompareText(Shortcut.TargetPath, OldTarget) = 0) and
       (Shortcut.Arguments = '') then begin
      if not DeleteFile(LinkPath) then Log('Could not remove obsolete LocalReel shortcut');
    end;
  except
    Log('Could not inspect obsolete LocalReel shortcut: ' + GetExceptionMessage);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then begin
    CleanLegacyMenuLink;
    ReleaseLease;
  end;
end;

procedure DeinitializeSetup;
begin
  ReleaseLease;
end;

function InitializeUninstall(): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
    if Pos('REMOVE_DATA', Uppercase(ParamStr(I))) > 0 then exit;
  if not RunTool(ExpandConstant('{app}\maintenance\localreel-maintenance.exe'),
      ExpandConstant('preflight --root "{app}"')) then begin
    SuppressibleMsgBox(CustomMessage('Refused'), mbError, MB_OK, IDOK);
    exit;
  end;
  if not AcquireLease then begin
    SuppressibleMsgBox(CustomMessage('Busy'), mbError, MB_OK, IDOK);
    exit;
  end;
  Result := RunTool(ExpandConstant('{app}\maintenance\localreel-maintenance.exe'),
    ExpandConstant('preflight --root "{app}"'));
  if not Result then begin
    ReleaseLease;
    SuppressibleMsgBox(CustomMessage('Refused'), mbError, MB_OK, IDOK);
  end;
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if Step = usUninstall then begin
    if not RunTool(ExpandConstant('{app}\maintenance\localreel-maintenance.exe'),
        ExpandConstant('uninstall --root "{app}"')) then RaiseException(CustomMessage('Failed'));
    ReleaseLease;
  end;
end;

procedure DeinitializeUninstall;
begin
  ReleaseLease;
end;
