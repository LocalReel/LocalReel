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
english.ExistingApp=LocalReel is already installed
chinesesimplified.ExistingApp=检测到已安装的 LocalReel
english.UpgradeApp=Upgrade
chinesesimplified.UpgradeApp=升级
english.RepairApp=Repair
chinesesimplified.RepairApp=修复
english.NewerApp=A newer version is installed. Use the same or a newer Setup.
chinesesimplified.NewerApp=本机版本较新，请使用相同或更高版本的安装包。
english.KeepStorage=Your library, cache locations and settings will be kept.
chinesesimplified.KeepStorage=将保留现有媒体库、缓存位置和个人设置。
english.StorageTitle=Storage and cache
chinesesimplified.StorageTitle=存储与缓存
english.StorageQuestion=Where should LocalReel store your library and cache?
chinesesimplified.StorageQuestion=希望将媒体库数据和缓存保存在什么位置？
english.StorageInfo=Leave fields blank for defaults. Caches follow the data folder. Choose private parent folders to create the subfolders shown below.
chinesesimplified.StorageInfo=留空使用默认位置，缓存默认跟随数据目录。自定义时，请选择私有文件夹，应用将在其中创建下列子目录。
english.LibraryData=Library data
chinesesimplified.LibraryData=媒体库数据
english.ThumbnailCache=Thumbnails
chinesesimplified.ThumbnailCache=缩略图
english.TranscodeCache=Transcodes
chinesesimplified.TranscodeCache=转码产物
english.BadStorage=Select an existing local folder outside the program and data folders. The new subfolder must not already exist.
chinesesimplified.BadStorage=请在程序和数据目录之外选择已有的本地文件夹，确保目标子目录尚不存在。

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
  ExistingRoot, ExistingVersion, ProfileDir, BaseDir: String;
  Downgrade: Boolean;
  StoragePage: TInputQueryWizardPage;
  ExistingPage: TOutputMsgWizardPage;
  StorageKeys, StorageNames, StorageLabels: array[0..2] of String;

function KnownInstall(const Root: String): Boolean;
begin
  Result := (Root <> '') and FileExists(AddBackslash(Root) + 'state\identity.json') and
    FileExists(AddBackslash(Root) + 'state\active.json') and
    FileExists(AddBackslash(Root) + 'LocalReel.exe');
end;

function StorageFile: String;
begin
  Result := ProfileDir + '\storage-v1.json';
end;

function HasLibrary: Boolean;
begin
  Result := FileExists(StorageFile) or FileExists(BaseDir + '\localreel.db') or
    FileExists(BaseDir + '\localreel.toml') or FileExists(ProfileDir + '\localreel.toml') or
    (GetEnv('LOCALREEL_CONFIG') <> '') or (GetEnv('LOCALREEL_DATA_DIR') <> '') or
    (GetEnv('LOCALREEL_DB') <> '') or (GetEnv('LOCALREEL_THUMBNAILS_DIR') <> '') or
    (GetEnv('LOCALREEL_TRANSCODES_DIR') <> '');
end;

function InstallAction: String;
begin
  if Downgrade then Result := CustomMessage('NewerApp')
  else if ExistingVersion = '{#MyAppVersion}' then Result := CustomMessage('RepairApp')
  else Result := CustomMessage('UpgradeApp');
end;

procedure BrowseStorage(Sender: TObject);
var
  I: Integer;
  Parent: String;
begin
  I := TNewButton(Sender).Tag;
  Parent := StoragePage.Values[I];
  if BrowseForFolder(StorageLabels[I], Parent, True) then StoragePage.Values[I] := Parent;
end;

procedure InitializeWizard;
var
  I: Integer;
  Registration, Info: String;
  Browse: TNewButton;
  CurrentVersion, SetupVersion: Int64;
begin
#ifdef FixtureRoot
  BaseDir := ExpandConstant('{#FixtureRoot}-data');
  ProfileDir := ExpandConstant('{#FixtureRoot}-profile');
