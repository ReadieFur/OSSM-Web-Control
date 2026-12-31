export type TFirmwareDefinition = {
    name?: string,
    source: string,
    dependencies?: {
        source: string,
        refFile: string
    }[],
    path?: string,
    env?: string
};

export type TFirmwaresJson = ReadonlyArray<TFirmwareDefinition>;

export function firmwareSourceKey(firmware: TFirmwareDefinition): string {
    let source = firmware.source;
    if (firmware.path) source += `/${firmware.path}`;
    if (firmware.env) source += `#${firmware.env}`;
    return source;
}

export function parseLegacyFirmware(source: string): TFirmwareDefinition {
    const match = source.match(/^([^/#]+\/[^/#]+#[^/#]+)(?:\/([^#]+))?(?:#(.+))?$/);
    if (!match) throw new Error(`Invalid firmware reference format: '${source}'`);

    const [, repoRef, subPath, pioEnv] = match;
    return {
        source: repoRef,
        ...(subPath ? { path: subPath } : {}),
        ...(pioEnv ? { env: pioEnv } : {})
    };
}

export function firmwareDefinitionSignature(firmware: TFirmwareDefinition): string {
    const dependencies = (firmware.dependencies ?? [])
        .map(dependency => [dependency.source, dependency.refFile])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

    return JSON.stringify([
        firmware.name ?? null,
        firmware.source,
        firmware.path ?? null,
        firmware.env ?? null,
        dependencies
    ]);
}
