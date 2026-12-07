# Antigravity 简体中文汉化补丁 (`antigravity-zh-cn`)

针对 macOS 版 **Antigravity**（Electron 架构）的全界面简体中文汉化补丁，零外部依赖（仅需系统自带的 Node.js），支持**设置内即时切换语言**、一键安装与一键无损还原。

## 功能特性

1. **内置语言切换选项（实时生效，无需重启）**
   - **设置界面内切换**：打开 Antigravity「设置 / Settings」，在通用/外观区域自动注入 **显示语言 / Display Language** 下拉选项，可在 `简体中文 (zh-CN)` 与 `English (en-US)` 之间即时切换，前端界面与顶部菜单栏同步刷新。
   - **顶部菜单栏切换**：在顶部菜单栏 **视图 (View) → 语言 (Language)** 中也可随时切换语言。
   - 语言偏好自动持久化到 `~/.antigravity-zh-cn-config.json`。
2. **Electron 主进程原生界面 (`src/i18n/zh-cn-main.js`)**
   - 简体中文启用时自动开启 Chromium `--lang=zh-CN`。
   - 可逆翻译 macOS 顶部菜单栏、托盘菜单、右键菜单与原生弹窗对话框。
3. **Antigravity Hub 前端界面 (`src/i18n/zh-cn-renderer.js`)**
   - 通过 `preload.js` 注入高性能、兼容 React 的 `MutationObserver + TreeWalker` 实时翻译引擎。
   - 覆盖侧边栏、对话列表、模型选择、思考过程、工具调用、审批按钮、设置面板、插件市场、内置浏览器、差异对比视图、产物面板与动态时间/计数文本。
   - **安全保护**：自动跳过代码块（`<pre>` / `<code>`）、终端（`.xterm`）、编辑器（`.monaco-editor`）、用户输入区与 Markdown 正文。
4. **自动处理 macOS ASAR 完整性校验与签名 (`patch.mjs` + `src/asar.mjs`)**
   - 自动备份原版 `app.asar` 与 `Info.plist`，重新运行安装脚本时自动基于原版备份幂等重打补丁。
   - 自动更新每个文件的 SHA-256 分块校验、`Info.plist` 中的 `ElectronAsarIntegrity` 哈希，并执行本地签名。

## 快速使用

> 建议先按 `Cmd + Q` 完全退出 Antigravity，再运行安装或更新命令。

### 1. 安装 / 更新汉化补丁

```bash
cd antigravity-zh-cn
bash install.sh
```

### 2. 查看当前汉化状态

```bash
node ~/Desktop/antigravity-zh-cn/patch.mjs status
```

### 3. 一键还原为原版

```bash
cd antigravity-zh-cn
bash restore.sh
```

## 注意事项

- 本补丁通过修改 Antigravity 的 `app.asar` 实现，依赖其当前内部文件结构（`dist/main.js`、`dist/preload.js`）。Antigravity 更新后若内部结构变化，补丁可能失效；安装脚本在结构不兼容时会直接退出，不会强行写入。
- Antigravity 更新应用后如需重新安装补丁，请先运行还原脚本（`bash restore.sh`），或删除 Antigravity.app 内旧的 `.zh-cn.bak` 备份文件后再安装，避免旧版本备份被当作原版重新打补丁。
- 安装过程会将应用重新签名为本地 ad-hoc 签名（非 Google 官方签名），个别系统功能可能受影响；如介意，请勿安装，或安装后用还原脚本恢复原版。

## 自定义词典与查漏补缺

- **无需重新打补丁即可追加翻译**：在用户主目录创建 `~/.antigravity-zh-cn-override.json`：
  ```json
  {
    "exact": {
      "Some New Label": "新的中文翻译"
    },
    "patterns": [
      { "match": "^Custom (\\d+)$", "replace": "自定义 $1" }
    ]
  }
  ```
- **调试模式发现未翻译词条**：在开发者工具 Console 执行：
  ```js
  localStorage.setItem('agy_zh_cn_debug', '1');
  location.reload();
  ```
