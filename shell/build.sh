#!/usr/bin/env bash
# Builds the GR Mod shell.
#
#   ./build.sh dev       -> dist/grmod-dev   (Linux, headless, for development and tests)
#   ./build.sh linux     -> dist/grmod       (Linux x64 desktop: a Chromium app window)
#   ./build.sh windows   -> dist/GRMod.exe   (Windows x64, single file, no console)
#   ./build.sh mac       -> dist/GR Mod.app and dist/GRMod-mac.zip
#                           (macOS 11 or later, Intel and Apple silicon in one)
#   ./build.sh all       -> all three
#
# The version comes from $VERSION, else from ../package.json, else 0.0.0.
# Everything is pure Go: no C compiler, no Windows machine and no Mac are
# needed. The Mac bundle is signed ad hoc when rcodesign
# (https://github.com/indygreg/apple-platform-rs) is on the PATH or in
# $RCODESIGN; it is not signed with a Developer ID nor notarised.
set -euo pipefail
cd "$(dirname "$0")"

# ------------------------------------------------------------ Go version
# Always build with the Go release named in go.mod ("toolchain go1.24.7"),
# whatever Go is installed: the go command fetches that release when needed.
# This keeps the binaries identical across machines and keeps the macOS
# Apple silicon build runnable on macOS 11 (Go 1.25 and later require macOS 12
# or 13). The macOS Intel build uses Go 1.20 instead (see build_mac).
go_toolchain="$(sed -n 's/^toolchain[[:space:]]\{1,\}\(go[0-9.]*\)[[:space:]]*$/\1/p' go.mod)"
if [ -z "$go_toolchain" ]; then
  echo "build.sh: no toolchain line in go.mod" >&2; exit 2
fi
export GOTOOLCHAIN="$go_toolchain"
go_actual="$(go env GOVERSION)"
if [ "$go_actual" != "$go_toolchain" ]; then
  echo "build.sh: need $go_toolchain, got $go_actual" >&2; exit 2
fi
echo "go:      $go_actual"

target="${1:-}"
case "$target" in
  dev|linux|windows|mac|all) ;;
  *) echo "usage: $0 dev|linux|windows|mac|all" >&2; exit 2 ;;
esac

# ---------------------------------------------------------------- version
version="${VERSION:-}"
if [ -z "$version" ] && [ -f ../package.json ]; then
  version="$(grep -o '"version"[[:space:]]*:[[:space:]]*"[^"]*"' ../package.json | head -n 1 | sed 's/.*"\([^"]*\)"$/\1/' || true)"
fi
version="${version:-0.0.0}"
case "$version" in
  *[!0-9A-Za-z.+_-]*) echo "build.sh: unusable version '$version'" >&2; exit 2 ;;
esac

# --------------------------------------------------------------- UI files
# web/ is what gets embedded. If the UI has been built, web/ is replaced by
# a copy of it; otherwise whatever is there is kept (the placeholder page,
# which is recreated if web/ is missing, e.g. in a fresh checkout).
if [ -f ../ui/dist/index.html ]; then
  # The UI bundle also holds the firmware code (core/); refuse one older than its sources.
  stale="$(find ../ui/src ../ui/index.html ../core/src ../package.json -type f -newer ../ui/dist/index.html 2>/dev/null | head -n 3)"
  if [ -n "$stale" ] && [ -z "${GRMOD_ALLOW_STALE_UI:-}" ]; then
    echo "build.sh: ../ui/dist is older than its sources; run 'npm -w ui run build' first:" >&2
    echo "$stale" | sed 's/^/  /' >&2
    exit 2
  fi
  rm -rf web.new
  cp -R ../ui/dist web.new
  rm -rf web
  mv web.new web
  echo "ui:      copied ../ui/dist ($(find web -type f | wc -l | tr -d ' ') files)"
elif [ -f web/index.html ]; then
  echo "ui:      ../ui/dist/index.html not found, keeping the current web/"
else
  mkdir -p web
  cp placeholder/index.html web/index.html
  echo "ui:      ../ui/dist/index.html not found, using the placeholder page"
