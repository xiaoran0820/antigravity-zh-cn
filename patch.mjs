#!/usr/bin/env node
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { getAsarFile, readAsar, repackAsar } from "./src/asar.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const I18N_DIR = path.join(__dirname, "src", "i18n");

const MAIN_MARKER = "/* __ANTIGRAVITY_ZH_CN_MAIN__ */";
const RENDERER_MARKER = "/* __ANTIGRAVITY_ZH_CN_RENDERER_INLINED__ */";
const MAIN_INJECT = `${MAIN_MARKER}\nrequire("./i18n/zh-cn-main");\n`;

function parseArgs(argv) {
  const args = {
    command: "apply",
    appPath: "/Applications/Antigravity.app",
    dryRun: false,
    dryRunOut: path.join(__dirname, ".dry-run-app.asar"),
    skipSign: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (["apply", "restore", "status", "help", "--help", "-h"].includes(token)) {
      args.command = token.replace(/^--?/, "");
    } else if (token === "--app" && argv[i + 1]) {
      args.appPath = argv[++i];
    } else if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--out" && argv[i + 1]) {
      args.dryRunOut = argv[++i];
    } else if (token === "--skip-sign") {
      args.skipSign = true;
    }
  }
  return args;
}

function getAppPaths(appPath) {
  const resourcesDir = path.join(appPath, "Contents", "Resources");
  const asarPath = path.join(resourcesDir, "app.asar");
  const asarBackupPath = path.join(resourcesDir, "app.asar.zh-cn.bak");
  const plistPath = path.join(appPath, "Contents", "Info.plist");
  const plistBackupPath = path.join(appPath, "Contents", "Info.plist.zh-cn.bak");
  return { resourcesDir, asarPath, asarBackupPath, plistPath, plistBackupPath };
}

function injectMainHook(source) {
  if (source.includes(MAIN_MARKER)) return source;
  if (source.startsWith('"use strict";')) {
    return source.replace('"use strict";', `"use strict";\n${MAIN_INJECT}`);
  }
  return `${MAIN_INJECT}${source}`;
}

/**
 * Inline the entire renderer localization script + embedded dictionary directly into
 * dist/preload.js so it works inside Electron's default sandboxed preload (where
 * relative require() and Node built-ins like fs/os/path are disabled).
 */
function injectRendererInlineBundle(source, dictJsonStr, rendererScriptStr) {
  // Strip any previous marker/bundle if re-patching a non-backup file
  const cleanSource = source
    .replace(/\n?\/\* __ANTIGRAVITY_ZH_CN_RENDERER__ \*\/[\s\S]*$/, "")
    .replace(/\n?\/\* __ANTIGRAVITY_ZH_CN_RENDERER_INLINED__ \*\/[\s\S]*$/, "");

  const inlined = [
    "",
    RENDERER_MARKER,
    `const __AGY_ZH_CN_DICT__ = ${dictJsonStr.trim()};`,
    rendererScriptStr,
    "",
  ].join("\n");

  return `${cleanSource}${inlined}`;
}

function updatePlistAsarIntegrity(plistPath, newHash) {
  try {
    execFileSync("plutil", [
      "-replace",
      "ElectronAsarIntegrity.Resources/app\\.asar.hash",
      "-string",
      newHash,
      plistPath,
    ]);
    return;
  } catch {
    const xml = fs.readFileSync(plistPath, "utf8");
    const updated = xml.replace(
      /(<key>Resources\/app\.asar<\/key>\s*<dict>[\s\S]*?<key>hash<\/key>\s*<string>)([0-9a-fA-F]{64})(<\/string>)/,
      `$1${newHash}$3`
    );
    if (updated === xml) {
      throw new Error("未能定位 Info.plist 中的 ElectronAsarIntegrity hash 字段");
    }
    fs.writeFileSync(plistPath, updated, "utf8");
  }
}

function checkStatus(appPath) {
  const { asarPath, asarBackupPath, plistPath } = getAppPaths(appPath);
  if (!fs.existsSync(asarPath)) {
    console.error(`❌ 未找到 Antigravity: ${asarPath}`);
    process.exit(1);
  }
  const parsed = readAsar(asarPath);
  const mainJs = getAsarFile(parsed, "dist/main.js")?.toString("utf8") ?? "";
  const preloadJs = getAsarFile(parsed, "dist/preload.js")?.toString("utf8") ?? "";

  const isPatched =
    mainJs.includes(MAIN_MARKER) &&
    preloadJs.includes(RENDERER_MARKER);

  console.log(`应用路径:   ${appPath}`);
  console.log(`ASAR Hash:  ${parsed.headerHash}`);
  console.log(`汉化状态:   ${isPatched ? "✅ 已安装简体中文补丁（沙箱内联版）" : "⚪ 未安装或旧版补丁"}`);
  console.log(`备份文件:   ${fs.existsSync(asarBackupPath) ? "✅ 存在" : "⚪ 无"}`);
  if (fs.existsSync(plistPath)) {
    try {
      const ver = execFileSync("plutil", ["-extract", "CFBundleShortVersionString", "raw", plistPath], {
        encoding: "utf8",
      }).trim();
      console.log(`应用版本:   ${ver}`);
    } catch {
      // Ignore
    }
  }
}

