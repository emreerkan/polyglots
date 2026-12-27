#!/bin/sh
# Run by the installer job in ci.yml on macOS and Linux, and by hand:
#
#   .github/installer-check.sh path/to/polyglots-x.y.z.tgz
#
# Installs the packed polyglots for real with website/public/install.sh, in a
# home folder of its own, then updates it, breaks an update, and removes it.
set -eu

package="$1"
script="$(cd "$(dirname "$0")/.." && pwd)/website/public/install.sh"
# A space and a quote: both appear in real home folders' paths, and both end
# up inside scripts the installer writes.
base="$(mktemp -d)"
home="$base/it's a home"
mkdir "$home"
trap 'rm -rf "$base"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}
# As a new terminal would run it: nothing of this machine's Node.js or npm.
# Piped, since that is how people run it.
installer() {
  # shellcheck disable=SC2002 # the pipe is the point
  cat "$script" | env -i HOME="$home" SHELL="${shell:-/bin/bash}" PATH=/usr/bin:/bin:/usr/sbin:/sbin \
    DISPLAY=:0 POLYGLOTS_PACKAGE="${1:-$package}" sh -s -- --no-open ${2:+"$2"} 2>&1
}
run() { env -i HOME="$home" PATH=/usr/bin:/bin NO_UPDATE_NOTIFIER=1 "$@"; }
root="$home/.local/lib/polyglots"
bin="$home/.local/bin/polyglots"
version="$(tar -xzOf "$package" package/package.json | sed -n 's/^  "version": "\(.*\)",/\1/p')"

echo '== refuses a command it did not write'
mkdir -p "$home/.local/bin"
echo 'mine' >"$bin"
if out="$(installer)"; then fail 'installed over it'; fi
echo "$out" | grep -q 'another file at' || fail "$out"
[ "$(cat "$bin")" = mine ] || fail 'the file was changed'
rm "$bin"
ln -s ../lib/node_modules/polyglots/dist/bin.js "$bin"
if out="$(installer)"; then fail 'installed over npm'\''s'; fi
echo "$out" | grep -q 'npm uninstall -g polyglots' || fail "$out"
rm "$bin"

echo '== installs'
printf 'export MINE=1\n' >"$home/.profile"
out="$(installer)" || fail "$out"
echo "$out" | grep -q "polyglots $version is installed" || fail "$out"
[ "$(run "$bin" --version)" = "$version" ] || fail 'the command does not run'
# Opens a database, so the native module has loaded.
run "$bin" locale list >/dev/null || fail 'the database does not open'
[ -d "$home/polyglots" ] || fail 'no working folder'
# doctor exits 1 here, since there is no agent. Its last line is what counts.
run "$bin" doctor 2>&1 | grep -q 'install.sh | sh' || fail 'doctor does not say how to update'
[ "$(grep -c 'polyglots installer' "$home/.profile")" = 1 ] || fail 'the PATH line is missing'
[ ! -e "$home/.npm" ] || fail 'it wrote to ~/.npm'
[ -z "$(find "$root" -maxdepth 1 -name 'new.*' -o -maxdepth 1 -name '*.old')" ] || fail 'it left temporary files'
case "$(uname -s)" in
  Darwin) shortcut="$home/Applications/polyglots.app/Contents/MacOS/polyglots" ;;
  *) shortcut="$home/.local/share/applications/polyglots.desktop" ;;
esac
[ -f "$shortcut" ] || fail 'no shortcut'
if command -v desktop-file-validate >/dev/null 2>&1 && [ "$(uname -s)" = Linux ]; then desktop-file-validate "$shortcut" || fail 'the .desktop file is not valid'; fi

echo '== updates, without a second Node.js download'
echo keep >"$home/polyglots/a.po"
mkdir -p "$home/.config/polyglots"
echo '{"defaultLocale":"de"}' >"$home/.config/polyglots/config.json"
out="$(installer)" || fail "$out"
if echo "$out" | grep -q 'Downloading Node.js'; then fail 'it downloaded Node.js again'; fi
[ "$(grep -c 'polyglots installer' "$home/.profile")" = 1 ] || fail 'the PATH line is there twice'
[ "$(run "$bin" config get defaultLocale)" = de ] || fail 'the settings are gone'

echo '== keeps the old version when an update fails'
if out="$(installer "$base/no-such-package.tgz")"; then fail 'a missing package installed'; fi
[ "$(run "$bin" --version)" = "$version" ] || fail 'the old version is broken'
[ -z "$(find "$root" -maxdepth 1 -name 'new.*')" ] || fail 'it left temporary files'

echo '== removes, and keeps files and settings'
out="$(installer "$package" --uninstall)" || fail "$out"
for gone in "$root" "$bin" "$shortcut"; do [ ! -e "$gone" ] || fail "still there: $gone"; done
[ "$(cat "$home/.profile")" = 'export MINE=1' ] || fail 'the profile is not as it was'
[ "$(cat "$home/polyglots/a.po")" = keep ] || fail 'the working folder is gone'
[ -f "$home/.config/polyglots/config.json" ] || fail 'the settings are gone'
if out="$(installer "$package" --uninstall)"; then fail 'removed twice'; fi

echo '== a download cut short runs nothing'
head -c 9000 "$script" | env -i HOME="$home" PATH=/usr/bin:/bin sh >/dev/null 2>&1 || true
[ ! -e "$root" ] || fail 'half the script installed something'

echo "ok: polyglots $version"