fi

mkdir -p dist

build_dev() {
  CGO_ENABLED=0 GOOS=linux go build -trimpath \
    -ldflags "-X main.version=${version}" \
    -o dist/grmod-dev .
  echo "built:   dist/grmod-dev ($(wc -c < dist/grmod-dev | tr -d ' ') bytes, version ${version})"
}

# The Linux desktop build is the same program with the host of
# internal/platform/linux.go instead of the development host (build tag
# "desktop").
build_linux() {
  CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -tags desktop \
    -ldflags "-s -w -X main.version=${version}" \
    -o dist/grmod .
  echo "built:   dist/grmod ($(wc -c < dist/grmod | tr -d ' ') bytes, version ${version})"
  if command -v sha256sum >/dev/null 2>&1; then
    echo "sha256:  $(sha256sum dist/grmod | cut -d' ' -f1)"
  fi
}

# make_resources (re)generates rsrc_windows_amd64.syso, the object file that
# carries the icon, the manifest (per-monitor-v2 DPI awareness, asInvoker)
# and the version information. "go build" links any .syso it finds.
make_resources() {
  local winres
  winres="$(command -v go-winres || true)"
  if [ -z "$winres" ] && [ -x "$(go env GOPATH)/bin/go-winres" ]; then
    winres="$(go env GOPATH)/bin/go-winres"
  fi
  if [ -n "$winres" ]; then
    local args=(make --in winres/winres.json --arch amd64 --out rsrc)
    if [[ "$version" =~ ^[0-9]+(\.[0-9]+){0,3}$ ]]; then
      args+=(--product-version "$version" --file-version "$version")
    fi
    "$winres" "${args[@]}"
    echo "winres:  generated rsrc_windows_amd64.syso"
  elif [ -f rsrc_windows_amd64.syso ]; then
    echo "winres:  go-winres not installed, using the existing rsrc_windows_amd64.syso"
    echo "         (go install github.com/tc-hib/go-winres@v0.3.3 to regenerate it)"
  else
    echo "winres:  WARNING: no go-winres and no .syso: building WITHOUT icon and manifest" >&2
  fi
}

build_windows() {
  make_resources
  GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath \
    -ldflags "-H windowsgui -s -w -X main.version=${version}" \
    -o dist/GRMod.exe .
  echo "built:   dist/GRMod.exe ($(wc -c < dist/GRMod.exe | tr -d ' ') bytes, version ${version})"
  if command -v sha256sum >/dev/null 2>&1; then
    echo "sha256:  $(sha256sum dist/GRMod.exe | cut -d' ' -f1)"
  fi
}

# write_info_plist FILE writes the bundle's Info.plist.
write_info_plist() {
  cat > "$1" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleDevelopmentRegion</key>
	<string>zh_CN</string>
	<key>CFBundleDisplayName</key>
	<string>GR Mod</string>
	<key>CFBundleExecutable</key>
	<string>GRMod</string>
	<key>CFBundleIconFile</key>
	<string>GRMod</string>
	<key>CFBundleIdentifier</key>
	<string>io.github.maxwooow.grmod</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
	<key>CFBundleLocalizations</key>
	<array>
		<string>zh-Hans</string>
		<string>zh-Hant</string>
		<string>en</string>
		<string>ja</string>
		<string>ko</string>
		<string>es</string>
		<string>de</string>
	</array>
	<key>CFBundleName</key>
	<string>GR Mod</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleShortVersionString</key>
	<string>${version}</string>
	<key>CFBundleVersion</key>
	<string>${version}</string>
	<key>LSApplicationCategoryType</key>
	<string>public.app-category.photography</string>
	<key>LSMinimumSystemVersion</key>
	<string>10.13</string>
	<key>LSMinimumSystemVersionByArchitecture</key>
	<dict>
		<key>arm64</key>
		<string>11.0</string>
		<key>x86_64</key>
		<string>10.13</string>
	</dict>
	<key>LSUIElement</key>
	<true/>
	<key>NSHighResolutionCapable</key>
	<true/>
	<key>NSHumanReadableCopyright</key>
	<string>GR Mod · GPL-2.0-only</string>
	<key>NSRemovableVolumesUsageDescription</key>
	<string>GR Mod 需要读写存储卡，才能写入固件和结束画面图片。GR Mod reads and writes the memory card to install firmware and power-off images.</string>
	<key>NSDesktopFolderUsageDescription</key>
	<string>GR Mod 会把文件导出到你选择的文件夹。GR Mod exports files to the folder you choose.</string>
	<key>NSDocumentsFolderUsageDescription</key>
	<string>GR Mod 会把文件导出到你选择的文件夹。GR Mod exports files to the folder you choose.</string>
	<key>NSDownloadsFolderUsageDescription</key>
	<string>GR Mod 会把文件导出到你选择的文件夹。GR Mod exports files to the folder you choose.</string>
	<key>NSAppleEventsUsageDescription</key>
	<string>GR Mod 用系统对话框让你选择导出文件夹。GR Mod uses the system dialog to let you choose an export folder.</string>
</dict>
</plist>
PLIST
}

