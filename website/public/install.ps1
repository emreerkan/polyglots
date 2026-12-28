# Installs polyglots on Windows, or updates it. In PowerShell or Command Prompt:
#
#   powershell -ExecutionPolicy ByPass -c "irm https://ada.tools/polyglots/install.ps1 | iex"
#
# To remove it (settings and data stay):
#
#   powershell -ExecutionPolicy ByPass -c "& ([scriptblock]::Create((irm https://ada.tools/polyglots/install.ps1))) -Uninstall"
#
# It needs no administrator. What it writes:
#   %LOCALAPPDATA%\Programs\polyglots   polyglots, a Node.js of its own, and
#                                       the command, polyglots.cmd
#   %USERPROFILE%\polyglots             an empty folder the shortcut starts in
#   a shortcut in the Start menu, and that first folder in your PATH
# It downloads from nodejs.org and registry.npmjs.org only.
#
# polyglots always gets its own Node.js, for the reasons in install.sh, which
# does the same on macOS and Linux.
#
# Source: https://github.com/emreerkan/polyglots, website/public/install.ps1
#
# For Windows PowerShell 5.1, which every Windows has. ASCII only: 5.1 reads a
# file without a byte order mark in the system's old code page.

param([switch]$Uninstall, [switch]$NoOpen)

