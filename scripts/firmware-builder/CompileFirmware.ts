import * as FS from "fs";
import * as OS from "os";
import path from "path";
import * as Crypto from 'crypto';
import { runCmd } from "./Common.js";
import { type TFirmwareDefinition, firmwareSourceKey } from "../../src/lib/assets/FirmwareDefinitions.js";

function notNull<T>(obj: T | undefined): T {
    if (obj === undefined || obj === null) throw new Error("Object was null");
    return obj;
}

function translateFlasherFile(file: string): string {
    // TODO: Figure out why these pio outputs mismatch
    switch (file) {
        case "bootloader/bootloader.bin": return "bootloader.bin";
        case "Software.bin": return "firmware.bin";
        case "partition_table/partition-table.bin": return "partitions.bin";
        default: return file;
    }
}

async function checkoutRepository(repoSlug: string, ref: string, targetDir: string): Promise<void> {
    const repoUrl = `https://github.com/${repoSlug}.git`;

    if (FS.existsSync(targetDir)) {
        const remote = await runCmd(["git", "-C", targetDir, "remote", "get-url", "origin"], true);
        if (remote.stdout.trim() !== repoUrl) throw new Error(`Unexpected repository at '${targetDir}'`);

        console.log(`Using cached repository at ${targetDir}`);
        await runCmd(["git", "-C", targetDir, "fetch", "origin"], true);
    } else {
        console.log(`Cloning repository recursively to ${targetDir}`);
        await runCmd(["git", "-c", "core.symlinks=true", "clone", "--recursive", repoUrl, targetDir], true);
    }

    await runCmd(["git", "-C", targetDir, "checkout", "--detach", ref], true);
    await runCmd(["git", "-C", targetDir, "submodule", "update", "--init", "--recursive"], true);
}

function getRelativePath(rootDir: string, relativePath: string): string {
    const targetPath = path.resolve(rootDir, relativePath);
    const relative = path.relative(rootDir, targetPath);

    if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
        throw new Error(`Invalid relative path: '${relativePath}'`);

    return targetPath;
}

function copyExampleSecrets(projectDir: string): void {
    const examplePath = path.join(projectDir, "src", "secrets.example.h");
    const secretsPath = path.join(projectDir, "src", "secrets.h");

    if (FS.existsSync(examplePath) && !FS.existsSync(secretsPath)) {
        FS.copyFileSync(examplePath, secretsPath);
        console.log(`Created '${secretsPath}' from '${examplePath}'`);
    }
}

