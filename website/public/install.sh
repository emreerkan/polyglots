#!/bin/sh
# Installs polyglots on macOS and Linux, or updates it:
#
#   curl -fsSL https://ada.tools/polyglots/install.sh | sh
#
# Options, after `| sh -s --`:
#   --no-open     do not open polyglots at the end
#   --uninstall   remove what this script installed; settings and data stay
#
# It never uses sudo. What it writes:
#   ~/.local/lib/polyglots   polyglots, and a Node.js of its own
#   ~/.local/bin/polyglots   the command
#   ~/polyglots              an empty folder the shortcut starts in
#   ~/Applications/polyglots.app, or a .desktop file on Linux
#   one line in your shell's profile, when ~/.local/bin is not on the PATH
# It downloads from nodejs.org and registry.npmjs.org only.
#
# polyglots always gets its own Node.js. One from nvm, fnm or Homebrew changes
# under it, and the command is gone or its database module no longer loads.
#
# Source: https://github.com/emreerkan/polyglots, website/public/install.sh

set -eu

# Moved by `npm run update-node-pin` in website/, never by hand. install.ps1
# has the same version, and a test compares the two.
NODE_VERSION=24.24.0
node_sha256() {
  case "$1" in
    darwin-arm64) echo a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
    darwin-x64) echo 584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
    linux-arm64) echo b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 ;;
    linux-x64) echo dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
    linux-x64-musl) echo d1925d6e631a2182b4982b0fd694e4e8a5aedee3dae26c82d5f47b13acc616b6 ;;
  esac
}

# In every file this script writes and may replace or remove later. A file
# without it is somebody else's.
MARK='Written by the polyglots installer'
MANUAL='https://ada.tools/polyglots/docs/install/#with-npm'

failed='polyglots was not installed'

say() { printf '%s\n' "$*"; }
die() {
  printf '%s: %s\n' "$failed" "$*" >&2
  exit 1
}
has() { command -v "$1" >/dev/null 2>&1; }
ours() { [ -f "$1" ] && [ ! -L "$1" ] && grep -q "$MARK" "$1"; }
# For a path inside single quotes in a script this one writes.
quoted() { printf '%s' "$1" | sed "s/'/'\\\\''/g"; }

fetch() { # url file
  if has curl; then
    curl -fsSL --proto '=https' --retry 3 -o "$2" "$1"
  elif has wget; then
    wget -q -O "$2" "$1"
  else
    die 'curl or wget is needed.'
  fi
}

sha256() {
  if has sha256sum; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif has shasum; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  elif has openssl; then
    openssl dgst -sha256 "$1" | sed 's/.* //'
  else
    die 'sha256sum, shasum or openssl is needed to check the download.'
  fi
}

system() {
  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) die "this script is for macOS and Linux. See $MANUAL" ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) cpu=arm64 ;;
    x86_64 | amd64) cpu=x64 ;;
    *) die "there is no Node.js for this processor ($(uname -m)). See $MANUAL" ;;
  esac
  # A terminal opened with Rosetta says x86_64 on Apple silicon.
  if [ "$os" = darwin ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then cpu=arm64; fi
  target="$os-$cpu"
  if [ "$os" = linux ] && [ -n "$(find /lib -maxdepth 1 -name 'ld-musl-*' 2>/dev/null)" ]; then target="$target-musl"; fi
  [ -n "$(node_sha256 "$target")" ] || die "nodejs.org has no Node.js for $target. See $MANUAL"
}

# The app and the command, not the tool server an agent keeps open for days:
# that one has loaded what it needs, and the files under it may change.
running() {
  # A pattern to pgrep, and the name of a home folder can have a $ or a (.
  has pgrep && pgrep -f "$(printf '%s' "$ROOT" | sed 's/[][\.*^$+?(){}|]/\\&/g')/app/lib/node_modules/polyglots/dist/(bin|cli)\.js" >/dev/null 2>&1
}

