#!/usr/bin/env sh
set -eu

REPO="kockers-development/session-map"
PLUGIN_DIR="${HOME}/.gemini/config/plugins/session-map"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20+ не найден в PATH. Установи Node.js и повтори запуск." >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Требуется Node.js 20 или новее (найдена $(node -v))." >&2
  exit 1
fi

mkdir -p "$(dirname "$PLUGIN_DIR")"

if command -v git >/dev/null 2>&1; then
  if [ -d "$PLUGIN_DIR/.git" ]; then
    echo "Обновляю session-map..."
    git -C "$PLUGIN_DIR" pull --ff-only
  else
    rm -rf "$PLUGIN_DIR"
    echo "Устанавливаю session-map из GitHub..."
    git clone --depth 1 "https://github.com/${REPO}.git" "$PLUGIN_DIR"
  fi
else
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  echo "Скачиваю архив session-map..."
  curl -fsSL "https://github.com/${REPO}/archive/refs/heads/main.tar.gz" | tar -xz -C "$TMP_DIR"
  rm -rf "$PLUGIN_DIR"
  mv "$TMP_DIR/session-map-main" "$PLUGIN_DIR"
fi

echo "Готово: $PLUGIN_DIR"
echo "Перезапусти Antigravity — Session Map появится в боковой панели и в левом сайдбаре."