function Install-Polyglots {
  param([switch]$Uninstall, [switch]$NoOpen)

  # Set in here and not above, so a person who pastes only the irm part into
  # an open PowerShell gets their own settings back.
  $ErrorActionPreference = 'Stop'
  # The progress bar makes downloads in 5.1 many times slower.
  $ProgressPreference = 'SilentlyContinue'

  # Moved by `npm run update-node-pin` in website/, never by hand.
  $NodeVersion = '24.24.0'
  $NodeSha256 = @{
    'win-arm64' = 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f'
    'win-x64'   = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
  }

  $Mark = 'Written by the polyglots installer'
  $Manual = 'https://ada.tools/polyglots/docs/install/#with-npm'
  $Root = Join-Path $env:LOCALAPPDATA 'Programs\polyglots'
  $Work = Join-Path $env:USERPROFILE 'polyglots'
  $Command = Join-Path $Root 'polyglots.cmd'
  $Shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'polyglots.lnk'
  $New = Join-Path $Root "new.$PID"

  # The user's own PATH as it is stored, with its %VARIABLES% unexpanded.
  # [Environment]::GetEnvironmentVariable would expand them, and writing that
  # back would freeze every one of them at today's value.
  function Get-UserPath {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
    if (-not $key) { return '' }
    try { [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames') } finally { $key.Close() }
  }
  function Set-UserPath([string]$value) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
    try { $key.SetValue('Path', $value, 'ExpandString') } finally { $key.Close() }
    # Setting any variable this way tells open programs to read them again, so
    # the next terminal window has the new PATH without signing out.
    [Environment]::SetEnvironmentVariable('POLYGLOTS_INSTALLER', '1', 'User')
    [Environment]::SetEnvironmentVariable('POLYGLOTS_INSTALLER', $null, 'User')
  }
  function Test-Entry([string]$path) { @($path -split ';' | Where-Object { $_.TrimEnd('\') -eq $Root }).Count -gt 0 }

  # Everything under this folder that runs is our node.exe: the app, the web
  # interface, or the tool server Antigravity keeps open. Windows locks the
  # files of all three.
  function Get-Open { @(Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith("$Root\", 'OrdinalIgnoreCase') }) }
  function Assert-Closed {
    $said = Stop-Web
    if ((Get-Open).Count -eq 0) { return }
    if ($said) { throw $said }
    throw 'polyglots is open, or Antigravity is using it. Close them and run the same line again.'
  }

  # Whether that version has the web interface: see has_web in install.sh.
  function Test-Web([string]$version) {
    if ($version -notmatch '^(\d{1,6})\.(\d{1,6})\.') { return $false }
    return ([int]$Matches[1] -gt 1) -or ([int]$Matches[1] -eq 1 -and [int]$Matches[2] -ge 16)
  }

  # The web interface has no window of its own that a person could close. Gives
  # why it did not stop, as while it has a run going.
  function Stop-Web {
    if (-not (Test-Path -LiteralPath $Command)) { return '' }
    $log = Join-Path $Root 'stop.log'
    try {
      if ((Invoke-Logged $log $Command @('--version')) -ne 0) { return '' }
      if (-not (Test-Web "$(Get-Content -LiteralPath $log -Encoding UTF8 -TotalCount 1)")) { return '' }
      if ((Invoke-Logged $log $Command @('serve', '--stop')) -ne 0) { return "$(Get-Content -LiteralPath $log -Encoding UTF8 -Raw)".Trim() }
      # It has let go of its port, and is gone a moment later.
      for ($i = 0; $i -lt 10 -and (Get-Open).Count -gt 0; $i++) { Start-Sleep -Milliseconds 500 }
      return ''
    } finally { Remove-Item -LiteralPath $log -Force -ErrorAction SilentlyContinue }
  }

  # Runs a program with its output in a file. 5.1 turns each line a program
  # writes to stderr into an error, which Stop would end the script on, and
  # which it writes to a file as "At line:1 char:5" and four lines more. As a
  # string it is the line alone. Node.js writes UTF-8, and 5.1 reads what the
  # console is set to; without a console there is nothing to set.
  function Invoke-Logged([string]$log, [string]$program, [string[]]$arguments) {
    $ErrorActionPreference = 'Continue'
    $encoding = $null
    try { $encoding = [Console]::OutputEncoding; [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { $encoding = $null }
    try {
      & $program @arguments 2>&1 | ForEach-Object { "$_" } | Set-Content -LiteralPath $log -Encoding UTF8
      return $LASTEXITCODE
    } finally {
      if ($encoding) { [Console]::OutputEncoding = $encoding }
    }
  }

  # Two renames, so a failure before them leaves the installed version as it
  # was, and one between them puts it back.
  function Switch-Folder([string]$name) {
    $target = Join-Path $Root $name
    $old = "$target.old"
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }
    if (Test-Path -LiteralPath $target) { Move-Item -LiteralPath $target -Destination $old }
    try {
      Move-Item -LiteralPath (Join-Path $New $name) -Destination $target
    } catch {
      if (Test-Path -LiteralPath $old) { Move-Item -LiteralPath $old -Destination $target }
      throw
    }
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue }
  }

  function Get-Target {
    # The machine's, from the registry: an x64 PowerShell on an ARM computer
    # reports x64 for itself.
    $cpu = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment').PROCESSOR_ARCHITECTURE
    switch ($cpu) {
      'AMD64' { 'win-x64' }
      'ARM64' { 'win-arm64' }
      default { throw "There is no Node.js for this processor ($cpu). See $Manual" }
    }
  }

  # Not Get-FileHash: under a Command Prompt that PowerShell 7 opened, 5.1
  # inherits the module path of 7 and does not find it.
  function Get-Sha256([string]$file) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($file)
    try { [BitConverter]::ToString($sha.ComputeHash($stream)) -replace '-' } finally { $stream.Dispose(); $sha.Dispose() }
  }

  function Install-Node {
    $installed = Join-Path $Root 'node'
    $exe = Join-Path $installed 'node.exe'
    if ((Test-Path -LiteralPath $exe) -and ((& $exe --version) -eq "v$NodeVersion")) { return $installed }
    $target = Get-Target
    $name = "node-v$NodeVersion-$target"
    $zip = Join-Path $New 'node.zip'
    Write-Host "Downloading Node.js $NodeVersion for polyglots..."
    try {
      Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/v$NodeVersion/$name.zip" -OutFile $zip
    } catch {
      throw "Node.js could not be downloaded. Check your connection and run the same line again. ($($_.Exception.Message))"
    }
    if ((Get-Sha256 $zip) -ne $NodeSha256[$target]) {
      throw 'The Node.js download is damaged. Run the same line again.'
    }
    # Windows has had tar since 2018, and Expand-Archive takes minutes for the
    # thousands of small files of npm.
    $folder = Join-Path $New 'node'
    $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
    if (Test-Path -LiteralPath $tar) {
      New-Item -ItemType Directory -Path $folder | Out-Null
      & $tar -xf $zip -C $folder --strip-components 1
      if ($LASTEXITCODE -ne 0) { throw 'Node.js could not be unpacked.' }
    } else {
      Expand-Archive -LiteralPath $zip -DestinationPath $New
      Move-Item -LiteralPath (Join-Path $New $name) -Destination $folder
    }
    Remove-Item -LiteralPath $zip
    return $folder
  }

  function Install-App([string]$node) {
    Write-Host 'Installing polyglots. This can take a few minutes...'
    $exe = Join-Path $node 'node.exe'
    $log = Join-Path $New 'npm.log'
    $package = if ($env:POLYGLOTS_PACKAGE) { $env:POLYGLOTS_PACKAGE } else { 'polyglots@latest' }
    $path = $env:Path
    $env:Path = "$node;$path"
    try {
      $code = Invoke-Logged $log $exe @((Join-Path $node 'node_modules\npm\bin\npm-cli.js'), 'install', '--global',
        '--prefix', (Join-Path $New 'app'), '--cache', (Join-Path $New 'cache'),
        '--no-audit', '--no-fund', '--no-update-notifier', '--loglevel=error', $package)
    } finally { $env:Path = $path }
    if ($code -ne 0) {
      Get-Content -LiteralPath $log -Encoding UTF8 -Tail 20 | ForEach-Object { Write-Host $_ }
      throw 'npm could not install polyglots (above). Run the same line again.'
    }
    $version = & $exe (Join-Path $New 'app\node_modules\polyglots\dist\bin.js') --version
    if ($LASTEXITCODE -ne 0) { throw 'The new version does not start.' }
    return "$version"
  }

  # Batch files, not PowerShell ones: Windows blocks those until a person
  # allows scripts, and npm's own command is one. The paths are relative to
  # the file, since a batch file is read in the console's old code page, where a
  # user name in other letters than that page's is not found.
  function Write-Command([bool]$web) {
    Set-Content -LiteralPath $Command -Encoding Ascii -Value @(
      '@echo off',
      "rem $Mark, which replaces it on an update.",
      '"%~dp0node\node.exe" "%~dp0app\node_modules\polyglots\dist\bin.js" %*')
    # For the web interface its window is a small one, and gone once that runs.
    # Only when it did not start is there a second one, to read why. That one
    # is started by its name in its folder: cmd takes a path with an & in it
    # apart, whatever quotes it has. And "if errorlevel 1" is not true for a
    # program that crashed, whose code is negative.
    $open = if ($web) { @(
      'if "%~1"=="again" goto again',
      'call "%~dp0polyglots.cmd" serve --open --background',
      'if "%errorlevel%"=="0" exit /b 0',
      'start "polyglots" /normal /d "%~dp0." cmd /c .\open.cmd again',
      'exit /b 1',
      ':again',
      'call "%~dp0polyglots.cmd" serve --open --background',
      'if "%errorlevel%"=="0" exit',
      'echo.',
      'echo polyglots did not start.',
      'pause',
      'exit') } else { @(
      'call "%~dp0polyglots.cmd"',
      'if "%errorlevel%"=="0" exit /b 0',
      'echo.',
      'echo polyglots stopped with an error.',
      'pause') }
    Set-Content -LiteralPath (Join-Path $Root 'open.cmd') -Encoding Ascii -Value (@('@echo off', "rem $Mark.", 'title polyglots') + $open)
    # Read by the app, to name this script when a newer version is out.
    Set-Content -LiteralPath (Join-Path $Root 'install.json') -Encoding Ascii -Value "{ `"installer`": `"ps1`", `"node`": `"$NodeVersion`" }"
  }

  # The shortcut starts in a folder of its own, because Fetch saves where
  # polyglots starts, and the user's folder would fill with .po files.
  function Write-Shortcut([bool]$web) {
    New-Item -ItemType Directory -Force -Path $Work | Out-Null
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Shortcut)
    if ((Test-Path -LiteralPath $Shortcut) -and -not $link.TargetPath.StartsWith("$Root\", 'OrdinalIgnoreCase')) {
      Write-Host "Left alone, since it is not from this installer: $Shortcut"
      return
    }
    $link.TargetPath = Join-Path $Root 'open.cmd'
    $link.WorkingDirectory = $Work
    # 7 is minimised, 1 as usual.
    $link.WindowStyle = if ($web) { 7 } else { 1 }
    $link.Description = 'Review and translate WordPress .po files'
    $icon = Join-Path $Root 'app\node_modules\polyglots\assets\polyglots.ico'
    if (Test-Path -LiteralPath $icon) { $link.IconLocation = "$icon,0" }
    $link.Save()
  }

  function Uninstall-Polyglots {
    if (-not (Test-Path -LiteralPath $Root)) { throw 'There is nothing to remove; this script has not installed polyglots here.' }
    Assert-Closed
    if (Test-Path -LiteralPath $Shortcut) {
      $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Shortcut)
      if ($link.TargetPath.StartsWith("$Root\", 'OrdinalIgnoreCase')) { Remove-Item -LiteralPath $Shortcut }
    }
    # "Start polyglots when I sign in" of its settings, which polyglots writes
    # itself. Only one that starts this copy: another can be from npm.
    $startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'polyglots.lnk'
    if (Test-Path -LiteralPath $startup) {
      $link = (New-Object -ComObject WScript.Shell).CreateShortcut($startup)
      if ($link.TargetPath.StartsWith("$Root\", 'OrdinalIgnoreCase')) { Remove-Item -LiteralPath $startup }
    }
    $path = Get-UserPath
    if (Test-Entry $path) { Set-UserPath (@($path -split ';' | Where-Object { $_.TrimEnd('\') -ne $Root }) -join ';') }
    $registered = Join-Path $env:USERPROFILE '.gemini\config\mcp_config.json'
    if ((Test-Path -LiteralPath $registered) -and (Get-Content -LiteralPath $registered -Raw) -match 'Programs[\\/]+polyglots[\\/]') {
      Write-Host 'Antigravity still lists the polyglots tools. Remove them with: agy mcp remove polyglots'
    }
    Remove-Item -LiteralPath $Root -Recurse -Force
    Write-Host 'polyglots is removed.'
    Write-Host "Still there: your files in $Work, your settings in $env:USERPROFILE\.config\polyglots, and your"
    Write-Host "translation memory, glossary and run history in $env:USERPROFILE\.local\share\polyglots."
  }

  if ($Uninstall) { Uninstall-Polyglots; return }

  # 5.1 on an older Windows 10 does not offer TLS 1.2 by itself.
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  Assert-Closed
  New-Item -ItemType Directory -Force -Path $Root | Out-Null
  # Beside the installed version, so putting the new one in place is a rename.
  New-Item -ItemType Directory -Path $New | Out-Null
  try {
    $node = Install-Node
    $version = Install-App $node
    # Again, since the downloads take a minute and somebody can have opened it
    # meanwhile. Nothing is replaced yet.
    Assert-Closed
    if ($node -ne (Join-Path $Root 'node')) { Switch-Folder 'node' }
    Switch-Folder 'app'
  } finally {
    Remove-Item -LiteralPath $New -Recurse -Force -ErrorAction SilentlyContinue
  }
  $web = Test-Web $version
  Write-Command $web
  Write-Shortcut $web
  $path = Get-UserPath
  if (-not (Test-Entry $path)) { Set-UserPath (@($path.TrimEnd(';'), $Root | Where-Object { $_ }) -join ';') }
  if (-not (Test-Entry $env:Path)) { $env:Path = "$env:Path;$Root" }

  & $Command --version | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'The command was written but does not start.' }
  Write-Host "polyglots $version is installed."
  Write-Host 'Open it from the Start menu, or with the command polyglots in a new terminal window.'
  $other = Get-Command polyglots -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($other -and $other.Source -and -not $other.Source.StartsWith("$Root\", 'OrdinalIgnoreCase')) {
    Write-Host "Another polyglots comes first on your PATH: $($other.Source)"
    Write-Host 'If it is from npm, remove it with: npm uninstall -g polyglots'
  }
  if (-not $NoOpen -and -not [Console]::IsInputRedirected -and -not [Console]::IsOutputRedirected) {
    Set-Location -LiteralPath $Work
    # The same that the shortcut opens, but not over ssh, where no browser is.
    if ($web -and -not $env:SSH_CONNECTION) {
      Write-Host 'Opening polyglots in your browser...'
      & $Command serve --open --background
    } else {
      & $Command
    }
  }
}

try {
  Install-Polyglots -Uninstall:$Uninstall -NoOpen:$NoOpen
} catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
  # A failure for whatever started this line. Only then: in a PowerShell the
  # person has open, exit would close their window with the message in it.
  if ([Environment]::CommandLine -match 'install\.ps1') { exit 1 }
}
