#!/bin/sh
# Run by the installer job in ci.yml on macOS and Linux, and by hand:
#
#   .github/installer-check.sh path/to/polyglots-x.y.z.tgz
#
# Installs the packed polyglots for real with website/public/install.sh, in a
# home folder of its own, then updates it, breaks an update, and removes it.
set -eu

package="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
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
# The same package under another version, since the shortcut goes by that.
as_version() {
  mkdir "$base/$1"
  tar -xzf "$package" -C "$base/$1"
  sed "s/^  \"version\": \".*\",/  \"version\": \"$1\",/" "$base/$1/package/package.json" >"$base/$1/package.json"
  mv "$base/$1/package.json" "$base/$1/package/package.json"
  # What the build says it is, which is what the command answers.
  echo "{\"version\":\"$1\",\"built\":1}" >"$base/$1/package/dist/version.json"
  tar -czf "$base/$1.tgz" -C "$base/$1" package
}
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
echo "$out" | grep -Eq "polyglots $version(\+[0-9]+)? is installed" || fail "$out"
# A package made from a checkout has the commits since the release as well.
built="$(run "$bin" --version)"
[ "${built%%+*}" = "$version" ] || fail 'the command does not run'
# Opens a database, so the native module has loaded.
run "$bin" locale list >/dev/null || fail 'the database does not open'
[ -d "$home/polyglots" ] || fail 'no working folder'
case "$(ls -ld "$home/polyglots")" in drwx------*) ;; *) fail 'others can read the working folder' ;; esac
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

echo '== has a shortcut for the terminal app before 1.16.0, and for the web interface from then on'
case "$(uname -s)" in
  Darwin) login="$home/Library/LaunchAgents/tools.ada.polyglots.serve.plist" ;;
  *) login="$home/.config/autostart/polyglots-serve.desktop" ;;
esac
as_version 1.15.9
as_version 1.16.0
out="$(installer "$base/1.15.9.tgz")" || fail "$out"
if grep -q 'serve' "$root/open.command" "$shortcut"; then fail 'the shortcut of 1.15.9 starts the web interface'; fi
out="$(installer "$base/1.16.0.tgz")" || fail "$out"
grep -q 'serve --open --background' "$root/open.command" || fail 'the shortcut of 1.16.0 does not start the web interface'
for written in "$root/open.command" "$home/Applications/polyglots.app/Contents/MacOS/polyglots"; do
  [ ! -f "$written" ] || sh -n "$written" || fail "not a script: $written"
done
if [ "$(uname -s)" = Linux ]; then
  grep -q '^Terminal=false$' "$shortcut" || fail 'the shortcut opens a terminal'
  if command -v desktop-file-validate >/dev/null 2>&1; then desktop-file-validate "$shortcut" || fail 'the .desktop file is not valid'; fi
fi

# SSH_CONNECTION, so that no browser opens. The usual port only in CI: on a
# computer that somebody uses, their own web interface can be there.
screenless() { run env SSH_CONNECTION=x "$@"; }
port=29417
[ -z "${CI:-}" ] || port=29118
echo "== runs the web interface without a terminal, on port $port"
if [ -n "${CI:-}" ]; then
  if [ "$(uname -s)" = Darwin ]; then screenless "$shortcut"; else screenless "$root/open.command"; fi || fail 'the shortcut failed'
else
  screenless "$bin" serve --open --background --port "$port" || fail 'it does not start'
fi
health="$(curl -fsS -A 'ada-agent/1.0 (+ada.agency)' "http://127.0.0.1:$port/api/health")" || fail 'no answer'
echo "$health" | grep -q '"version":"1.16.0"' || fail "$health"
run "$bin" doctor 2>&1 | grep -q "running at http://127.0.0.1:$port/" || fail 'doctor does not find it'
if [ -n "${CI:-}" ]; then
  echo '== stops it for an update'
  out="$(installer "$base/1.16.0.tgz")" || fail "$out"
else
  run "$bin" serve --stop --port "$port" || fail 'it does not stop'
fi
if curl -fs -A 'ada-agent/1.0 (+ada.agency)' "http://127.0.0.1:$port/api/health"; then fail 'it still runs'; fi

echo '== keeps the old version when an update fails'
if out="$(installer "$base/no-such-package.tgz")"; then fail 'a missing package installed'; fi
[ "$(run "$bin" --version)" = 1.16.0 ] || fail 'the old version is broken'
[ -z "$(find "$root" -maxdepth 1 -name 'new.*')" ] || fail 'it left temporary files'

echo '== removes, and keeps files and settings'
# As its settings write it. One that starts another copy is not this one's.
mkdir -p "$(dirname "$login")"
echo "Written by polyglots, $root/app/" >"$login"
out="$(installer "$package" --uninstall)" || fail "$out"
for gone in "$root" "$bin" "$shortcut" "$login"; do [ ! -e "$gone" ] || fail "still there: $gone"; done
[ "$(cat "$home/.profile")" = 'export MINE=1' ] || fail 'the profile is not as it was'
[ "$(cat "$home/polyglots/a.po")" = keep ] || fail 'the working folder is gone'
[ -f "$home/.config/polyglots/config.json" ] || fail 'the settings are gone'
if out="$(installer "$package" --uninstall)"; then fail 'removed twice'; fi

echo '== a download cut short runs nothing'
head -c 9000 "$script" | env -i HOME="$home" PATH=/usr/bin:/bin sh >/dev/null 2>&1 || true
[ ! -e "$root" ] || fail 'half the script installed something'

echo "ok: polyglots $version"
