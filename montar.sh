#!/bin/sh
# Monta o Gastos.app, que abre sozinho: não precisa desta pasta nem do terminal.
# Uso: npm run app            (põe o Gastos.app nesta pasta)
#      sh montar.sh <pasta>   (põe em outra)
set -eu
destino="$(cd "${1:-$(dirname "$0")}" && pwd)/Gastos.app"
cd "$(dirname "$0")"
if pgrep -qf "^$destino/Contents/MacOS/"; then echo "Feche o Gastos antes de montar de novo." >&2; exit 1; fi
[ -d node_modules/electron/dist ] || { npm install && npx install-electron; }

novo="$destino.novo"
rm -rf "$novo"
cp -cR node_modules/electron/dist/Electron.app "$novo"
recursos="$novo/Contents/Resources"
rm "$recursos/default_app.asar" "$recursos/electron.icns"
cp icone.icns "$recursos/"
mkdir "$recursos/app"
cp -R package.json main.js preload.cjs banco.js copia.js pluggy.js tela "$recursos/app/"

info="$novo/Contents/Info.plist"
for par in CFBundleName=Gastos CFBundleDisplayName=Gastos CFBundleIdentifier=local.gastos CFBundleIconFile=icone.icns \
  CFBundleShortVersionString="$(node -p 'require("./package.json").version')" LSApplicationCategoryType=public.app-category.finance; do
  plutil -replace "${par%%=*}" -string "${par#*=}" "$info"
done
plutil -remove ElectronAsarIntegrity "$info"
for uso in AudioCapture BluetoothAlways BluetoothPeripheral Camera Microphone; do plutil -remove "NS${uso}UsageDescription" "$info"; done

codesign --force --deep --sign - "$novo"
rm -rf "$destino"
mv "$novo" "$destino"
echo "Pronto: $destino"
