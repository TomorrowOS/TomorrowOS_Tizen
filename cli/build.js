import fs from "fs";
import path from "path";
import { execSync } from "child_process";

const ROOT = process.cwd();

const args = process.argv.slice(2);

function getArg(name, defaultValue = null) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return defaultValue;
  return args[index + 1] || defaultValue;
}

const PLATFORM = getArg("platform", "tizen");
const SIGN_PROFILE = getArg("sign", "Samsung");

const TEMPLATE_DIR = path.join(ROOT, "templates", PLATFORM);
const CORE_DIR = path.join(ROOT, "core");
const BUILD_DIR = path.join(ROOT, "build", PLATFORM);

function copyDir(src, dest) {
  if (!fs.existsSync(src)) {
    throw new Error(`Source folder does not exist: ${src}`);
  }

  fs.mkdirSync(dest, { recursive: true });

  for (const file of fs.readdirSync(src)) {
    const srcPath = path.join(src, file);
    const destPath = path.join(dest, file);

    if (fs.lstatSync(srcPath).isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function cleanOldPackages(dir) {
  if (!fs.existsSync(dir)) return;

  for (const file of fs.readdirSync(dir)) {
    if (
      file.endsWith(".wgt") ||
      file.endsWith(".zip") ||
      file === ".manifest.tmp" ||
      file === ".delta.lst"
    ) {
      fs.rmSync(path.join(dir, file), { force: true });
    }
  }
}

function buildTizen() {
  console.log("Building Tizen .wgt...");

  fs.rmSync(BUILD_DIR, { recursive: true, force: true });

  copyDir(TEMPLATE_DIR, BUILD_DIR);
  copyDir(CORE_DIR, BUILD_DIR);
  cleanOldPackages(BUILD_DIR);

  execSync(`tizen package -t wgt --sign ${SIGN_PROFILE}`, {
    cwd: BUILD_DIR,
    stdio: "inherit"
  });

  console.log(`Build complete: ${BUILD_DIR}`);
}

switch (PLATFORM) {
  case "tizen":
    buildTizen();
    break;

  default:
    console.error(`Unsupported platform: ${PLATFORM}`);
    console.error("Supported platforms: tizen");
    process.exit(1);
}