function applyPatch(args) {
  const { asarPath, asarBackupPath, plistPath, plistBackupPath } = getAppPaths(args.appPath);

  if (!fs.existsSync(asarPath)) {
    console.error(`❌ 未找到 app.asar: ${asarPath}`);
    process.exit(1);
  }

  const sourceAsarPath = !args.dryRun && fs.existsSync(asarBackupPath) ? asarBackupPath : asarPath;
  console.log(`📦 读取 ASAR: ${sourceAsarPath}`);
  const parsed = readAsar(sourceAsarPath);

  const mainBuf = getAsarFile(parsed, "dist/main.js");
  const preloadBuf = getAsarFile(parsed, "dist/preload.js");
  if (!mainBuf || !preloadBuf) {
    console.error("❌ app.asar 中未找到 dist/main.js 或 dist/preload.js，结构可能不兼容。");
    process.exit(1);
  }

  const dictStr = fs.readFileSync(path.join(I18N_DIR, "dict.json"), "utf8");
  const rendererStr = fs.readFileSync(path.join(I18N_DIR, "zh-cn-renderer.js"), "utf8");

  const replacements = new Map();
  replacements.set("dist/main.js", Buffer.from(injectMainHook(mainBuf.toString("utf8")), "utf8"));
  replacements.set(
    "dist/preload.js",
    Buffer.from(injectRendererInlineBundle(preloadBuf.toString("utf8"), dictStr, rendererStr), "utf8")
  );

  // Main-process modules inside dist/i18n/
  for (const file of ["dict.json", "translator.js", "zh-cn-main.js"]) {
    const filePath = path.join(I18N_DIR, file);
    if (!fs.existsSync(filePath)) {
      console.error(`❌ 缺少补丁文件: ${filePath}`);
      process.exit(1);
    }
    replacements.set(`dist/i18n/${file}`, fs.readFileSync(filePath));
  }

  console.log("🔧 正在注入简体中文主进程模块与沙箱安全内联渲染脚本...");
  const { outputBuffer, headerHash } = repackAsar(parsed, replacements);

  if (args.dryRun) {
    fs.writeFileSync(args.dryRunOut, outputBuffer);
    console.log(`✅ [Dry-Run] 打包成功，未修改原应用。`);
    console.log(`   输出文件: ${args.dryRunOut} (${outputBuffer.length} bytes)`);
    console.log(`   新 ASAR Integrity SHA256: ${headerHash}`);
    return;
  }

  if (!fs.existsSync(asarBackupPath)) {
    fs.copyFileSync(asarPath, asarBackupPath);
    console.log(`💾 已备份原版 app.asar -> ${asarBackupPath}`);
  }
  if (fs.existsSync(plistPath) && !fs.existsSync(plistBackupPath)) {
    fs.copyFileSync(plistPath, plistBackupPath);
    console.log(`💾 已备份原版 Info.plist -> ${plistBackupPath}`);
  }

  fs.writeFileSync(asarPath, outputBuffer);
  console.log(`✅ 已写入汉化版 app.asar (${outputBuffer.length} bytes)`);

  if (fs.existsSync(plistPath)) {
    updatePlistAsarIntegrity(plistPath, headerHash);
    console.log(`✅ 已更新 Info.plist ASAR 校验哈希: ${headerHash}`);
  }

  if (process.platform === "darwin" && !args.skipSign) {
    console.log("🔏 正在对 Antigravity.app 执行本地签名 (ad-hoc codesign)...");
    execFileSync("codesign", ["--force", "--deep", "--sign", "-", args.appPath], {
      stdio: "inherit",
    });
    console.log("✅ 签名完成！");
  }

  console.log("\n🎉 Antigravity 简体中文汉化补丁安装成功！请完全退出并重新打开 Antigravity。");
}

function restorePatch(args) {
  const { asarPath, asarBackupPath, plistPath, plistBackupPath } = getAppPaths(args.appPath);

  if (!fs.existsSync(asarBackupPath)) {
    console.error(`❌ 未找到备份文件: ${asarBackupPath}，无法还原。`);
    process.exit(1);
  }

  fs.copyFileSync(asarBackupPath, asarPath);
  fs.unlinkSync(asarBackupPath);
  console.log("✅ 已还原原版 app.asar");

  if (fs.existsSync(plistBackupPath)) {
    fs.copyFileSync(plistBackupPath, plistPath);
    fs.unlinkSync(plistBackupPath);
    console.log("✅ 已还原原版 Info.plist");
  }

  console.log("\n🎉 已成功还原 Antigravity 原版！请重新启动 Antigravity。");
}

function printHelp() {
  console.log(`
Antigravity 简体中文汉化补丁工具

用法:
  node patch.mjs apply [--app /Applications/Antigravity.app] [--dry-run]
  node patch.mjs restore [--app /Applications/Antigravity.app]
  node patch.mjs status [--app /Applications/Antigravity.app]
`);
}

const args = parseArgs(process.argv.slice(2));
if (args.command === "help" || args.command === "h") {
  printHelp();
} else if (args.command === "status") {
  checkStatus(args.appPath);
} else if (args.command === "restore") {
  restorePatch(args);
} else {
  applyPatch(args);
}
