/// <reference types="w3c-web-serial" />
import { SvelteMap, SvelteURL } from "svelte/reactivity";
import { OssmProviderHelpers, SensationType, State, type OssmProvider, type Pattern, type PlayState, type ReactiveSetting } from "./OssmProvider.svelte";
import { type ICancellationToken } from "$lib/ossm-ble-web/dist/ossm-ble-web";
import * as Valence from "$lib/valence/clients/js/index.js";
import { Valence_createSessionWithTokenProvider, type ValenceCatalogEntry, type ValenceControlOwnerSlot, type ValenceEvent, type ValenceEvents, type ValenceNack, type ValencePairGrant, type ValenceSafety, type ValenceSession, type ValenceSessionEvent, type ValenceWelcome } from "./Valence.d"
import * as ValenceRegistryVocab from "$lib/valence/clients/js/generated/registry_vocab.js"
import { serialSocket } from "$lib/valence/clients/provision/link.js";
import { KnownPatterns } from "$lib/utils/KnownPatterns";

export const LOCAL_NETWORK_ACCESS_ERROR = "Local network access is denied";
export const HTTP_CONTEXT_ERROR = "Page must be loaded as http";

const REQUIRED_ACCESS_LEVEL: (typeof Valence.ACCESS)[keyof typeof Valence.ACCESS] = Valence.ACCESS.control;

type ValenceTransportProvider = typeof WebSocket | ReturnType<typeof serialSocket>;

type MotionEntry = {
	field: string;
	key: number;
};

type InitializeInfoCallback = (dialog?: {
	title?: string;
	message?: string;
	extra?: string;
}) => void;

export class ValenceProvider implements OssmProvider, Disposable {
    static async initializeViaWebSocket(
		host: string,
		ct: ICancellationToken,
		infoCb?: InitializeInfoCallback
	): Promise<ValenceProvider> {
		const normalizedHost = host
			.trim()
			.replace(/^wss?:\/\//i, "")
			.replace(/:\d+$/, "")
			.replace(/\/$/, "");
		if (!normalizedHost || /[\s/]/.test(normalizedHost))
			throw new DOMException("Invalid device IP or hostname", "SyntaxError");

		return await ValenceProvider.#initialize(
			new ValenceProvider(normalizedHost, WebSocket),
			ct,
			infoCb
		);
    }

