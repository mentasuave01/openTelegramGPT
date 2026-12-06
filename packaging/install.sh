#!/bin/sh
set -eu
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }
bundle=$(CDPATH= cd -P "$(dirname "$0")" && pwd)
for file in VERSION BUN_VERSION SHA256SUMS-bun.txt LICENSE package.json bun.lock src/desktop.ts plugins/open-telegram-gpt/plugin.json; do
  [ -f "$bundle/$file" ] || fail "Missing $file. Extract the entire openTelegramGPT release ZIP before running the installer."
done
version=$(cat "$bundle/VERSION")
bun_version=$(cat "$bundle/BUN_VERSION")
valid_version() { printf '%s\n' "$1" | awk 'NR != 1 || !/^[0-9]+\.[0-9]+\.[0-9]+([-+][A-Za-z0-9.-]+)?$/ { invalid=1 } END { exit invalid }'; }
valid_version "$version" && valid_version "$bun_version" || fail "Invalid release version."

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) platform=darwin-aarch64 ;;
  Darwin-x86_64) platform=darwin-x64-baseline ;;
  Linux-x86_64) platform=linux-x64-baseline ;;
  Linux-aarch64|Linux-arm64) platform=linux-aarch64 ;;
  *) fail "This installer supports macOS and Linux on x64 or arm64." ;;
esac
case "$platform" in
  linux-*) getconf GNU_LIBC_VERSION >/dev/null 2>&1 || fail "This Linux release requires glibc." ;;
esac

data_dir=${XDG_DATA_HOME:-"$HOME/.local/share"}
case "$data_dir" in /*) ;; *) fail "XDG_DATA_HOME must be an absolute path." ;; esac
app_dir="$data_dir/openTelegramGPT"
runtime_name="bun-$bun_version-$platform"
runtime_dir="$app_dir/runtimes/$runtime_name"
release_dir="$app_dir/releases/$version"
for dir in "$app_dir" "$app_dir/runtimes" "$app_dir/releases" "$runtime_dir" "$release_dir"; do
  [ ! -L "$dir" ] || fail "Refusing to install through a symbolic link at $dir."
done
mkdir -p "$app_dir/runtimes" "$app_dir/releases"
stage=$(mktemp -d "$app_dir/.install.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
trap 'exit 1' HUP INT TERM

asset="bun-$platform.zip"
digest=$(awk -v name="$asset" '$2 == name { print $1 }' "$bundle/SHA256SUMS-bun.txt")
case "$digest" in ''|*[!0-9a-f]*) fail "Invalid checksum entry for $asset." ;; esac
[ "${#digest}" -eq 64 ] || fail "Missing SHA-256 checksum for $asset."
verify_archive() {
  if command -v sha256sum >/dev/null 2>&1; then
    record=$(sha256sum < "$1")
  else
    record=$(shasum -a 256 < "$1")
  fi
  [ "${record%% *}" = "$digest" ] || fail "Bun archive checksum failed. Check the release and retry."
}
# Publish a fully staged directory in one rename. A simultaneous install can
# win the race; the caller validates the resulting directory in either case.
publish() {
  if ! mv "$1" "$2/"; then
    [ -d "$2/${1##*/}" ] || fail "Could not install ${1##*/}."
  fi
}

command -v unzip >/dev/null 2>&1 || fail "Install unzip, then run this installer again."
runtime="$runtime_dir/bun"
if [ ! -e "$runtime_dir" ]; then
  command -v curl >/dev/null 2>&1 || fail "Install curl, then run this installer again."
  printf 'Downloading Bun %s for %s…\n' "$bun_version" "$platform"
  candidate="$stage/$runtime_name"
  mkdir "$candidate"
  curl -q --fail --location --proto '=https' --proto-redir '=https' --tlsv1.2 --silent --show-error --retry 2 \
    --output "$candidate/$asset" "https://github.com/oven-sh/bun/releases/download/bun-v$bun_version/$asset"
  verify_archive "$candidate/$asset"
  unzip -p "$candidate/$asset" "bun-$platform/bun" > "$candidate/bun"
  chmod 700 "$candidate/bun"
  publish "$candidate" "$app_dir/runtimes"
fi
[ -x "$runtime" ] && [ -f "$runtime_dir/$asset" ] || fail "Incomplete runtime at $runtime_dir. Move it aside and retry."
verify_archive "$runtime_dir/$asset"
unzip -p "$runtime_dir/$asset" "bun-$platform/bun" | cmp -s "$runtime" - ||
  fail "Installed Bun does not match its verified archive. Move $runtime_dir aside and retry."

if [ ! -e "$release_dir" ]; then
  candidate="$stage/$version"
  mkdir "$candidate"
  cp -R "$bundle/LICENSE" "$bundle/package.json" "$bundle/bun.lock" "$bundle/src" "$bundle/plugins" "$candidate/"
  printf 'Installing openTelegramGPT %s dependencies…\n' "$version"
  (cd "$candidate" && "$runtime" --no-env-file install --production --frozen-lockfile --ignore-scripts)
  printf '%s\n' "$version" > "$candidate/.installed-version"
  publish "$candidate" "$app_dir/releases"
fi
[ -f "$release_dir/.installed-version" ] && [ "$(cat "$release_dir/.installed-version")" = "$version" ] &&
  [ -f "$release_dir/src/desktop.ts" ] || fail "Unrecognized release at $release_dir. Move it aside and retry."

rm -rf "$stage"
trap - EXIT HUP INT TERM
cd "$release_dir"
exec "$runtime" --no-env-file "$release_dir/src/desktop.ts"
