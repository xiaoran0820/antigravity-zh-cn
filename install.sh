#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_PATH="${1:-/Applications/Antigravity.app}"

echo "=========================================="
echo "  Antigravity 简体中文汉化补丁 - 安装程序"
echo "=========================================="
echo "提示：建议先完全退出 Antigravity (Cmd+Q) 再继续。"
echo ""

node "$SCRIPT_DIR/patch.mjs" apply --app "$APP_PATH"