# Whether that version has the web interface. This script is live as soon as
# the website is, and installs whatever npm has, which can be a version before
# or one that somebody asked for by POLYGLOTS_PACKAGE.
has_web() { # version
  major="${1%%.*}"
  minor="${1#*.}"
  minor="${minor%%.*}"
  case "$major$minor" in '' | *[!0-9]*) return 1 ;; esac
  [ "$major" -gt 1 ] || { [ "$major" -eq 1 ] && [ "$minor" -ge 16 ]; }
}

# The web interface has no window of its own that a person could close. It
# refuses while it has a run going, and says so.
refused='it is open. Close it and run the same line again.'
stop_web() {
  ours "$BIN" || return 0
  has_web "$("$BIN" --version 2>/dev/null || true)" || return 0
  if said="$("$BIN" serve --stop 2>&1)"; then
    # It has let go of its port, and is gone a moment later.
    tries=0
    while running && [ "$tries" -lt 5 ]; do
      sleep 1
      tries=$((tries + 1))
    done
  else
    refused="$said"
  fi
}

# Puts NEW/<name> in place of ROOT/<name>. Two renames, so a failure before
# this line leaves the installed version as it was.
swap() {
  rm -rf "${ROOT:?}/$1.old"
  if [ -d "$ROOT/$1" ]; then mv "$ROOT/$1" "$ROOT/$1.old"; fi
  mv "$NEW/$1" "$ROOT/$1"
  rm -rf "${ROOT:?}/$1.old"
}

install_node() {
  if [ -x "$ROOT/node/bin/node" ] && [ "$("$ROOT/node/bin/node" --version 2>/dev/null)" = "v$NODE_VERSION" ]; then
    node_dir="$ROOT/node"
    return
  fi
  name="node-v$NODE_VERSION-$target"
  say "Downloading Node.js $NODE_VERSION for polyglots..."
  fetch "https://nodejs.org/dist/v$NODE_VERSION/$name.tar.gz" "$NEW/node.tar.gz" || die 'Node.js could not be downloaded. Check your connection and run the same line again.'
  [ "$(sha256 "$NEW/node.tar.gz")" = "$(node_sha256 "$target")" ] || die 'the Node.js download is damaged. Run the same line again.'
  mkdir "$NEW/node"
  tar -xzf "$NEW/node.tar.gz" -C "$NEW/node" --strip-components 1
  rm "$NEW/node.tar.gz"
  node_dir="$NEW/node"
  "$node_dir/bin/node" --version >/dev/null 2>&1 || die "Node.js $NODE_VERSION does not run on this system; it may be too old. See $MANUAL"
}

install_app() {
  say 'Installing polyglots...'
  # Its own cache: ~/.npm is owned by root on machines where npm once ran
  # with sudo, and every install from it then fails with EACCES.
  PATH="$node_dir/bin:$PATH" "$node_dir/bin/npm" install --global --prefix "$NEW/app" --cache "$NEW/cache" \
    --no-audit --no-fund --no-update-notifier --loglevel=error "${POLYGLOTS_PACKAGE:-polyglots@latest}" >"$NEW/npm.log" 2>&1 || {
    tail -n 20 "$NEW/npm.log" >&2
    die 'npm could not install it (above). Run the same line again.'
  }
  version="$("$node_dir/bin/node" "$NEW/app/lib/node_modules/polyglots/dist/bin.js" --version)" || die 'the new version does not start.'
}

write_command() {
  mkdir -p "$(dirname "$BIN")"
  {
    say '#!/bin/sh'
    say "# $MARK, which replaces it on an update."
    say "exec '$(quoted "$ROOT")/node/bin/node' '$(quoted "$ROOT")/app/lib/node_modules/polyglots/dist/bin.js' \"\$@\""
  } >"$BIN.new"
  chmod 755 "$BIN.new"
  mv "$BIN.new" "$BIN"
  # Read by the app, to name this script when a newer version is out.
  say "{ \"installer\": \"sh\", \"node\": \"$NODE_VERSION\" }" >"$ROOT/install.json"
}

