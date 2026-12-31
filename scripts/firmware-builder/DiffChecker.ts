#!/usr/bin/env npx ts-node
import * as FS from "fs";
import { runCmd } from "./Common.js";
import {
    type TFirmwareDefinition,
    type TFirmwaresJson,
    firmwareSourceKey,
    parseLegacyFirmware,
    firmwareDefinitionSignature
} from "../../src/lib/assets/FirmwareDefinitions.js";

const JSON_PATH = "src/lib/assets/firmwares.json";

function getDefinitions(data: ReadonlyArray<TFirmwareDefinition | string>): TFirmwaresJson {
    return data.map(firmware => typeof firmware === "string" ? parseLegacyFirmware(firmware) : firmware);
}

function getDefinitionMap(data: TFirmwaresJson): Map<string, TFirmwareDefinition> {
    const result = new Map<string, TFirmwareDefinition>();

    for (const firmware of data) {
        const source = firmwareSourceKey(firmware);
        if (result.has(source)) throw new Error(`Duplicate firmware source: '${source}'`);
        result.set(source, firmware);
    }

    return result;
}

async function getBaseJson(): Promise<TFirmwaresJson> {
    let baseRev = process.env.ACT ? "HEAD" : "HEAD~1"; // Use uncommitted changes on ACT (HEAD)

    if (process.env.GITHUB_ACTIONS === "true") {
        if (process.env.GITHUB_EVENT_NAME === "pull_request") {
            await runCmd(["git", "fetch", "origin", "main"], false);
            baseRev = "origin/main";
        } else if (process.env.GITHUB_EVENT_NAME === "push" && process.env.GITHUB_EVENT_PATH && FS.existsSync(process.env.GITHUB_EVENT_PATH)) {
            const beforeSha = JSON.parse(FS.readFileSync(process.env.GITHUB_EVENT_PATH, "utf-8"))?.before;
            if (beforeSha && beforeSha !== "0000000000000000000000000000000000000000")
                baseRev = beforeSha;
        }
    }

    const result = await runCmd(["git", "show", `${baseRev}:${JSON_PATH}`], true);
    return getDefinitions(JSON.parse(result.stdout));
}

export async function main(): Promise<void> {
    if (!FS.existsSync(JSON_PATH)) {
        console.log(`JSON path not found: '${JSON_PATH}'`);
        process.exit(1);
    }

    const currentData = getDefinitionMap(getDefinitions(JSON.parse(FS.readFileSync(JSON_PATH, "utf-8"))));
    const baseData = getDefinitionMap(await getBaseJson());

    const resultPayload: {
        changed: string[],
        unchanged: string[],
        removed: string[],
        all: string[],
    } = {
        changed: [],
        unchanged: [],
        removed: [],
        all: []
    };

    for (const [source, firmware] of currentData) {
        resultPayload.all.push(source);

        const baseFirmware = baseData.get(source);
        if (!baseFirmware || firmwareDefinitionSignature(firmware) !== firmwareDefinitionSignature(baseFirmware))
            resultPayload.changed.push(source);
        else
            resultPayload.unchanged.push(source);
    }

    for (const source of baseData.keys()) {
        if (!currentData.has(source))
            resultPayload.removed.push(source);
    }

    console.log("Firmware diff result: " + JSON.stringify(resultPayload, null, 2));

    if (process.env.GITHUB_OUTPUT)
        FS.appendFileSync(process.env.GITHUB_OUTPUT, `firmwares_payload=${JSON.stringify(resultPayload)}\n`);
}

if (import.meta.main)
    await main();
