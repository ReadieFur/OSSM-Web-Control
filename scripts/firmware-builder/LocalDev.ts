import * as FS from "fs";
import * as OS from "os";
import path from "path";
import { runCmd } from "./Common.js";
import { main as diffChecker } from "./DiffChecker.js";
import { compileFirmware } from "./CompileFirmware.js";
import { generateManifest } from "./GenerateManifest.js";
import { type TFirmwareDefinition, firmwareSourceKey } from "../../src/lib/assets/FirmwareDefinitions.js";

function escapeShellArg(value: string): string {
    return "'" + value.replace(/'/g, "'\\''") + "'";
}

async function runInWsl(): Promise<void> {
    const rootDir = (await runCmd(["wsl.exe", "--exec", "wslpath", "-a", process.cwd()], true)).stdout.trim();
    const venvDir = path.posix.join(rootDir, ".firmware-builder", "platformio-venv");
    const pioPath = path.posix.join(venvDir, "bin", "pio");
    const nodeDir = path.posix.join(rootDir, ".firmware-builder", "wsl-node-22.20.0");
    const nodePath = path.posix.join(nodeDir, "node_modules", "node", "bin", "node");
    const tsxPath = path.posix.join(nodeDir, "node_modules", "tsx", "dist", "cli.mjs");
    const command = [
        `cd ${escapeShellArg(rootDir)}`,
        "mkdir -p .firmware-builder",
        `if [ ! -x ${escapeShellArg(pioPath)} ]; then python3 -m venv --copies ${escapeShellArg(venvDir)} && ${escapeShellArg(path.posix.join(venvDir, "bin", "python"))} -m pip install 'platformio==6.1.19'; fi`,
        `if [ ! -x ${escapeShellArg(nodePath)} ] || [ ! -f ${escapeShellArg(tsxPath)} ]; then npm install --prefix .firmware-builder/wsl-node-22.20.0 --no-save node@22.20.0 tsx@4.23.15 typescript@5.6.3; fi`,
        `export PATH=${escapeShellArg(path.posix.join(venvDir, "bin"))}:$PATH`,
        `${escapeShellArg(nodePath)} ${escapeShellArg(tsxPath)} --tsconfig tsconfig.node.json ./scripts/firmware-builder/LocalDev.ts`
    ].join(" && ");

    await runCmd(["wsl.exe", "--exec", "bash", "-lc", command], true);
}

async function main(): Promise<void> {
    if (process.platform === "win32") {
        await runInWsl();
        return;
    }

    const emulatedGitHubOutputPath = path.join(OS.tmpdir(),`${process.pid}-${Date.now()}`);
    let firmwaresDiffResult: { changed: string[], unchanged: string[], all: string[] } | null = null;
    try {
        // Create a temp file to emulate GITHUB_OUTPUT locally
        FS.closeSync(FS.openSync(emulatedGitHubOutputPath, "w"));
        process.env.GITHUB_OUTPUT = emulatedGitHubOutputPath;

        await diffChecker();
    
        if (FS.existsSync(emulatedGitHubOutputPath)) {
            for (const line of FS.readFileSync(emulatedGitHubOutputPath, "utf8").split(/\r?\n/)) {
                if (line.startsWith("firmwares_payload=")) {
                    const json_str = line.split("=", 2)[1].trim();
                    firmwaresDiffResult = JSON.parse(json_str);
                    break;
                }
            }
        }
    } finally {
        if (FS.existsSync(emulatedGitHubOutputPath)) FS.unlinkSync(emulatedGitHubOutputPath);
    }
    if (firmwaresDiffResult === null) throw new Error("No firmware definitions found");

    // Concatenate all firmwares since the build script will use cached files if present when on localdev
    // const firmwareDefinitions = new Set([ ...firmwaresDiffResult.changed, ...firmwaresDiffResult.unchanged ]).values().toArray();
    const firmwareDefinitions = firmwaresDiffResult.all;
    if (firmwareDefinitions.length === 0) throw new Error("No firmware definitions found");
    console.log(`Found the following firmwares to compile:\n`, firmwareDefinitions.join("\n  - "));
    
    const firmwaresDir = path.join(process.cwd(), "static/firmwares");
    if (FS.existsSync(firmwaresDir)) FS.rmSync(firmwaresDir, { recursive: true });

    const firmwares = JSON.parse(FS.readFileSync("src/lib/assets/firmwares.json", "utf-8")) as TFirmwareDefinition[];
    /* On localdev start each job sequentially since a single compilation job will likely saturate the CPU.
    * Github actions runs across various VMs so those can run in parallel.
    */
    for (const repoRef of firmwareDefinitions) {
        const firmware = firmwares.find(item => firmwareSourceKey(item) === repoRef);
        if (!firmware) throw new Error(`Firmware definition not found: '${repoRef}'`);

        console.log(`Starting compilation job for: '${repoRef}'`);
        await compileFirmware(firmware);
    }

    generateManifest(firmwaresDir, false);
}

if (import.meta.main)
    await main();