export async function compileFirmware(firmware: TFirmwareDefinition): Promise<void> {
    const repoRef = firmwareSourceKey(firmware);

    // Regex pattern for: [author]/[repo]#[sha]
    const match = firmware.source.match(/^([^/#]+\/[^/#]+)#([^/#]+)$/);
    if (!match) throw new Error(`Invalid firmware reference format: '${firmware.source}'`);

    const [, repoSlug, ref] = match;
    const subpath = firmware.path;
    const pioEnv = firmware.env;

    const rootDir = process.cwd();
    const uriName = encodeURIComponent(repoRef);
    const workspaceDir = process.env.GITHUB_ACTIONS === "true"
        ? path.join(OS.tmpdir(), uriName)
        : path.join(rootDir, ".firmware-builder", "workspaces", Crypto.createHash('sha1').update(uriName).digest('hex').substring(0, 8));

    const repoName = repoSlug.split("/")[1];
    const buildDir = path.join(workspaceDir, repoName);

    FS.mkdirSync(workspaceDir, { recursive: true });

    try {
        await checkoutRepository(repoSlug, ref, buildDir);

        const checkoutNames = new Set([repoName]);

        for (const dependency of firmware.dependencies ?? []) {
            if (!/^[^/#]+\/[^/#]+$/.test(dependency.source))
                throw new Error(`Invalid dependency source: '${dependency.source}'`);

            const dependencyName = dependency.source.split("/")[1];
            if (checkoutNames.has(dependencyName))
                throw new Error(`Duplicate checkout name: '${dependencyName}'`);
            checkoutNames.add(dependencyName);

            const refPath = getRelativePath(buildDir, dependency.refFile);
            const dependencyRef = FS.readFileSync(refPath, "utf-8").split(/\r?\n/)[0].trim();
            if (!/^[a-fA-F0-9]{40}$/.test(dependencyRef))
                throw new Error(`Invalid dependency commit in '${dependency.refFile}'`);

            await checkoutRepository(dependency.source, dependencyRef, path.join(workspaceDir, dependencyName));
        }

        process.chdir(buildDir);

        if (subpath) {
            const targetWorkDir = getRelativePath(buildDir, subpath);
            if (!FS.existsSync(targetWorkDir)) throw new Error(`Target subpath '${subpath}' does not exist in cloned repository '${repoSlug}'`);
            process.chdir(targetWorkDir);
            copyExampleSecrets(targetWorkDir);
        }

        const pioCmd = ["pio", "run"];
        if (pioEnv) pioCmd.push("--environment", pioEnv);
        await runCmd(pioCmd, true);

        const artifactDir = process.env.GITHUB_ACTIONS === "true"
            ? path.join(rootDir, "build")
            : path.join(rootDir, "static", "firmwares", uriName);

        if (FS.existsSync(artifactDir)) FS.rmSync(artifactDir, { recursive: true });
        FS.mkdirSync(artifactDir, { recursive: true });

        const flasherArgsPaths = FS.globSync(".pio/build/**/flasher_args.json");
        const flasherArgsPath = flasherArgsPaths[0];
        const flasherArgsJson = flasherArgsPath ? JSON.parse(FS.readFileSync(flasherArgsPath, "utf8")) as {
            flash_settings?: {
                flash_mode?: string,
                flash_size?: string,
                flash_freq?: string
            };
            flash_files?: Record<string, string>;
        } : null;
        const hasMissingFlasherFiles = flasherArgsPath !== undefined &&
            Object.values(notNull(flasherArgsJson?.flash_files)).some(filePath =>
                !FS.existsSync(path.join(path.dirname(flasherArgsPath), translateFlasherFile(filePath)))
            );

        if (!flasherArgsPath || hasMissingFlasherFiles) {
            const factoryPaths = flasherArgsPath
                ? [path.join(path.dirname(flasherArgsPath), "firmware.factory.bin")].filter(filePath => FS.existsSync(filePath))
                : FS.globSync(".pio/build/**/firmware.factory.bin");
            if (factoryPaths.length !== 1) throw new Error("Build completed but a unique firmware.factory.bin was not found");

            const fileName = path.basename(factoryPaths[0]);
            const fileData = FS.readFileSync(factoryPaths[0]);
            const manifest = {
                flashMode: "keep",
                flashSize: "keep",
                flashFreq: "keep",
                binaries: {
                    [fileName]: {
                        offset: 0,
                        sha256: Crypto.createHash("sha256").update(fileData).digest("hex"),
                        md5: Crypto.createHash("md5").update(fileData).digest("hex")
                    }
                }
            };

            FS.copyFileSync(factoryPaths[0], path.join(artifactDir, fileName));
            FS.writeFileSync(
                path.join(artifactDir, "manifest.json"),
                process.env.GITHUB_ACTIONS === "true" ? JSON.stringify(manifest) : JSON.stringify(manifest, null, 4),
                "utf-8"
            );
            console.log(`Manifest for ${repoRef}: ` + JSON.stringify(manifest, null, 2));
            return;
        }
        const binFiles = FS.globSync(".pio/build/**/*.bin");
        if (binFiles.length === 0) throw new Error("Build completed but no .bin files were found");

        const validFlasherArgsPath = notNull(flasherArgsPath);
        if (!flasherArgsJson) throw new Error("Build completed but flasher_args.json was not found");
        const validFlasherArgsJson = flasherArgsJson;
        const manifestBinaries: Set<string> = new Set();
        const manifest = {
            flashMode: notNull(validFlasherArgsJson.flash_settings?.flash_mode),
            flashSize: notNull(validFlasherArgsJson.flash_settings?.flash_size) !== "detect" ? validFlasherArgsJson.flash_settings!.flash_size! : "4m",
            flashFreq: notNull(validFlasherArgsJson.flash_settings?.flash_freq),
            binaries: Object.fromEntries(Object.entries(notNull(validFlasherArgsJson.flash_files)).map(([offsetStr, filePath]) => {
                const correctedFilePath = translateFlasherFile(filePath);
                const fileName = path.basename(correctedFilePath);
                manifestBinaries.add(fileName);
                const fileData = FS.readFileSync(path.join(path.dirname(validFlasherArgsPath), correctedFilePath));
                return [fileName, {
                    offset: parseInt(offsetStr, 16),
                    sha256: Crypto.createHash("sha256").update(fileData).digest("hex"),
                    md5: Crypto.createHash("md5").update(fileData).digest("hex")
                }];
            }))
        };

        const collectedBinaries: Set<string> = new Set();
        for (const binPath of binFiles) {
            const fileName = path.basename(binPath);
            collectedBinaries.add(fileName);

            // Skip the following file(s):
            if (fileName.includes("CMakeDetermineCompilerABI")) continue;

            const destPath = path.join(artifactDir, fileName);
            FS.copyFileSync(binPath, destPath);

            const stats = FS.statSync(binPath);
            FS.chmodSync(destPath, stats.mode);
            FS.utimesSync(destPath, stats.atime, stats.mtime);

            console.log(`Collected file for artifact: '${fileName}'`);
        }

        if (![...manifestBinaries].every(i => collectedBinaries.has(i)))
            throw new Error("Collected files did not match that of the manifest")

        FS.writeFileSync(
            path.join(artifactDir, "manifest.json"),
            process.env.GITHUB_ACTIONS === "true" ? JSON.stringify(manifest) : JSON.stringify(manifest, null, 4),
            "utf-8"
        );
        console.log(`Manifest for ${repoRef}: ` + JSON.stringify(manifest, null, 2));
    } finally {
        process.chdir(rootDir);
    }
}

async function main(): Promise<void> {
    if (!process.argv[2])
        process.exit(1);

    const firmwares = JSON.parse(FS.readFileSync("src/lib/assets/firmwares.json", "utf-8")) as TFirmwareDefinition[];
    const firmware = firmwares.find(item => firmwareSourceKey(item) === process.argv[2]);

    if (!firmware) throw new Error(`Firmware definition not found: '${process.argv[2]}'`);

    await compileFirmware(firmware);
}

if (import.meta.main)
    await main();
