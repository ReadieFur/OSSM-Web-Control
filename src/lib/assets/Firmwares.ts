import { base } from '$app/paths';
import _firmwaresJson from "$lib/assets/firmwares.json";
import { type FlashModeValues, type FlashFreqValues, type FlashSizeValues } from "esptool-js";
import { type TFirmwaresJson, firmwareSourceKey } from "$lib/assets/FirmwareDefinitions";

const firmwareDefinitions: TFirmwaresJson = _firmwaresJson;

type TNodeFirmwaresManifest = {
    job: string,
    firmwares: Record<string, {
        flashMode: FlashModeValues,
        flashSize: FlashSizeValues,
        flashFreq: FlashFreqValues,
        binaries: Record<string, {
            offset: number,
            sha256: string,
            md5: string
        }>
    }>;
}

export type FirmwaresManifest = {
    buildJob?: string,
    firmwares: Record<string,
        {
            name: string,
            source: {
                author: string,
                repo: string,
                tag?: string,
                subPath?: string,
                pioEnv?: string
            }
        }
        & TNodeFirmwaresManifest["firmwares"][string]
    >
};

export class Firmwares {
    static readonly #basePath = `${base}/firmwares`;

    static #cachedManifest?: FirmwaresManifest;

    static async fetchManifest(useCache = false): Promise<FirmwaresManifest> {
        if (useCache && Firmwares.#cachedManifest)
            return Firmwares.#cachedManifest;

        const response = await fetch(`${Firmwares.#basePath}/manifest.json`);

        if (!response.ok) {
            switch (response.status) {
                case 404:
                    console.warn("Firmware manifest not found");
                    return { firmwares: {} };
                default:
                    throw new DOMException(`Failed to fetch firmware manifest: ${response.status} ${response.statusText}`, "NetworkError");
            }
        }

        const firmwares: FirmwaresManifest["firmwares"] = {};
        const nodeManifest = await response.json() as TNodeFirmwaresManifest;

        // Retains order that is defined in firmwares.json
        for (const definition of firmwareDefinitions) {
            const source = firmwareSourceKey(definition);
            const manifest = nodeManifest.firmwares[source];
            if (!manifest) continue;

            const [repository, tag] = definition.source.split("#");
            const [author, repo] = repository.split("/");

            firmwares[source] = {
                ...manifest,
                name: definition.name ?? repo.replace(/[-_]/g, ' '),
                source: {
                    author,
                    repo,
                    tag,
                    subPath: definition.path,
                    pioEnv: definition.env
                }
            };
        }

        return Firmwares.#cachedManifest = {
            buildJob: nodeManifest.job !== "" ? nodeManifest.job : undefined,
            firmwares
        }
    }

    static sourceToString(sourceObj: FirmwaresManifest["firmwares"][string]["source"]): string {
        let str = `${sourceObj.author}/${sourceObj.repo}#${sourceObj.tag}`;
        if (sourceObj.subPath) str += `/${sourceObj.subPath}`;
        if (sourceObj.pioEnv) str += `#${sourceObj.pioEnv}`;
        return str;
    }

    static getBinaryUri(sourceKey: keyof FirmwaresManifest["firmwares"], fileName: keyof FirmwaresManifest["firmwares"][string]["binaries"]): string {
        return `${this.#basePath}/${encodeURIComponent(sourceKey)}/${fileName}`;
    }
}