	static async initializeViaSerial(
		port: SerialPort,
		ct: ICancellationToken,
		infoCb?: InitializeInfoCallback
	): Promise<ValenceProvider> {
		return await ValenceProvider.#initialize(
			new ValenceProvider(`serial`, serialSocket(port)),
			ct,
			infoCb
		);
	}

	static async #initialize(
		instance: ValenceProvider,
		ct: ICancellationToken,
		infoCb?: InitializeInfoCallback
	): Promise<ValenceProvider> {
		const ctCb = ct.register(() => instance.disconnect());
		try {
			await instance.begin(infoCb, ct);
			ct.throwIfCancellationRequested();
			return instance;
		} catch (error) {
			try { await instance.disconnect(); } catch { /* Ignore */ }
			throw error;
		} finally {
			ctCb.unregister();
		}
	}

	readonly maxUpdateRateHz = 20;
	state: State = $state(State.Disconnected);
	patterns: SvelteMap<number, Pattern> = new SvelteMap<number, Pattern>();
	readonly settings: SvelteMap<string, ReactiveSetting> = new SvelteMap([
		["home", {
			friendlyName: "Home Rail",
			disabled: true, // default true until state is known
			type: "button",
			icon: "linear_scale",
			action: () => this.#homeRail().catch(console.error)
		}],
		["resume_motion", {
			friendlyName: "Resume Motion",
			disabled: true,
			type: "button",
			icon: "play_arrow",
			action: () => this.#resumeMotion().catch(console.error)
		}]
	]);
	#playState: PlayState = $state({
		patternId: 0,
		depth: 0,
		stroke: 0,
		speed: 0,
		sensation: 0
	});
	get playState(): Readonly<PlayState> { return this.#playState; }
	set playState(playState: PlayState) { this.#updateFromUi(playState); }

	readonly #host: string;
	readonly #transportProvider: ValenceTransportProvider;
    #hasCalledBegin = false;
	#session?: ValenceSession;
	#hubId: string | null = null;
	readonly #pairing: {
		modes: (typeof Valence.PAIRING_MODE)[keyof typeof Valence.PAIRING_MODE],
		sent: boolean,
		roles: (typeof Valence.ACCESS)[keyof typeof Valence.ACCESS]
	} = {
		modes: 0,
		sent: false,
		roles: Valence.ACCESS.watch
	};
	#safety: ValenceSafety | null = null;
	readonly #homing: {
		action?: { channelId: number; key: number; value: number },
		requestPending: boolean,
		inProgress: boolean
	} = {
		action: undefined,
		requestPending: false,
		inProgress: false
	};
	#motion: {
		controlChannel?: number;
		patternState?: MotionEntry;
		runningState?: MotionEntry;
		speedState?: MotionEntry;
		depthState?: MotionEntry;
		strokeState?: MotionEntry;
		sensationState?: MotionEntry;
	} = {};
	#control: {
		sessionId?: number;
		hasOtherOwner?: boolean;
	} = {};

	constructor(host: string, transportProvider: ValenceTransportProvider) {
		this.#host = host;
		this.#transportProvider = transportProvider;
	}

	[Symbol.dispose](): void {
		this.disconnect();
	}

	async begin(infoCb?: InitializeInfoCallback, ct?: ICancellationToken): Promise<void> {
		if (this.#hasCalledBegin)
			throw new DOMException("Begin can only be called once", "OperationError");
		this.#hasCalledBegin = true;
		this.state = State.Reconnecting;

		// Setup connection parameters
		this.#session = Valence_createSessionWithTokenProvider({
			host: this.#host,
			port: 82,
			autoReconnect: this.#transportProvider === WebSocket,
			clientKind: "webui",
			clientName: "OSSM Web Control",
			instanceId: Valence.getInstanceId(),
			subscriptions: [
				[Valence.CH.PATTERN_STATE, 20, Valence.PRIORITY.elevated],
				[Valence.CH.MACHINE_CONFIG, 0, Valence.PRIORITY.normal],
				[Valence.CH.MOTION, 20, Valence.PRIORITY.elevated],
				[Valence.CH.SAFETY, 0, Valence.PRIORITY.critical],
				[Valence.CH.CONTROL_OWNER, 0, Valence.PRIORITY.critical],
				[ValenceRegistryVocab.CORE_CHANNEL.pairing_events, 0, Valence.PRIORITY.critical],
				[ValenceRegistryVocab.CORE_CHANNEL.log, 0, Valence.PRIORITY.background],
				[ValenceRegistryVocab.CORE_CHANNEL.session_events, 0, Valence.PRIORITY.background]
			],
			token: this.#transportProvider === WebSocket ? this.getToken.bind(this) : async () => null,
			WebSocketImpl: this.#transportProvider,
			log: (level: string, ...args: unknown[]) => console.log("[Valence]", level, ...args)
		});

		if (this.#transportProvider === WebSocket) {
			// Detect if the browser will support accessing plain ws from the current browser context
			try {
				if ((await navigator.permissions.query({ name: "local-network-access" as PermissionName })).state === "denied")
					throw new DOMException(LOCAL_NETWORK_ACCESS_ERROR, "NetworkError");
			} catch (error) {
				if (error instanceof DOMException && error.name === "NetworkError" && error.message === LOCAL_NETWORK_ACCESS_ERROR)
					throw error;
	
				// If the browser doesn't support the above query then check if we are on https as the browser will deny the plain ws attempt
				if (new SvelteURL(window.location.href).protocol === "https:")
					throw new DOMException(HTTP_CONTEXT_ERROR, "NetworkError");
			}
		}

		// Create a promise to be resolved once authenticated
		let resolve: (value: void | PromiseLike<void>) => void;
		let reject: (reason?: unknown) => void;
		const promise = new Promise<void>((_resolve, _reject) => { resolve = _resolve; reject = _reject; });

		const setupCallbacks: (() => void)[] = [];
		type SetupCallback<K extends keyof ValenceEvents> = ValenceEvents[K] extends (...args: infer Args) => infer R
			? (...args: [...Args, infoCb?: InitializeInfoCallback]) => R
			: never;
		const registerSetupCallback = <K extends keyof ValenceEvents>(
			event: K,
			setupCallback: SetupCallback<K>
		) => setupCallbacks.push(this.#session!.on(event, (async (...args: Parameters<ValenceEvents[K]>) => {
			try {
				await (setupCallback as (...a: [...Parameters<ValenceEvents[K]>, InitializeInfoCallback | undefined]) => unknown)(...args, infoCb);

				if (this.#pairing.roles >= REQUIRED_ACCESS_LEVEL && this.#session?.isLive)
                    resolve();
			} catch (error) {
				try { this.#session?.close(); } catch { /* Ignore */ }
                reject(error);
			}
		}) as unknown as ValenceEvents[K]));

		// Install any setup & multi-lifecycle-stage callbacks here:
		const ctCb = ct?.register(() => reject(new DOMException("Connection cancelled", "AbortError")));
		registerSetupCallback("welcome", this.#setup_onWelcome.bind(this));
		registerSetupCallback("pairGrant", this.#setup_onPairGrant.bind(this));
		registerSetupCallback("event", this.#setup_onEvent.bind(this));
		registerSetupCallback("live", () => {}); // Used to check for when the session is ready
		// If the connection closes before we have setup then consider it a failure
		registerSetupCallback("close", () => reject(new DOMException("Valence connection closed", "NetworkError")));
		this.#session.on("safety", this.#onSafety.bind(this));
		this.#session.on("live", this.#onLive.bind(this));
		this.#session.on("catalog", this.#onCatalog.bind(this));
		this.#session.on("state", this.#onState.bind(this));
		this.#session.on("control-owner", this.#onControlOwner.bind(this));
		this.#session.on("event", this.#onEvent.bind(this));
		this.#session.on("sessionEvent", this.#onSessionEvent.bind(this));
		this.#session.on("close", this.#onClose.bind(this));

		// Begin the session lifecycle & await for ready
		try {
			ct?.throwIfCancellationRequested();
			this.#session.connect();

			// Wait for setup (authentication) to complete
			await promise;

			// Install any post-setup callbacks here:
			this.#session?.on("welcome", this.#onWelcome.bind(this));
		} finally {
			ctCb?.unregister();
			// Unregister any setup-only callbacks
			setupCallbacks.splice(0).forEach(unregister => unregister());
		}
	}

	async getToken(host: string, origin: { host: string; port?: number; http?: number }): Promise<Uint8Array | null> {
		try {
			// #region Device ID lookup
			// First identify the device's ID so we can match it to a possible known set of credentials
			const probe = Valence.createSession({
				host,
				port: 82,
				clientKind: "webui",
				clientName: "OSSM Web Control discovery",
				autoCatalog: false,
				autoReconnect: false
			}) as ValenceSession;

			let fetchHubIdTimeout: number | undefined;
			try {
				this.#hubId = await new Promise((resolve, reject) => {
					fetchHubIdTimeout = window.setTimeout(
						() => reject(new DOMException("Valence identity lookup timed out", "TimeoutError")),
						1_000
					);
	
					probe.on("welcome", (info) => {
						resolve(info.identity?.hub_instance_id ?? null);
					});
	
					probe.on("close", () => {
						reject(new DOMException("Valence identity lookup failed", "NetworkError"));
					});
	
					probe.connect();
			   });
			} finally {
				window.clearTimeout(fetchHubIdTimeout);
				probe.close();
			}
			// #endregion

			// #region Credential lookup
			// Second we look up for an existing credential
			/* If the ID is null (docs say to account for this) then store against the hostname.
			 * Otherwise if we did manage to fetch the device ID then we will store tokens against this
			 * The benefit of this method is that if the device address changes, we will still be able to match the correct existing token.
			 */
			const token = Valence.getPairedToken(ValenceProvider.#getTokenKey(this.#hubId, origin));
			if (token) return token;

			// If no token was stored then create a UI token (single-use but gets paired to the hubId later with setPairedToken)
			/* A UI token is often sufficient enough for auth:control unless the machine hasn't been setup yet.
			 * Using the UI token is better since it wont saturate the devices trust ledger list if multiple sessions are opened
			 * This won't work though because browsers block the request due to CORS :/ (kept for future)
			 */
			return await Valence.mintUiToken(origin);
			// #endregion
		} catch (error) {
			const failure =
				error instanceof DOMException
					? error
					: new DOMException(`Valence credential lookup failed: ${error}`, "NetworkError");
			// this.#failConnection?.(failure);
			this.#session?.close();
			throw failure;
		}
	}

	async disconnect(): Promise<void> {
		this.state = State.Disconnected;
		this.#session?.close();
	}

	// #region Setup callbacks
	async #setup_onWelcome(info: ValenceWelcome, infoCb?: InitializeInfoCallback): Promise<void> {
		if (this.#transportProvider !== WebSocket) {
			this.#hubId = info.identity?.hub_instance_id ?? null;
			if ((info.roles ?? Valence.ACCESS.watch) < REQUIRED_ACCESS_LEVEL)
				throw new DOMException("Serial session does not have required access", "InvalidAccessError");
		}

		this.#control.sessionId = info.sessionId;

		this.#pairing.roles = info.roles ?? Valence.ACCESS.watch;
		this.#pairing.modes = info.pairingModes ?? 0;

		if (this.#pairing.roles >= REQUIRED_ACCESS_LEVEL || this.#pairing.sent) return;

		if (this.#pairing.modes & (Valence.PAIRING_MODE.knock_approve | Valence.PAIRING_MODE.push_to_pair)) {
			this.#setup_sendPairReq(infoCb);
		} else {
			infoCb?.({
				title: "Manual pairing required",
				message: "Open pairing mode in Phosphor or hold the pair on the device for 5s"
			});
		}
	}

	async #setup_onPairGrant(grant: ValencePairGrant, infoCb?: InitializeInfoCallback): Promise<void> {
		if (grant?.role != null)
			this.#pairing.roles = grant.role;

		if (this.#pairing.roles < REQUIRED_ACCESS_LEVEL) {
			// Clear possible stored token if permissions are invalid (allows for new token generation on next attempt, stops device from discarding request after denial)
			if (this.#session) Valence.clearPairedToken(ValenceProvider.#getTokenKey(this.#hubId, this.#session.origin));
			throw new DOMException("Pairing was accepted without required access", "InvalidAccessError");
		}

		// Only save token if the permissions were granted
		if (grant.token && this.#session?.origin)
			Valence.setPairedToken(ValenceProvider.#getTokenKey(this.#hubId, this.#session.origin), grant.token);

		infoCb?.(); // Clear info
	}

	async #setup_onEvent(event: ValenceEvent, infoCb?: InitializeInfoCallback): Promise<void> {
		if (event.channel !== ValenceRegistryVocab.CORE_CHANNEL.pairing_events)
			return;

		switch (event.kind) {
			case Valence.PAIRING_EVENT_KIND.window_opened:
				this.#setup_sendPairReq(infoCb);
				break;
			case Valence.PAIRING_EVENT_KIND.denied:
			case Valence.PAIRING_EVENT_KIND.expired:
				if (
					event.body?.instance_id instanceof Uint8Array
					&& Valence.bytesEqual(event.body.instance_id, Valence.getInstanceId())
				) {
					throw new DOMException(
						event.kind === Valence.PAIRING_EVENT_KIND.denied
							? "Valence pairing was denied"
							: "Valence pairing request expired",
						"InvalidAccessError"
					);
				}
				break;
		}
	}
	// #endregion

	// #region Lifecycle callbacks
	async #onWelcome(info: ValenceWelcome): Promise<void> {
		if (this.#control.sessionId !== info.sessionId) {
			this.#control = {
				sessionId: info.sessionId,
				hasOtherOwner: undefined
			};
		}

		if ((info.identity?.hub_instance_id ?? null) !== this.#hubId
			|| (info.roles ?? Valence.ACCESS.watch) < REQUIRED_ACCESS_LEVEL
		){
			await this.disconnect();
			return;
		}

		this.#updateConnectionState();
	}

	#onSafety(safety: ValenceSafety | null): void {
		this.#safety = safety;
		this.#updateConnectionState();
	}

	#onLive(): void {
		this.#updateConnectionState();
	}

	#onCatalog(entries: ValenceCatalogEntry[]): void {
		this.#homing.action = undefined;

		for (const entry of entries) {
			if (entry.clsName !== "INTENT") continue;

			// Get homing intent
			for (const field of entry.schema ?? []) {
				if (field.role !== "action.home" || !field.options) continue;

				const value = field.options.findIndex(option => option.toLowerCase() === "home");
				if (value < 0) continue;

				this.#homing.action = { channelId: entry.id, key: field.key, value };
				break;
			}

			if (this.#homing.action) break;
		}

		// #region Motion
		this.patterns.clear();
		
		const patternEntry = entries.find(entry => entry.id === Valence.CH.PATTERN_STATE);
		const patternField = patternEntry?.layout?.find(field => field.role === "pattern.select" || field.name === "pattern");
		const findControlEntry = (tag: string): MotionEntry | undefined => {
			const field = patternEntry?.layout?.find(field => field.role === `pattern.${tag}` || field.name === tag);
			return field?.name && field.settingKey !== undefined
				? { field: field.name, key: field.settingKey }
				: undefined;
		};

		this.#motion = {
			controlChannel: patternEntry?.settingChannel,
			patternState: patternField?.name && patternField.settingKey !== undefined
				? { field: patternField.name, key: patternField.settingKey }
				: undefined,
			runningState: findControlEntry("running"),
			speedState: findControlEntry("speed"),
			depthState: findControlEntry("depth"),
			strokeState: findControlEntry("stroke"),
			sensationState: findControlEntry("sensation")
		};

		for (const [id, name] of (patternField?.options ?? []).entries()) {
			const known = [...KnownPatterns.values()].find(pattern => pattern.name.trim().toLowerCase() === name.trim().toLowerCase());

			this.patterns.set(id, known
				? { ...known, name }
				: {
					name,
					description: "",
					sensationType: SensationType.Normal
				}
			);
		}
		// #endregion
	}

	#onState(channelId: number, sample: Record<string, unknown>): void {
		// #region Motion
		if (channelId === Valence.CH.PATTERN_STATE) {
			const getField = (entry?: MotionEntry) => entry ? (entry.field ? sample[entry.field] : undefined) : undefined;
			const patternId = getField(this.#motion.patternState);
			const speed = getField(this.#motion.runningState) ? getField(this.#motion.speedState) : 0;
			const depth = getField(this.#motion.depthState);
			const stroke = getField(this.#motion.strokeState);
			const sensation = getField(this.#motion.sensationState);

			const insertIf = <K extends keyof PlayState>(key: K, value: unknown /*PlayState[K]*/, condition: boolean): { [P in K]?: PlayState[P] } => {
				return condition
					? ({ [key]: value } as { [P in K]?: PlayState[P] })
					: {};
			};
			this.#playState = {
				...this.#playState,
				...insertIf("patternId", patternId, typeof patternId === "number" && Number.isInteger(patternId) && this.patterns.has(patternId)),
				...insertIf("speed", speed, typeof speed === "number" && Number.isFinite(speed)),
				...insertIf("depth", depth, typeof depth === "number" && Number.isFinite(depth)),
				...insertIf("stroke", stroke, typeof stroke === "number" && Number.isFinite(stroke)),
				...insertIf("sensation", sensation, typeof sensation === "number" && Number.isFinite(sensation)),
			};
			return;
		}
		// #endregion

		if (channelId !== Valence.CH.MOTION) return;

		// #region Homing
		const flags = sample.flags_bits;
		if (typeof flags !== "object" || flags === null || !("homing" in flags))
			return;

		if (typeof flags.homing !== "boolean") return;

		this.#homing.inProgress = flags.homing;
		this.#updateConnectionState();
		// #endregion
	}

	#onControlOwner(owners: ValenceControlOwnerSlot[]): void {
		this.#control.hasOtherOwner = owners.some(owner =>
			owner.owner !== 0
			&& (this.#control.sessionId === undefined || owner.owner !== this.#control.sessionId)
		);

		this.#updateConnectionState();
	}

	#onEvent(event: ValenceEvent): void {
		if (event.channel === ValenceRegistryVocab.CORE_CHANNEL.log) {
			if (event.body
				&& typeof event.body.level === "number"
				&& typeof event.body.tag === "string"
				&& typeof event.body.message === "string"
				&& typeof event.body.hub_ms === "number"
			) {
				const message = `[${(event.body.hub_ms / 1000).toFixed(2)}s]`
					+ ` [${event.body.tag}]` 
					+ ` ${event.body.message}`;

				if (event.body.level >= ValenceRegistryVocab.LOG_LEVEL.error) console.error(message);
				else if (event.body.level === ValenceRegistryVocab.LOG_LEVEL.warn) console.warn(message);
				else console.log(message);
			} else {
				console.warn("Invalid Valence log event", event);
			}
		}
	}

	#onSessionEvent(event: ValenceSessionEvent): void {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		console.log(`[${new Date().toLocaleTimeString()}] [Valence]`, event);
	}

	#onClose(): void {
		this.#safety = null;
		this.#homing.action = undefined;
		this.#homing.inProgress = false;
		this.#motion = {};
		this.#control = {};

		this.#updateConnectionState();
		if (this.state !== State.Disconnected)
			this.state = this.#transportProvider === WebSocket ? State.Reconnecting : State.Disconnected;
	}
	// #endregion

	// #region UI methods
	async #homeRail(): Promise<void> {
		if (!this.#session?.isLive)
			throw new DOMException("Valence session is not live", "InvalidStateError");
		if (!this.#homing.action)
			throw new DOMException("Device does not expose a home action", "NotSupportedError");
		if (!this.#safety)
			throw new DOMException("Valence safety state is unavailable", "InvalidStateError");
		if (!this.#session.canUse(this.#homing.action.channelId, this.#homing.action.key, this.#homing.action.value))
			throw new DOMException("Session cannot home this device", "InvalidAccessError");
		if (this.#homing.requestPending)
			throw new DOMException("Home request is already pending", "InvalidStateError");

		this.#homing.requestPending = true;
		try {
			if (this.#safety.estopLatched)
				await this.#session.sendSafetyIntent(Valence.SAFETY_OP.release, { timeoutMs: 3000 });

			if (!this.#session?.isLive || !this.#homing.action)
				throw new DOMException("Valence session closed before homing", "InvalidStateError");

			await this.#session.sendIntent(
				this.#homing.action.channelId,
				{ [this.#homing.action.key]: this.#homing.action.value },
				{ timeoutMs: 3000 }
			);
		} finally {
			this.#homing.requestPending = false;
		}
	}

	async #updateFromUi(newPlayState: PlayState): Promise<void> {
		// #region Stop motion (owned->speed0 & unowned->pause)
		if (newPlayState.speed === 0) {
			if (!this.#session?.isLive) {
				console.error("Cannot stop Valence without a live session.");
				return;
			}

			const ownsClassic = this.#control.sessionId !== undefined && this.#session.state.controlOwner?.some(owner =>
				owner.kind === ValenceRegistryVocab.SOURCE_KIND.classic
				&& owner.owner === this.#control.sessionId
			);
			const hasOwner = this.#session.state.controlOwner?.some(owner => owner.owner !== 0);

			try {
				// If we own the control then just set speed to 0
				if (ownsClassic && this.#motion.controlChannel !== undefined && this.#motion.speedState && this.#motion.runningState) {
					await this.#session.sendIntent(this.#motion.controlChannel, { [this.#motion.speedState.key]: 0 }, { timeoutMs: 500 });
					if (!this.#session?.isLive) throw new Error("Valence session closed while stopping.");
					await this.#session.sendIntent(this.#motion.controlChannel, { [this.#motion.runningState.key]: false }, { timeoutMs: 500 });
				} else if (hasOwner !== false) {
					// If we don't own the control then send a pause intent (must be resumed from a fat client for now)
					await this.#session.sendSafetyIntent(Valence.SAFETY_OP.pause);
				}
			} catch (error) {
				console.error("Failed to stop Valence motion:", error);
				if (this.#session?.isLive) this.#session.subscribe([[Valence.CH.PATTERN_STATE, 20, Valence.PRIORITY.elevated]]);
				return;
			}
		}
		// #endregion

		const diff = OssmProviderHelpers.getPlayStateChanges(this.#playState, newPlayState);

		const oldRange = OssmProviderHelpers.depthAndStrokeToRange(this.#playState.depth, this.#playState.stroke);
		const newRange = OssmProviderHelpers.depthAndStrokeToRange(newPlayState.depth, newPlayState.stroke);
		const rangeDiff: Partial<{ from: number, to: number }> = {};
		for (const key of Object.keys(oldRange) as (keyof typeof oldRange)[])
			if (oldRange[key] !== newRange[key]) rangeDiff[key] = newRange[key];

		if (Object.keys(diff).length === 0 && Object.keys(rangeDiff).length === 0) return;
		if (!this.#session?.isLive || this.#motion.controlChannel === undefined) {
			console.error("Cannot update Valence motion controls without a live session and control channel.");
			return;
		}

		const shouldWritePattern = diff.patternId !== undefined;
		const shouldWriteSpeed = diff.speed !== undefined;
		const shouldWriteRange = rangeDiff.from !== undefined || rangeDiff.to !== undefined;
		const shouldWriteSensation = diff.sensation !== undefined;

		if (
			(shouldWritePattern && !this.#motion.patternState)
			|| (shouldWriteSpeed && (!this.#motion.speedState || !this.#motion.runningState))
			|| (shouldWriteRange && (!this.#motion.depthState || !this.#motion.strokeState))
			|| (shouldWriteSensation && !this.#motion.sensationState)
		) {
			console.error("Valence catalog does not expose the requested motion controls.");
			return;
		}

		const oldState = { ...this.#playState };
		const session = this.#session;
		const controlChannel = this.#motion.controlChannel;
		this.#playState = newPlayState;

		const applyPattern = async () => {
			if (diff.patternId !== undefined && this.#motion.patternState)
				await session.sendIntent(controlChannel, { [this.#motion.patternState.key]: diff.patternId }, { timeoutMs: 500 });
		};
		const applySpeed = async () => {
			if (diff.speed === undefined || !this.#motion.speedState || !this.#motion.runningState) return;

			if (diff.speed === 0) {
				// Stop pattern (release control) when speed is 0
				await session.sendIntent(controlChannel, { [this.#motion.speedState.key]: 0 }, { timeoutMs: 500 });
				await session.sendIntent(controlChannel, { [this.#motion.runningState.key]: false }, { timeoutMs: 500 });
				return;
			}

			await session.sendIntent(controlChannel, { [this.#motion.runningState.key]: true }, { timeoutMs: 500 });
			await session.sendIntent(controlChannel, { [this.#motion.speedState.key]: diff.speed }, { timeoutMs: 500 });
		};
		const applyRange = async () => {
			if (shouldWriteRange && this.#motion.depthState && this.#motion.strokeState)
				await session.sendIntent(controlChannel, {
					[this.#motion.depthState.key]: newPlayState.depth,
					[this.#motion.strokeState.key]: newPlayState.stroke
				}, { timeoutMs: 500 });
		};
		const applySensation = async () => {
			if (diff.sensation !== undefined && this.#motion.sensationState)
				await session.sendIntent(controlChannel, { [this.#motion.sensationState.key]: diff.sensation }, { timeoutMs: 500 });
		};

		const isDecreasingSpeed = newPlayState.speed < oldState.speed;

		try {
			await applyPattern();
			if (isDecreasingSpeed) {
				await applySpeed();
				await applyRange();
			} else {
				await applyRange();
				await applySpeed();
			}
			await applySensation();
		} catch (error) {
			console.warn("Failed to update device controls from UI:", error);
			// Re-subscribing to PATTERN_STATE causes the device to send the state again, we use this to re-sync device state on a failed update
			if (session.isLive) session.subscribe([[Valence.CH.PATTERN_STATE, 20, Valence.PRIORITY.elevated]]);
		}
	}

	async emergencyStop(): Promise<void> {
		if (!this.#session) throw new DOMException("Valence session is unavailable", "InvalidStateError");
		await this.#session.assertEstop();
	}
	// #endregion

	// #region Helpers
	#updateConnectionState(): void {
		OssmProviderHelpers.updateSetting(this.settings, "home", {
			disabled: !this.#session?.isLive
				|| this.#homing.inProgress
				|| this.#homing.requestPending
				|| this.#control.hasOtherOwner !== false
		});
		OssmProviderHelpers.updateSetting(this.settings, "resume_motion", {
			disabled: !this.#session?.isLive
				|| this.#safety?.paused !== true
				|| this.#safety.estopLatched
				|| this.#safety.homeRequired
				|| this.#homing.inProgress
		});

		if (!this.#session?.isLive) return;

		if (this.#safety?.estopLatched) {
			this.state = State.EmergencyStop;
		} else if (this.#homing.inProgress) {
			this.state = State.Calibrating;
		} else if (this.#safety?.homeRequired) {
			this.state = State.EmergencyStop;
		} else {
			this.state = this.#safety?.paused || this.#control.hasOtherOwner !== false
				? State.Connected
				: State.Ready;
		}
	}

	async #resumeMotion(): Promise<void> {
		if (!this.#session?.isLive)
			throw new DOMException("Valence session is not live", "InvalidStateError");
		if (!this.#safety)
			throw new DOMException("Valence safety state is unavailable", "InvalidStateError");
		if (this.#safety.estopLatched || this.#safety.homeRequired || this.#homing.inProgress)
			throw new DOMException("Release ESTOP and complete homing before resuming", "InvalidStateError");
		if (!this.#safety.paused) return;

		let resolveUnpaused!: () => void;
		let rejectUnpaused!: (reason: unknown) => void;
		const unpausedPromise = new Promise<void>((resolve, reject) => { resolveUnpaused = resolve; rejectUnpaused = reject; });
		const unmounts: (() => void)[] = [];
		unmounts.push(this.#session.on("safety", safety => { if (safety && !safety.paused) resolveUnpaused(); }));
		unmounts.push(this.#session.on("close", () => rejectUnpaused(new DOMException("Session closed before resume was confirmed", "NetworkError"))));
		const timeout = window.setTimeout(() => rejectUnpaused(new DOMException("Resume was not confirmed by safety state", "TimeoutError")), 3000);

		try {
			await Promise.all([
				this.#session.sendSafetyIntent(Valence.SAFETY_OP.resume, { timeoutMs: 3000 }),
				unpausedPromise
			]);
		} finally {
			window.clearTimeout(timeout);
			unmounts.forEach(unmount => unmount());
		}
	}

	#setup_sendPairReq(infoCb?: InitializeInfoCallback): void {
		if (this.#pairing.sent) return;
		
		if (!this.#session?.sendPairReq({ role: REQUIRED_ACCESS_LEVEL }))
			throw new DOMException("Unable to send pairing request", "NetworkError");
		this.#pairing.sent = true;

		infoCb?.({
			title: "Pairing request sent",
			message: "Approve it in Phosphor or press Pair on the device."
		});
	}

	static #getTokenKey(hubId: string | null, origin: { host: string; port?: number }) {
		if (hubId) return `valence.hub-id.${hubId}`;
		return origin.host + (origin.port && origin.port !== 82 ? `:${origin.port}` : '');
	}
	// #endregion
}
