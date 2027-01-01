# The Windows half of installer-check.sh: the same promises, on a runner's own
# user, which is thrown away. Never run it on a computer you use.
param([Parameter(Mandatory)][string]$Package)
$ErrorActionPreference = 'Stop'

$script = Join-Path $PSScriptRoot '..\website\public\install.ps1' | Resolve-Path
$root = Join-Path $env:LOCALAPPDATA 'Programs\polyglots'
$bin = Join-Path $root 'polyglots.cmd'
$link = Join-Path ([Environment]::GetFolderPath('Programs')) 'polyglots.lnk'
$env:POLYGLOTS_PACKAGE = (Resolve-Path $Package).Path
$good = $env:POLYGLOTS_PACKAGE
$env:NO_UPDATE_NOTIFIER = '1'

function Fail([string]$why) { throw "FAIL: $why" }
# Served as the website may serve it, with a type that is not text, since that
# is up to a web server that nobody thinks of when they edit the script.
$server = Start-Process node -PassThru -WindowStyle Hidden -ArgumentList '-e', ('"' +
  "require('http').createServer((q,s)=>{s.writeHead(200,{'content-type':'application/octet-stream'});require('fs').createReadStream(process.argv[1]).pipe(s)}).listen(8123,'127.0.0.1')" + '"'), "`"$script`""
Start-Sleep 2

# Downloaded and run in a Windows PowerShell of its own, as people run it.
function Installer([string]$arguments = '-NoOpen') {
  $ErrorActionPreference = 'Continue'
  $out = & powershell.exe -NoProfile -ExecutionPolicy ByPass -Command "& ([scriptblock]::Create((irm http://127.0.0.1:8123/install.ps1))) $arguments" 2>&1 | Out-String
  [pscustomobject]@{ Code = $LASTEXITCODE; Out = $out }
}
# The same package under another version, since the shortcut goes by that.
function As-Version([string]$as) {
  $folder = Join-Path $env:TEMP "polyglots-$as"
  New-Item -ItemType Directory -Force $folder | Out-Null
  & "$env:SystemRoot\System32\tar.exe" -xzf $good -C $folder
  $json = Join-Path $folder 'package\package.json'
  # Without a byte order mark, which npm does not read.
  [IO.File]::WriteAllText($json, ([IO.File]::ReadAllText($json) -replace '(?m)^  "version": ".*",', "  `"version`": `"$as`","))
  # What the build says it is, which is what the command answers.
  [IO.File]::WriteAllText((Join-Path $folder 'package\dist\version.json'), "{`"version`":`"$as`",`"built`":1}")
  & "$env:SystemRoot\System32\tar.exe" -czf "$folder.tgz" -C $folder package
  "$folder.tgz"
}
function Get-Link([string]$path) { (New-Object -ComObject WScript.Shell).CreateShortcut($path) }
function UserPath { (Get-Item 'HKCU:\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames') }

# A PATH with a variable in it, which must come through unexpanded.
$before = '%USERPROFILE%\mine;C:\Tools'
Set-ItemProperty 'HKCU:\Environment' -Name Path -Value $before -Type ExpandString

'== installs'
$r = Installer
$r.Out
if ($r.Code -ne 0) { Fail 'it did not install' }
$version = (& $bin --version)
if ($r.Out -notmatch "polyglots $([regex]::Escape($version)) is installed") { Fail 'no version' }
# Opens a database, so the native module has loaded.
& $bin locale list | Out-Null
if ($LASTEXITCODE -ne 0) { Fail 'the database does not open' }
if (((& $bin doctor) -join "`n") -notmatch 'install\.ps1') { Fail 'doctor does not say how to update' }
if ((UserPath) -ne "$before;$root") { Fail "PATH is $(UserPath)" }
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
if ($shortcut.TargetPath -ne "$root\open.cmd") { Fail "the shortcut opens $($shortcut.TargetPath)" }
if ($shortcut.WorkingDirectory -ne "$env:USERPROFILE\polyglots") { Fail 'the shortcut starts elsewhere' }
if (-not (Test-Path ($shortcut.IconLocation -replace ',0$'))) { Fail 'no icon' }
if (Get-ChildItem $root -Filter 'new.*') { Fail 'it left temporary files' }