#else
  BaseDir := ExpandConstant('{localappdata}\LocalReel');
  ProfileDir := ExpandConstant('{userappdata}\LocalReel');
  Registration := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{9B4F1E3C-7A2D-4E6B-8C9F-1D2E3F4A5B6C}_is1';
  if RegQueryStringValue(HKCU, Registration, 'InstallLocation', ExistingRoot) then begin
    ExistingRoot := RemoveBackslashUnlessRoot(ExistingRoot);
    if KnownInstall(ExistingRoot) then
      RegQueryStringValue(HKCU, Registration, 'DisplayVersion', ExistingVersion)
    else ExistingRoot := '';
  end;
#endif
  if (ExistingRoot = '') and KnownInstall(WizardDirValue) then ExistingRoot := WizardDirValue;
  if ExistingRoot <> '' then begin
    WizardForm.DirEdit.Text := ExistingRoot;
    if StrToVersion(ExistingVersion, CurrentVersion) and StrToVersion('{#MyAppVersion}', SetupVersion) then
      Downgrade := ComparePackedVersion(CurrentVersion, SetupVersion) > 0;
    Info := 'LocalReel ' + ExistingVersion + '  →  {#MyAppVersion}' + #13#10#13#10 +
      ExistingRoot + #13#10#13#10 + CustomMessage('KeepStorage');
    ExistingPage := CreateOutputMsgPage(wpWelcome, CustomMessage('ExistingApp'), InstallAction, Info);
    Log('Existing installation detected: ' + ExistingRoot);
    exit;
  end;
  if HasLibrary then exit;
  StorageKeys[0] := 'data'; StorageKeys[1] := 'thumbnails'; StorageKeys[2] := 'transcodes';
  StorageNames[0] := 'LocalReel-Data'; StorageNames[1] := 'LocalReel-Thumbnails'; StorageNames[2] := 'LocalReel-Transcodes';
  StorageLabels[0] := CustomMessage('LibraryData');
  StorageLabels[1] := CustomMessage('ThumbnailCache');
  StorageLabels[2] := CustomMessage('TranscodeCache');
  StoragePage := CreateInputQueryPage(wpSelectDir, CustomMessage('StorageTitle'),
    CustomMessage('StorageQuestion'), CustomMessage('StorageInfo'));
  for I := 0 to 2 do begin
    StoragePage.Add(StorageLabels[I] + '  (\' + StorageNames[I] + ')', False);
    Browse := TNewButton.Create(StoragePage);
    Browse.Parent := StoragePage.Surface;
    Browse.Caption := SetupMessage(msgButtonBrowse);
    Browse.Tag := I;
    Browse.Width := ScaleX(82);
    Browse.Height := StoragePage.Edits[I].Height + ScaleY(2);
    Browse.Left := StoragePage.SurfaceWidth - Browse.Width;
    Browse.Top := StoragePage.Edits[I].Top - ScaleY(1);
    StoragePage.Edits[I].Width := Browse.Left - ScaleX(8);
    Browse.OnClick := @BrowseStorage;
#ifdef FixtureRoot
    StoragePage.Values[I] := ExpandConstant('{param:LR' + StorageKeys[I] + '|}');
#endif
  end;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (ExistingRoot <> '') and (PageID = wpSelectDir);
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if ExistingPage <> nil then begin
    if Downgrade then WizardForm.NextButton.Enabled := CurPageID <> ExistingPage.ID
    else if (CurPageID = ExistingPage.ID) or (CurPageID = wpReady) then
      WizardForm.NextButton.Caption := InstallAction;
  end;
end;

function SelectedPath(I: Integer): String;
var
  Parent: String;
begin
  Parent := Trim(StoragePage.Values[I]);
  if Parent = '' then Result := ''
  else Result := AddBackslash(ExpandFileName(Parent)) + StorageNames[I];
end;