# write_infoplist_strings DIR writes the permission prompts in the interface languages other than
# Simplified Chinese (Contents/Resources/<lang>.lproj/InfoPlist.strings). Simplified Chinese and
# every language without a .lproj of its own keep the two-language text of Info.plist: with a
# zh-Hans.lproj as well, macOS would show the Chinese prompts on Macs in any such language (it falls
# back to the development region, zh_CN).
write_infoplist_strings() {
  # one_lproj LANG CARD FOLDER DIALOG: the card prompt, the export folder prompt, the dialog prompt.
  one_lproj() {
    mkdir -p "$1/$2.lproj"
    cat > "$1/$2.lproj/InfoPlist.strings" <<STRINGS
"NSRemovableVolumesUsageDescription" = "$3";
"NSDesktopFolderUsageDescription" = "$4";
"NSDocumentsFolderUsageDescription" = "$4";
"NSDownloadsFolderUsageDescription" = "$4";
"NSAppleEventsUsageDescription" = "$5";
STRINGS
  }
  one_lproj "$1" en "GR Mod reads and writes the memory card to install firmware and power-off images." \
    "GR Mod exports files to the folder you choose." "GR Mod uses the system dialog to let you choose an export folder."
  one_lproj "$1" zh-Hant "GR Mod 需要讀寫記憶卡，才能寫入韌體和結束畫面。" \
    "GR Mod 會將檔案匯出到你選擇的資料夾。" "GR Mod 使用系統對話框讓你選擇匯出資料夾。"
  one_lproj "$1" ja "GR Mod はファームウェアと終了画面を書き込むために、メモリーカードを読み書きします。" \
    "GR Mod は選んだフォルダーにファイルを書き出します。" "GR Mod はシステムのダイアログで書き出し先フォルダーを選べるようにします。"
  one_lproj "$1" ko "GR Mod는 펌웨어와 종료 화면을 쓰기 위해 메모리 카드를 읽고 씁니다." \
    "GR Mod는 선택한 폴더로 파일을 내보냅니다." "GR Mod는 시스템 대화상자로 내보낼 폴더를 선택하게 합니다."
  one_lproj "$1" es "GR Mod lee y escribe la tarjeta de memoria para instalar firmware y pantallas finales." \
    "GR Mod exporta archivos a la carpeta que elijas." "GR Mod usa el cuadro de diálogo del sistema para que elijas una carpeta de exportación."
  one_lproj "$1" de "GR Mod liest und beschreibt die Speicherkarte, um Firmware und Endbilder zu installieren." \
    "GR Mod exportiert Dateien in den von Ihnen gewählten Ordner." "GR Mod nutzt den Systemdialog, damit Sie einen Exportordner wählen können."
}