# What the shortcut runs. A shortcut has no folder of its own, and Fetch saves
# where polyglots starts: without this the home folder would fill with .po
# files. In a terminal window, but for the web interface on Linux, whose
# shortcut opens none: there a failure is a notification, or a text.
write_shortcut() {
  # The person's translations, for them alone. One that is there stays as it is.
  (umask 077 && mkdir -p "$WORK")
  web=
  if has_web "$version"; then web=' serve --open --background'; fi
  {
    say '#!/bin/sh'
    say "# $MARK."
    say "cd '$(quoted "$WORK")' 2>/dev/null || cd"
    if [ -n "$web" ] && [ "$os" = linux ]; then
      say "said=\"\$('$(quoted "$BIN")'$web 2>&1)\" && exit"
      # Not every desktop has it. A text file opens on all of them, and the
      # last line is for the log of the session.
      say "notify-send 'polyglots did not start' \"\$said\" 2>/dev/null && exit 1"
      say "printf 'polyglots did not start.\\n\\n%s\\n' \"\$said\" >'$(quoted "$ROOT")/not-started.txt'"
      say "xdg-open '$(quoted "$ROOT")/not-started.txt' 2>/dev/null && exit 1"
      say "printf 'polyglots did not start: %s\\n' \"\$said\" >&2"
      say 'exit 1'
    else
      say "'$(quoted "$BIN")'$web && exit"
      say "printf '\\npolyglots stopped with an error. Press enter to close this window. '"
      say 'read -r _'
    fi
  } >"$ROOT/open.command"
  chmod 755 "$ROOT/open.command"
  if [ "$os" = darwin ]; then
    write_mac_app
  elif [ -n "${XDG_CURRENT_DESKTOP:-}${WAYLAND_DISPLAY:-}${DISPLAY:-}" ]; then
    write_desktop_file
  fi
}

ICONS_IN=app/lib/node_modules/polyglots/assets

# A folder with a script in it. Written here rather than downloaded, so it has
# no quarantine mark and macOS opens it without a signature.
write_mac_app() {
  if [ -e "$MAC_APP" ] && ! ours "$MAC_APP/Contents/MacOS/polyglots"; then
    say "Left alone, since it is not from this installer: $MAC_APP"
    return
  fi
  rm -rf "$MAC_APP"
  mkdir -p "$MAC_APP/Contents/MacOS" "$MAC_APP/Contents/Resources"
  # LSArchitecturePriority, or macOS asks for Rosetta: a script names no
  # processor, and an app without one is taken for an Intel app.
  cat >"$MAC_APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>polyglots</string>
  <key>CFBundleIdentifier</key><string>tools.ada.polyglots</string>
  <key>CFBundleExecutable</key><string>polyglots</string>
  <key>CFBundleIconFile</key><string>polyglots</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1</string>
  <key>LSArchitecturePriority</key><array><string>arm64</string><string>x86_64</string></array>
  <key>LSUIElement</key><true/>
</dict>
</plist>
PLIST
  {
    say '#!/bin/sh'
    say "# $MARK."
    # The web interface needs no terminal, unless there is something to say.
    if [ -n "$web" ]; then say "'$(quoted "$BIN")'$web >/dev/null 2>&1 && exit"; fi
    say "exec /usr/bin/open -a Terminal '$(quoted "$ROOT")/open.command'"
  } >"$MAC_APP/Contents/MacOS/polyglots"
  chmod 755 "$MAC_APP/Contents/MacOS/polyglots"
  if [ -f "$ROOT/$ICONS_IN/polyglots.icns" ]; then cp "$ROOT/$ICONS_IN/polyglots.icns" "$MAC_APP/Contents/Resources/"; fi
}

