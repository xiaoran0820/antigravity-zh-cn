#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_PATH="${1:-/Applications/Antigravity.app}"

echo "=========================================="
echo "  Antigravity 简体中文汉化补丁 - 还原程序"
echo "=========================================="
echo ""

node "$SCRIPT_DIR/patch.mjs" restore --app "$APP_PATH"
