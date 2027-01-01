; Inno Setup Script — Builds NetTrack-Setup.exe (Electron Desktop App Installer)
; Wraps electron\dist\win-unpacked\* so existing v1.0.6 users seamlessly auto-update
; with the exact same AppId and /SILENT Inno Setup flags.

#define MyAppName "NetTrack"
#define MyAppVersion "1.0.18-beta.4"
#define MyAppPublisher "NetTrack"
#define MyAppExeName "NetTrack.exe"
#define MyAppIconName "NetTrack-icon-v1018.ico"

[Setup]
AppId={{8D6B4F31-9C4A-4B21-A531-7F8B6D2E4101}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
AllowNoIcons=yes
OutputDir=..\dist
OutputBaseFilename=NetTrack-Setup
SetupIconFile=NetTrack.ico
UninstallDisplayIcon={app}\{#MyAppIconName}
ChangesAssociations=yes
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
CloseApplications=yes
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "autostart"; Description: "Start NetTrack automatically in the background when Windows starts"; GroupDescription: "Startup options:"

[InstallDelete]
Type: files; Name: "{app}\NetTrack.ico"
Type: files; Name: "{app}\NetTrack-icon-v104.ico"
Type: files; Name: "{app}\NetTrack-icon-v107.ico"

[Files]
Source: "..\electron\dist\win-unpacked\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "NetTrack.ico"; DestDir: "{app}"; DestName: "{#MyAppIconName}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppIconName}"; IconIndex: 0
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppIconName}"; IconIndex: 0; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "NetTrack"; ValueData: """{app}\{#MyAppExeName}"" --hidden"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{sys}\ie4uinit.exe"; Parameters: "-show"; Flags: runhidden nowait
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent runasoriginaluser
Filename: "{app}\{#MyAppExeName}"; Parameters: "--hidden"; Flags: nowait runasoriginaluser; Check: WizardSilent

[UninstallDelete]
Type: files; Name: "{localappdata}\NetTrack\nettrack.log"

[Code]
procedure CloseRunningNetTrack();
var
  ResultCode: Integer;
begin
  // Never pass /T on nettrack-backend.exe: if launched by an older updater,
  // /T kills the entire child process tree (including this installer itself!).
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM NetTrack.exe /F', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM nettrack-backend.exe /F', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(1200);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  CloseRunningNetTrack();
  Result := '';
end;

function InitializeUninstall(): Boolean;
begin
  CloseRunningNetTrack();
  Result := True;
end;