write_desktop_file() {
  if [ -e "$DESKTOP" ] && ! ours "$DESKTOP"; then
    say "Left alone, since it is not from this installer: $DESKTOP"
    return
  fi
  mkdir -p "$(dirname "$DESKTOP")"
  # Exec is read with quoting rules of its own: in double quotes, these four
  # are escaped, and a percent sign is doubled.
  command="$(printf '%s' "$ROOT/open.command" | sed -e 's/[\\"`$]/\\\\&/g' -e 's/%/%%/g')"
  {
    say '[Desktop Entry]'
    say "# $MARK."
    say 'Type=Application'
    say 'Name=polyglots'
    say 'Comment=Review and translate WordPress .po files'
    say "Exec=\"$command\""
    if [ -n "$web" ]; then say 'Terminal=false'; else say 'Terminal=true'; fi
    say 'Categories=Development;Translation;'
    if [ -f "$ROOT/$ICONS_IN/polyglots.png" ]; then say "Icon=$ROOT/$ICONS_IN/polyglots.png"; fi
  } >"$DESKTOP"
}

# The file the person's shell reads at sign-in, which a new terminal window on
# macOS counts as. Bash reads the first of its three that exists, so a new
# .bash_profile would switch an existing .profile off.
profile_file() {
  case "${SHELL:-}" in
    */zsh) echo "${ZDOTDIR:-$HOME}/.zprofile" ;;
    */bash)
      for f in "$HOME/.bash_profile" "$HOME/.bash_login"; do
        if [ -f "$f" ]; then
          echo "$f"
          return
        fi
      done
      echo "$HOME/.profile"
      ;;
    */fish) ;;
    *) echo "$HOME/.profile" ;;
  esac
}

add_to_path() {
  case ":$PATH:" in *":$HOME/.local/bin:"*) return ;; esac
  profile="$(profile_file)"
  if [ -z "$profile" ]; then
    say 'To use the polyglots command in fish, run: fish_add_path ~/.local/bin'
    return
  fi
  if ! { [ -f "$profile" ] && grep -q "$MARK" "$profile"; }; then
    # shellcheck disable=SC2016 # $HOME and $PATH are for that shell to expand
    printf '\nexport PATH="$HOME/.local/bin:$PATH" # %s\n' "$MARK" >>"$profile"
    say "Added ~/.local/bin to your PATH in $profile."
  fi
  if [ "$os" = darwin ]; then
    say 'The polyglots command works in a new terminal window.'
  else
    say 'The polyglots command works after you sign out and in again.'
  fi
}

check_command_is_free() {
  if [ ! -e "$BIN" ] && [ ! -L "$BIN" ]; then return; fi
  if ours "$BIN"; then return; fi
  case "$(readlink "$BIN" 2>/dev/null || true)" in
    *node_modules/polyglots/*) die "polyglots is installed with npm already. Remove that one with 'npm uninstall -g polyglots', then run the same line again." ;;
  esac
  die "there is another file at $BIN. Move it away, then run the same line again."
}

warn_about_another() {
  other="$(command -v polyglots 2>/dev/null || true)"
  if [ -n "$other" ] && [ "$other" != "$BIN" ]; then
    say "Another polyglots comes first on your PATH: $other"
    say "Remove it, or start this one from its shortcut or as $BIN"
  fi
}

# "Start polyglots when I sign in" of its settings, which polyglots writes
# itself. Only one that starts this copy: another can be from npm.
remove_login_item() {
  for item in "$HOME/Library/LaunchAgents/tools.ada.polyglots.serve.plist" \
    "${XDG_CONFIG_HOME:-$HOME/.config}/autostart/polyglots-serve.desktop"; do
    if [ -f "$item" ] && [ ! -L "$item" ] && grep -q 'Written by polyglots' "$item" && grep -qF '/.local/lib/polyglots/app/' "$item"; then rm "$item"; fi
  done
}

uninstall() {
  stop_web
  if running; then die "$refused"; fi
  remove_login_item
  if ours "$BIN"; then rm "$BIN"; fi
  if ours "$MAC_APP/Contents/MacOS/polyglots"; then rm -rf "$MAC_APP"; fi
  if ours "$DESKTOP"; then rm "$DESKTOP"; fi
  profile="$(profile_file)"
  if [ -n "$profile" ] && [ -f "$profile" ] && grep -q "$MARK" "$profile"; then
    # Written through the file, not over it: it may be a link into a folder
    # of dotfiles. The empty line before ours goes with it.
    awk -v mark="$MARK" '
      index($0, mark) { held = 0; next }
      held { print ""; held = 0 }
      $0 == "" { held = 1; next }
      { print }
      END { if (held) print "" }' "$profile" >"$ROOT/profile.new"
    cat "$ROOT/profile.new" >"$profile"
  fi
  registered="$HOME/.gemini/config/mcp_config.json"
  if [ -f "$registered" ] && grep -qF "$ROOT/" "$registered"; then
    say 'Antigravity still lists the polyglots tools. Remove them with: agy mcp remove polyglots'
  fi
  rm -rf "${ROOT:?}"
  say 'polyglots is removed.'
  say "Still there: your files in $WORK, your settings in ~/.config/polyglots, and your translation"
  say 'memory, glossary and run history in ~/.local/share/polyglots.'
}

main() {
  open=yes
  action=install
  for arg in "$@"; do
    case "$arg" in
      --no-open) open=no ;;
      --uninstall)
        action=uninstall
        failed='polyglots was not removed'
        ;;
      *) die "unknown option $arg. There are --no-open and --uninstall." ;;
    esac
  done
  [ -n "${HOME:-}" ] && [ -d "$HOME" ] || die 'HOME is not set to a folder.'
  # With sudo, HOME is often still the person's, and everything written there
  # would belong to root.
  if [ "$(id -u)" = 0 ] && [ -n "${SUDO_USER:-}" ]; then die 'run it without sudo.'; fi

  ROOT="$HOME/.local/lib/polyglots"
  BIN="$HOME/.local/bin/polyglots"
  WORK="$HOME/polyglots"
  MAC_APP="$HOME/Applications/polyglots.app"
  DESKTOP="${XDG_DATA_HOME:-$HOME/.local/share}/applications/polyglots.desktop"

  if [ "$action" = uninstall ]; then
    [ -d "$ROOT" ] || die 'there is nothing to remove; this script has not installed it here.'
    uninstall
    return
  fi

  system
  check_command_is_free
  stop_web
  if running; then die "$refused"; fi
  mkdir -p "$ROOT"
  # Beside the installed version, so putting the new one in place is a rename.
  NEW="$ROOT/new.$$"
  mkdir "$NEW"
  trap 'rm -rf "$NEW"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  install_node
  install_app
  # Again, since the downloads take a minute and somebody can have opened it
  # meanwhile. Nothing is replaced yet.
  stop_web
  if running; then die "$refused"; fi
  # The Node.js first: the installed version runs on a newer one of the same
  # line, and the new version may need it.
  if [ "$node_dir" != "$ROOT/node" ]; then swap node; fi
  swap app
  write_command
  write_shortcut
  add_to_path
  "$BIN" --version >/dev/null || die 'the command was written but does not start.'
  say "polyglots $version is installed."
  if [ "$os" = darwin ]; then say 'Open it from Applications in your home folder, or with Spotlight.'; fi
  warn_about_another
  # Piped into sh, standard input is this script, so the app is given the
  # terminal itself.
  if [ "$open" = yes ] && [ -t 1 ] && (: </dev/tty) 2>/dev/null; then
    rm -rf "$NEW"
    trap - EXIT
    cd "$WORK"
    # The same that the shortcut opens, where there is a screen for it.
    if [ -n "$web" ] && [ -z "${SSH_CONNECTION:-}" ] && { [ "$os" = darwin ] || [ -n "${WAYLAND_DISPLAY:-}${DISPLAY:-}" ]; }; then
      say 'Opening polyglots in your browser...'
      exec "$BIN" serve --open --background </dev/tty
    fi
    exec "$BIN" </dev/tty
  fi
}

# Last, so a download that was cut off defines functions and runs nothing.
main "$@"
