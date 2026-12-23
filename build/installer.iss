; Installatieprogramma voor YeluStudio (Inno Setup 6, https://jrsoftware.org/isinfo.php).
; Installeert altijd voor de hele computer in C:\Program Files\YeluStudio.
;
; Bouwen (na `npm run build` en `electron-builder --win dir`):
;   ISCC.exe /DAppVersion=0.1.1 /DSourceDir=..\release\win-unpacked build\installer.iss
; Het resultaat komt in release\YeluStudio-Setup-<versie>.exe.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\release\win-unpacked"
#endif

[Setup]
AppId={{6E0C2B7A-3F4D-4C1B-9E25-8B1F4A7D2C90}
AppName=YeluStudio
AppVersion={#AppVersion}
AppVerName=YeluStudio {#AppVersion}
AppPublisher=YeluStudio
AppCopyright=© 2026 YeluStudio
DefaultDirName={autopf}\YeluStudio
DisableDirPage=yes
DefaultGroupName=YeluStudio
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\release
OutputBaseFilename=YeluStudio-Setup-{#AppVersion}
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\YeluStudio.exe
UninstallDisplayName=YeluStudio
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ChangesAssociations=yes
; draaiende processen sluit [Code] zelf af, ook die zonder venster
CloseApplications=no
RestartApplications=no

[Languages]
Name: "nl"; MessagesFile: "compiler:Languages\Dutch.isl"

[Tasks]
Name: "desktopicon"; Description: "Snelkoppeling op het bureaublad maken"; GroupDescription: "Extra:"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\YeluStudio"; Filename: "{app}\YeluStudio.exe"
Name: "{autodesktop}\YeluStudio"; Filename: "{app}\YeluStudio.exe"; Tasks: desktopicon

[Registry]
; .yelu-projecten openen met YeluStudio
Root: HKA; Subkey: "Software\Classes\.yelu"; ValueType: string; ValueName: ""; ValueData: "YeluStudio.Project"; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\YeluStudio.Project"; ValueType: string; ValueName: ""; ValueData: "YeluStudio-project"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Classes\YeluStudio.Project\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\YeluStudio.exe,0"
Root: HKA; Subkey: "Software\Classes\YeluStudio.Project\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\YeluStudio.exe"" ""%1"""

[Run]
Filename: "{app}\YeluStudio.exe"; Description: "YeluStudio nu starten"; Flags: nowait postinstall skipifsilent

[Code]
{ Alleen processen die uit onze eigen map draaien: YeluStudio, de beeldmotor en de tekst-AI. }
function AppProcesses(Action: String): Integer;
var
  Code: Integer;
  Dir: String;
begin
  Dir := ExpandConstant('{app}');
  StringChangeEx(Dir, '''', '''''', True);
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$p = @(Get-Process YeluStudio,yelu-engine,llama-server -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith(''' + Dir + '\'', ''OrdinalIgnoreCase'') }); ' + Action + '"',
    '', SW_HIDE, ewWaitUntilTerminated, Code) then
    Code := 0;
  Result := Code;
end;

{ 2 = er staat een venster open, 1 = er draait nog iets op de achtergrond, 0 = niets }
function Running: Integer;
begin
  Result := AppProcesses('if (@($p | Where-Object { $_.MainWindowHandle -ne 0 }).Count) { exit 2 } elseif ($p.Count) { exit 1 } else { exit 0 }');
end;

function CloseApp(Ask: Boolean): Boolean;
begin
  Result := True;
  { een open venster kan werk bevatten dat nog niet bewaard is: dat sluit de gebruiker zelf }
  while Ask and (Running = 2) do
    if MsgBox('YeluStudio staat nog open. Bewaar je werk, sluit YeluStudio en klik daarna op OK.', mbInformation, MB_OKCANCEL) <> IDOK then begin
      Result := False;
      Exit;
    end;
  if Running > 0 then
    AppProcesses('$p | Stop-Process -Force; $p | Wait-Process -Timeout 10 -ErrorAction SilentlyContinue; exit 0');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not CloseApp(not WizardSilent) then
    Result := 'YeluStudio staat nog open. Sluit het en start de installatie opnieuw.';
end;

function InitializeUninstall: Boolean;
begin
  Result := CloseApp(not UninstallSilent);
end;