'== works where PowerShell blocks scripts, and in Command Prompt'
$restricted = & powershell.exe -NoProfile -ExecutionPolicy Restricted -Command "& '$bin' --version"
if ($restricted -ne $version) { Fail "restricted: $restricted" }
$prompt = & cmd.exe /d /c "`"$bin`" --version"
if ($prompt -ne $version) { Fail "cmd: $prompt" }

'== updates, without a second Node.js download'
'keep' | Set-Content "$env:USERPROFILE\polyglots\a.po"
& $bin config set defaultLocale de | Out-Null
$r = Installer
if ($r.Code -ne 0) { Fail $r.Out }
if ($r.Out -match 'Downloading Node.js') { Fail 'it downloaded Node.js again' }
if ((UserPath) -ne "$before;$root") { Fail "PATH is $(UserPath)" }
if ((& $bin config get defaultLocale) -ne 'de') { Fail 'the settings are gone' }

'== has a shortcut for the terminal app before 1.16.0, and for the web interface from then on'
$env:POLYGLOTS_PACKAGE = As-Version '1.15.9'
$r = Installer
if ($r.Code -ne 0) { Fail $r.Out }
if ((Get-Content "$root\open.cmd" -Raw) -match 'serve') { Fail 'the shortcut of 1.15.9 starts the web interface' }
if ((Get-Link $link).WindowStyle -ne 1) { Fail 'the window of 1.15.9 is a small one' }
$web = As-Version '1.16.0'
$env:POLYGLOTS_PACKAGE = $web
$r = Installer
if ($r.Code -ne 0) { Fail $r.Out }
if ((Get-Link $link).WindowStyle -ne 7) { Fail 'the window of 1.16.0 is not a small one' }

'== runs the web interface without a window'
# So that no browser opens.
$env:SSH_CONNECTION = 'x'
# Without -PassThru: Windows need not give a process for a shortcut.
Start-Process -FilePath $link
$health = $null
for ($i = 0; $i -lt 60 -and -not $health; $i++) {
  Start-Sleep 1
  try { $health = Invoke-RestMethod 'http://127.0.0.1:29118/api/health' -UserAgent 'ada-agent/1.0 (+ada.agency)' } catch { $health = $null }
}
if ($health.version -ne '1.16.0') { Fail "health: $health" }
function Windows-Of { @(Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object { $_.CommandLine -like '*open.cmd*' }) }
for ($i = 0; $i -lt 30 -and (Windows-Of).Count -gt 0; $i++) { Start-Sleep 1 }
if ((Windows-Of).Count -gt 0) { Fail 'the window of the shortcut stays' }
# A program with a console, seen or hidden, has a conhost of its own.
if (@(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($health.pid)" | Where-Object { $_.Name -in 'conhost.exe', 'OpenConsole.exe' }).Count -gt 0) { Fail 'the server has a console' }

'== starts with the sign-in when the settings say so'
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'polyglots.lnk'
& $bin serve --stop
if ($LASTEXITCODE -ne 0) { Fail 'it does not stop' }
$config = "$env:USERPROFILE\.config\polyglots\config.json"
$settings = Get-Content $config -Raw | ConvertFrom-Json
$settings | Add-Member -Force -NotePropertyName startAtSignIn -NotePropertyValue $true
[IO.File]::WriteAllText($config, ($settings | ConvertTo-Json -Depth 9))
& $bin serve --background
if ($LASTEXITCODE -ne 0) { Fail 'it does not start again' }
for ($i = 0; $i -lt 30 -and -not (Test-Path $startup); $i++) { Start-Sleep 1 }
if (-not (Test-Path $startup)) { Fail "no shortcut in the Startup folder: $(Get-Content "$env:USERPROFILE\.local\share\polyglots\serve\server.log" -Raw)" }
$item = Get-Link $startup
if ($item.TargetPath -ne "$root\node\node.exe" -or $item.Arguments -notmatch '" serve --background$') { Fail "it starts $($item.TargetPath) $($item.Arguments)" }

'== stops it for an update'
$r = Installer
if ($r.Code -ne 0) { Fail $r.Out }
Remove-Item Env:SSH_CONNECTION

'== keeps the old version when an update fails, or polyglots is open'
$env:POLYGLOTS_PACKAGE = 'C:\no-such-package.tgz'
$r = Installer
if ($r.Code -eq 0) { Fail 'a missing package installed' }
$env:POLYGLOTS_PACKAGE = $good
if ((& $bin --version) -ne '1.16.0') { Fail 'the old version is broken' }
$held = Start-Process "$root\node\node.exe" -ArgumentList '-e', 'setInterval(Number,1000)' -PassThru -WindowStyle Hidden
Start-Sleep 1
$r = Installer
Stop-Process $held -Force
if ($r.Code -eq 0 -or $r.Out -notmatch 'Close them') { Fail "with polyglots open: $($r.Out)" }
Start-Sleep 1

'== removes, and keeps files and settings'
$r = Installer '-Uninstall'
if ($r.Code -ne 0) { Fail $r.Out }
foreach ($gone in $root, $link, $startup) { if (Test-Path $gone) { Fail "still there: $gone" } }
if ((UserPath) -ne $before) { Fail "PATH is $(UserPath)" }
if ((Get-Content "$env:USERPROFILE\polyglots\a.po") -ne 'keep') { Fail 'the working folder is gone' }
if (-not (Test-Path "$env:USERPROFILE\.config\polyglots\config.json")) { Fail 'the settings are gone' }
if ((Installer '-Uninstall').Code -eq 0) { Fail 'removed twice' }

'== runs from the line on the website'
$env:POLYGLOTS_PACKAGE = 'C:\no-such-package.tgz'
& cmd.exe /d /c 'powershell -ExecutionPolicy ByPass -c "irm http://127.0.0.1:8123/install.ps1 | iex"' | Out-String | Set-Variable said
if ($LASTEXITCODE -ne 1) { Fail "the one line exits $LASTEXITCODE when it fails: $said" }
if ($said -notmatch 'npm could not install polyglots') { Fail "the one line said: $said" }
Stop-Process $server -Force
"ok: polyglots $version"
# Or the failure asked for just above becomes this script's own.
exit 0