function Overlaps(A, B: String): Boolean;
begin
  A := Uppercase(AddBackslash(ExpandFileName(A)));
  B := Uppercase(AddBackslash(ExpandFileName(B)));
  Result := (Pos(A, B) = 1) or (Pos(B, A) = 1);
end;

function ValidStorage: Boolean;
var
  I: Integer;
  Target, Parent: String;
begin
  Result := True;
  if StoragePage = nil then exit;
  if Overlaps(WizardDirValue, BaseDir) or Overlaps(WizardDirValue, ProfileDir) then begin
    Result := False;
    exit;
  end;
  for I := 0 to 2 do begin
    Parent := Trim(StoragePage.Values[I]);
    if Parent <> '' then begin
      Result := False;
      if (Length(Parent) < 3) or (Copy(Parent, 2, 2) <> ':\') or not DirExists(Parent) then exit;
      Target := SelectedPath(I);
      if HasLibrary or DirExists(Target) or FileExists(Target) or Overlaps(Target, WizardDirValue) or
        Overlaps(Target, BaseDir) or Overlaps(Target, ProfileDir) then exit;
      Result := True;
    end;
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if Downgrade then
    if CurPageID = ExistingPage.ID then begin
      Result := False;
      exit;
    end;
  if StoragePage <> nil then
    if CurPageID = StoragePage.ID then begin
      Result := ValidStorage;
      if not Result then SuppressibleMsgBox(CustomMessage('BadStorage'), mbError, MB_OK, IDOK);
    end;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo,
  MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  I: Integer;
  DataDir, Target: String;
begin
  Result := MemoDirInfo;
  if StoragePage <> nil then begin
    DataDir := SelectedPath(0);
    if DataDir = '' then DataDir := BaseDir;
    for I := 0 to 2 do begin
      Target := SelectedPath(I);
      if Target = '' then begin
        Target := DataDir;
        if I > 0 then Target := AddBackslash(DataDir) + StorageKeys[I];
      end;
      Result := Result + NewLine + NewLine + StorageLabels[I] + NewLine + Space + Target;
    end;
  end else Result := Result + NewLine + NewLine + CustomMessage('KeepStorage');
  if MemoGroupInfo <> '' then Result := Result + NewLine + NewLine + MemoGroupInfo;
  if MemoTasksInfo <> '' then Result := Result + NewLine + NewLine + MemoTasksInfo;
end;

procedure SaveFirstLocations;
var
  I: Integer;
  Target, Entries, TempFile: String;
begin
  if StoragePage = nil then exit;
  Entries := '';
  for I := 0 to 2 do begin
    Target := SelectedPath(I);
    if Target <> '' then begin
      StringChangeEx(Target, '\', '\\', True);
      if Entries <> '' then Entries := Entries + ',';
      Entries := Entries + '"' + StorageKeys[I] + '":"' + Target + '"';
    end;
  end;
  if Entries = '' then exit;
  if not ValidStorage or not ForceDirectories(ProfileDir) then RaiseException(CustomMessage('BadStorage'));
  TempFile := StorageFile + '.' + ExtractFileName(ExpandConstant('{tmp}')) + '.tmp';
  if FileExists(TempFile) then RaiseException(CustomMessage('BadStorage'));
  if not SaveStringToFile(TempFile, UTF8Encode('{"initial":true,"active":{},"pending":{' + Entries + '}}'), False)
    or not RenameFile(TempFile, StorageFile) then RaiseException(CustomMessage('BadStorage'));
end;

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
  if Downgrade then begin Result := CustomMessage('NewerApp'); exit; end;
  if (ExistingRoot <> '') and (CompareText(ExpandConstant('{app}'), ExistingRoot) <> 0) then exit;
  if (ExpandConstant('{param:LRUPDATE|0}') = '1') and not KnownInstall(ExpandConstant('{app}')) then exit;
  if not ValidStorage then begin Result := CustomMessage('BadStorage'); exit; end;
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
  SaveFirstLocations;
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
