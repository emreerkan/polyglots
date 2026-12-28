# Install

One line installs polyglots and opens it. You need no administrator password,
and nothing else has to be there first. The setup then asks for your locale,
and installs the AI you choose.

You need a terminal for this one line only. After that, polyglots opens from a
shortcut, in your browser: see [The web interface](web.md). If you prefer to
work in the terminal, [the terminal app](interactive.md) does the same.

## Windows

1. Open the Start menu, type `PowerShell` and open it. Command Prompt works
   too.
2. Copy this line, paste it into that window with a right click, and press
   enter:

   ```
   powershell -ExecutionPolicy ByPass -c "irm https://ada.tools/polyglots/install.ps1 | iex"
   ```

3. After a few minutes, polyglots opens in your browser. Next time, open it from
   the Start menu.

## macOS

1. Press `⌘ space`, type `Terminal` and press enter.
2. Copy this line, paste it into that window with `⌘V`, and press enter:

   ```
   curl -fsSL https://ada.tools/polyglots/install.sh | sh
   ```

3. After about a minute, polyglots opens in your browser. Next time, press
   `⌘ space` and type `polyglots`.

It needs macOS 13.5 or later.

## Linux

Run this in a terminal:

```
curl -fsSL https://ada.tools/polyglots/install.sh | sh
```

It uses `wget` when there is no `curl`: `wget -qO- https://ada.tools/polyglots/install.sh | sh`.
On a desktop, polyglots then opens in your browser and is in your applications
menu. Over SSH, or without a desktop, the terminal app opens instead.

## The shortcut and the command

There are two ways to work with polyglots. They share your settings, your
glossary and your translation memory.

- **The shortcut** opens [the web interface](web.md) in your browser, with no
  terminal window. It is for a computer that only you use; the guide says
  [why](web.md#one-persons-computer).
- **The `polyglots` command** opens [the terminal app](interactive.md). It works
  in a terminal window that you open after the install; on Linux, after you sign
  out and in again. Every screen of the app has a command too: see the
  [command reference](https://ada.tools/polyglots/docs/commands/).

`polyglots serve --open` opens the web interface from a terminal, and is the way
to it after an install with npm.

The web interface keeps your files in a `polyglots` folder in your home folder.
The command starts in the folder you are in, and Fetch saves there.
[`fetchDir`](configuration.md) sets one folder for both.

## Update

polyglots says when a newer version is out. Wait until your runs have ended, and
run the line you installed it with again. It stops the web interface by itself; if
the terminal app is open, close it first. Then the new version opens. Your settings and data are not touched, and if a
download fails, the version you have keeps working.

## Remove

On macOS and Linux:

```
curl -fsSL https://ada.tools/polyglots/install.sh | sh -s -- --uninstall
```

On Windows:

```
powershell -ExecutionPolicy ByPass -c "& ([scriptblock]::Create((irm https://ada.tools/polyglots/install.ps1))) -Uninstall"
```

This removes the program, its shortcut and its command, and the start at sign-in
if you turned that on. It refuses while a run is going. Your settings, your
translation memory, your glossary and the `polyglots` folder with your files
stay. [Where your data lives](getting-started.md#where-your-data-lives) says
where they are, should you want to delete them too.

## What the installer does

You can read it before you run it:
[install.sh](https://ada.tools/polyglots/install.sh) and
[install.ps1](https://ada.tools/polyglots/install.ps1).

| | macOS and Linux | Windows |
|---|---|---|
| polyglots and its Node.js | `~/.local/lib/polyglots` | `%LOCALAPPDATA%\Programs\polyglots` |
| The command | `~/.local/bin/polyglots` | `polyglots.cmd` in the same folder |
| The shortcut | `~/Applications/polyglots.app`, or the applications menu on Linux | the Start menu |

- It downloads from nodejs.org and registry.npmjs.org, about 60 MB, and checks
  Node.js against a checksum written in the script.
- The Node.js is for polyglots alone. One that you have already is neither used
  nor changed.
- It adds the command's folder to your `PATH` when it is not there, and says so.
- It never uses `sudo`, and never replaces a `polyglots` command that it did not
  write.

A company computer can block scripts from the internet. Ask its administrator
then, or install with npm.

## With npm

If you have Node.js 24 or later, or want to look after it yourself, install
polyglots with npm instead:

```
npm install -g polyglots
```

Then run `polyglots serve --open` for [the web interface](web.md), or `polyglots`
for [the terminal app](interactive.md). To try the terminal app without
installing, run `npx polyglots`. The same `npm install` line updates it.

### Install Node.js

To see whether you have it, run `node --version` in a terminal. If it prints v24
or higher, you are ready.

**Windows.** In PowerShell:

```
winget install OpenJS.NodeJS.LTS
```

If `winget` is not found, download the Windows Installer (`.msi`) of the LTS
version from [nodejs.org](https://nodejs.org/en/download) and run it.

**macOS.** If you use [Homebrew](https://brew.sh), run:

```
brew install node
```

Otherwise download the macOS installer (`.pkg`) of the LTS version from
[nodejs.org](https://nodejs.org/en/download) and run it.

**Linux.** Follow [nodejs.org](https://nodejs.org/en/download). Your
distribution's own package may be older than version 24.

Then open a new terminal window, because the old one does not know the new
commands, and check both:

```
node --version
npm --version
```

### If Windows says "running scripts is disabled on this system"

Windows PowerShell blocks scripts by default, and npm starts `npm` and
`polyglots` with small scripts. Allow them for your Windows user:

```
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

Scripts on your computer can then run; scripts downloaded from the internet
still need a trusted signature. If you do not want to change this, use
Command Prompt instead of PowerShell: it does not have this limit.

### If `npm install -g` fails with `EACCES`

On macOS and Linux, npm may try to install into a system folder you cannot
write to. Do not use `sudo`. Give npm a folder of your own, then open a new
terminal window and install again. On macOS:

```
npm config set prefix ~/.local
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zprofile
```

On Linux, use `~/.profile` instead of `~/.zprofile`, and sign out and in
again.