build_mac() {
  local app="dist/GR Mod.app" tmp="dist/.mac"
  rm -rf "$tmp" "$app" dist/GRMod-mac.zip
  mkdir -p "$tmp" "$app/Contents/MacOS" "$app/Contents/Resources"
  # Apple silicon: the current toolchain (macOS 11 is the first system for those Macs anyway).
  GOOS=darwin GOARCH=arm64 CGO_ENABLED=0 go build -trimpath \
    -ldflags "-s -w -X main.version=${version}" \
    -o "$tmp/GRMod-arm64" .
  # Intel: Go 1.20, the last release whose programs run on macOS 10.13 and 10.14, with its own
  # module file (go.legacy.mod: an older golang.org/x/sys). Any Mac that runs 10.12 can upgrade to
  # 10.13, so this reaches every Intel Mac that can still run current software.
  local legacy_go="${MAC_INTEL_TOOLCHAIN:-go1.20.14}"
  if [ "$(GOTOOLCHAIN="$legacy_go" go env GOVERSION)" != "$legacy_go" ]; then
    echo "build.sh: need $legacy_go for the macOS Intel build" >&2; exit 2
  fi
  GOTOOLCHAIN="$legacy_go" GOOS=darwin GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -modfile=go.legacy.mod \
    -ldflags "-s -w -X main.version=${version}" \
    -o "$tmp/GRMod-amd64" .
  # One executable for Intel and Apple silicon.
  go tool makefat "$app/Contents/MacOS/GRMod" "$tmp/GRMod-amd64" "$tmp/GRMod-arm64"
  chmod 755 "$app/Contents/MacOS/GRMod"
  rm -rf "$tmp"
  go run ./tools/genicon -out "" -icns "$app/Contents/Resources/GRMod.icns" >/dev/null
  write_info_plist "$app/Contents/Info.plist"
  write_infoplist_strings "$app/Contents/Resources"
  printf 'APPL????' > "$app/Contents/PkgInfo"

  local rcodesign="${RCODESIGN:-$(command -v rcodesign || true)}"
  if [ -n "$rcodesign" ] && [ -x "$rcodesign" ]; then
    if ! out="$("$rcodesign" sign "$app" 2>&1)"; then
      echo "$out" >&2
      echo "build.sh: signing failed" >&2
      exit 1
    fi
    echo "signed:  ad hoc (rcodesign)"
  else
    echo "signed:  WARNING: rcodesign not found, the bundle is NOT signed;" >&2
    echo "         Apple silicon Macs refuse unsigned bundles as \"damaged\"" >&2
  fi
  go run ./tools/zipapp -out dist/GRMod-mac.zip "$app" >/dev/null
  echo "built:   dist/GR Mod.app, dist/GRMod-mac.zip ($(wc -c < dist/GRMod-mac.zip | tr -d ' ') bytes, version ${version})"
  if command -v sha256sum >/dev/null 2>&1; then
    echo "sha256:  $(sha256sum dist/GRMod-mac.zip | cut -d' ' -f1)"
  fi
  # Disk image: needs python3 with the packages ds_store and mac_alias (see tools/mkdmg/mkdmg.py,
  # which uses libdmg-hfsplus when it is installed and its own writer otherwise). Skipped without them.
  local dmg="dist/GRMod-${version}-mac.dmg"
  if command -v python3 >/dev/null 2>&1 && python3 -c 'import ds_store, mac_alias' >/dev/null 2>&1; then
    python3 tools/mkdmg/mkdmg.py "$app" "$dmg" --volname "GR Mod ${version}" >/dev/null
    echo "built:   $dmg ($(wc -c < "$dmg" | tr -d ' ') bytes)"
    if command -v sha256sum >/dev/null 2>&1; then echo "sha256:  $(sha256sum "$dmg" | cut -d' ' -f1)"; fi
  else
    echo "dmg:     skipped (python3 with ds_store and mac_alias not found, see tools/mkdmg/mkdmg.py)"
  fi
}

case "$target" in
  dev)     build_dev ;;
  linux)   build_linux ;;
  windows) build_windows ;;
  mac)     build_mac ;;
  all)     build_dev; build_linux; build_windows; build_mac ;;
esac
