// The Valence library has a lot of mismatched types or shadowed returns, so I am including this file with fixed (part generated) annotations

import * as Valence from "$lib/valence/clients/js/index.js";

export interface ValenceEvents {
	open: () => void;
	welcome: (info: ValenceWelcome) => void;
	catalog: (
		entries: ValenceCatalogEntry[],
		channelMap: Map<number, ValenceCatalogEntry>,
		meta: ValenceCatalogMeta
	) => void;
	withdrawn: (channelId: number) => void;
	degraded: (info: Record<string, unknown>) => void;
	ready: (info: { etag: Uint8Array; cached: boolean }) => void;
	live: () => void;
	grant: (grants: ValenceGrant[]) => void;
	publishGrant: (grants: ValencePublishGrant[]) => void;
	state: (channelId: number, sample: Record<string, unknown>, receivedAt: number) => void;
	safety: (safety: ValenceSafety) => void;
	"control-owner": (owners: ValenceControlOwnerSlot[]) => void;
	echo: (echo: {
		intentId: number;
		cfgGen: number;
		applied: Record<string, unknown>;
		rebootInMs?: number;
	}) => void;
	nack: (nack: ValenceNack) => void;
	event: (event: ValenceEvent) => void;
	sessionEvent: (event: ValenceSessionEvent) => void;
	clock: (sync: { offsetUs: number; rttUs: number }) => void;
	pairGrant: (grant: ValencePairGrant) => void;
	error: (error: ValenceError) => void;
	close: (close: ValenceClose) => void;
	admission: (admission: ValenceAdmission) => void;
};

/* Mirrors the session handle returned by $lib/valence/clients/js/session.js
 * The library's @returns {Object} prevents TypeScript from inferring this type
 */
export type ValenceSession = {
	connect(): void;
	close(code?: number): void;
	on<K extends keyof ValenceEvents>(event: K, callback: ValenceEvents[K]): () => void;
	// on(event: string, callback: (...args: unknown[]) => void): () => void;
	off(event: string, callback: (...args: unknown[]) => void): void;
	subscribe(wishes: [number, number, number][]): void;
	publish(wishes: [number, number, number?][], options?: { timeoutMs?: number }): Promise<object[]>;
	publishSamples(channelId: number, samples: object | object[], options?: { anchor?: number; offsetsUs?: number[]; periodUs?: number }): { seq: number; n: number };
	publishSegment(channelId: number, segments: object | object[], options?: { anchor?: number; offsetsUs?: number[] }): { seq: number; n: number };
	requestCatalog(): void;
	fetchBlob(options: { ns?: number; storeId: number; slot: number; generation?: number; expectDigest?: Uint8Array; signal?: AbortSignal }): Promise<{ ns: number; storeId: number; slot: number; generation: number; bytes: Uint8Array }>;
	syncClock(timeoutMs?: number): Promise<{ offsetUs: number; rttUs: number } | null>;
	hubNowUs(): number;
	sendPairReq(options?: { role?: number }): boolean;
	sendIntent(channelId: number, fields: ValenceIntentFields, options?: ValenceIntentOptions): Promise<ValenceIntentResult>;
	sendMove(positionMm: number, bypass?: boolean, options?: ValenceIntentOptions): Promise<ValenceIntentResult>;
	sendConfigSet(fields: ValenceIntentFields, options?: ValenceIntentOptions): Promise<ValenceIntentResult>;
	sendPatternCmd(fields: ValenceIntentFields, options?: ValenceIntentOptions): Promise<ValenceIntentResult>;
	sendModesSet(fields: ValenceIntentFields, options?: ValenceIntentOptions): Promise<ValenceIntentResult>;
	sendHome(op?: number, options?: ValenceIntentOptions): Promise<ValenceIntentResult>;
	sendSafetyIntent(op: number, options?: ValenceIntentOptions): Promise<ValenceIntentResult>;
	sendTrialOp(op: number, options?: ValenceIntentOptions): Promise<ValenceIntentResult>;
	assertEstop(): Promise<object>;
	assertEstopRaw(cause?: number): void;
	schemaFor(channelId: number): ReturnType<typeof import("$lib/valance/clients/js/catalog.js").schemaByKey>;
	optionAccessFor(channelId: number, key: number, value: number): ReturnType<typeof import("$lib/valance/clients/js/catalog.js").optionAccessFor>;
	canUse(channelId: number, key: number, value: number): boolean;
	readonly state: Readonly<Record<string, unknown> & { controlOwner: ValenceControlOwnerSlot[] | null }>;
	readonly phase: string;
	readonly isLive: boolean;
	readonly catalog: { id: number; schema?: { name: string; key: number }[] }[] | null;
	readonly catalogBytes: Uint8Array | null;
	readonly channelMap: Map<number, unknown> | null;
	readonly instanceId: Uint8Array;
	readonly identity: unknown;
	readonly host: string;
	readonly origin: { host: string; port: number; http: number | undefined };
};

type ValenceIntentFields = Record<number, number | boolean | string | Uint8Array>;
type ValenceIntentOptions = { timeoutMs?: number; precondition?: number; takeover?: boolean; trial?: boolean };
type ValenceIntentResult = { applied: object; intentId: number; cfgGen: number };

// The runtime accepts a per-connect token provider, though session.js types token as bytes only
export const Valence_createSessionWithTokenProvider = Valence.createSession as unknown as (
	options: Omit<NonNullable<Parameters<typeof Valence.createSession>[0]>, "token"> & {
		token: (
			host: string,
			origin: { host: string; port?: number; http?: number }
		) => Promise<Uint8Array | null>;
	}
) => ValenceSession;

export type ValenceWelcome = {
	sessionId: number;
	bootId?: unknown;
	cfgGen?: number;
	catalogEtag?: Uint8Array;
	identity: { hub_instance_id: string | null } | null;
	roles: number;
	deadmanMs?: number;
	deadmanPolicy?: unknown;
	limits?: unknown;
	pairingModes: number;
	endpoint?: unknown;
};

export type ValencePairGrant = { token: Uint8Array; role: number; trust: number };

export type ValenceError = { kind: string; code?: number; codeName?: string; detail?: string; [key: string]: unknown };

export type ValenceClose = { code: number | undefined; reason: string | undefined; willReconnect: boolean };

export type ValenceAdmission = Record<string, unknown>;

export type ValenceEvent = {
	channel: number;
	channelName: string | null;
	kind: number;
	seqOfState: number | null;
	timestamp: number | null;
	body: Record<string, unknown> | null;
};

export type ValenceSessionEvent = {
	kind: "goodbye";
	channel: number;
	code: number | null | undefined;
	codeName: string;
	retryAfterMs: number | null | undefined;
} | {
	kind: "estop";
	cause: number;
	origin: number;
};

export type ValenceNack = {
	code: number;
	name: string;
	channel: number;
	detail: string | null;
	intentId: number | null;
	intentSeq: number | null;
	retryAfterMs: number | null;
};

export type ValenceCatalogField = {
    name: string;
    key: number;
    role?: string;
    options?: string[];
    settingKey?: number;
};

export type ValenceCatalogEntry = {
    id: number;
    clsName: string;
    layout?: ValenceCatalogField[] | null;
    schema?: ValenceCatalogField[] | null;
    settingChannel?: number;
};

export type ValenceSafety = {
    estopLatched: boolean;
    paused: boolean;
    homeRequired: boolean;
};

export type ValenceControlOwnerSlot = {
    src: number;
    owner: number;
    kind: number | null;
    clientKind: string;
    clientName: string;
};
