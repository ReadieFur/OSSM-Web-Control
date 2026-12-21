import { SvelteMap, type SvelteSet } from "svelte/reactivity";
import { State, type OssmProvider, type Pattern, type PlayState, type ReactiveSetting } from "./OssmProvider.svelte";
import { type ICancellationToken } from "$lib/ossm-ble-web/dist/ossm-ble-web";
import * as Valence from "$lib/valence/clients/js/index.js";
import { Valence_createSessionWithTokenProvider, type ValenceEvent, type ValenceEvents, type ValenceNack, type ValencePairGrant, type ValenceSession, type ValenceWelcome } from "./Valence.d"
import * as ValenceRegistryVocab from "$lib/valence/clients/js/generated/registry_vocab.js"
import { isDevMode } from "$lib/utils/Helpers.svelte";

const REQUIRED_ACCESS_LEVEL: (typeof Valence.ACCESS)[keyof typeof Valence.ACCESS] = Valence.ACCESS.control;

export class ValenceProvider implements OssmProvider, Disposable {
    static async initializeViaWebSocket(
		host: string,
		ct: ICancellationToken,
		onStatus?: (message: string) => void
	): Promise<ValenceProvider> {
		const normalizedHost = host
			.trim()
			.replace(/^wss?:\/\//i, "")
			.replace(/:\d+$/, "")
			.replace(/\/$/, "");
		if (!normalizedHost || /[\s/]/.test(normalizedHost))
			throw new DOMException("Invalid device IP or hostname", "SyntaxError");

        const instance = new ValenceProvider(normalizedHost);
		const ctCb = ct.register(() => instance.disconnect());
		try {
			await instance.begin(ct);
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
	settings?: SvelteSet<ReactiveSetting> | undefined;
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

	constructor(host: string) {
		this.#host = host;
	}

	[Symbol.dispose](): void {
		this.disconnect();
	}

	async begin(ct?: ICancellationToken): Promise<void> {
		if (this.#hasCalledBegin)
			throw new DOMException("Begin can only be called once", "OperationError");
		this.#hasCalledBegin = true;
		this.state = State.Reconnecting;

		// Setup connection parameters
		this.#session = Valence_createSessionWithTokenProvider({
			host: this.#host,
			port: 82,
			autoReconnect: true,
			clientKind: "webui",
			clientName: "OSSM Web Control",
			instanceId: Valence.getInstanceId(),
			subscriptions: [
				[Valence.CH.PATTERN_STATE, 20, Valence.PRIORITY.elevated],
				[Valence.CH.MACHINE_CONFIG, 0, Valence.PRIORITY.normal],
				[Valence.CH.MOTION, 20, Valence.PRIORITY.elevated],
				[Valence.CH.SAFETY, 0, Valence.PRIORITY.critical],
				[Valence.CH.CONTROL_OWNER, 0, Valence.PRIORITY.critical],
				[ValenceRegistryVocab.CORE_CHANNEL.pairing_events, 0, Valence.PRIORITY.critical]
			],
			token: this.getToken.bind(this),
			log: (level: string, area: string, message: unknown) => {
				if (isDevMode) console[level === "error" ? "error" : "log"]("Valence", area, message);
			}
		});

		// Create a promise to be resolved once authenticated
		let resolve: (value: void | PromiseLike<void>) => void;
		let reject: (reason?: unknown) => void;
		const promise = new Promise<void>((_resolve, _reject) => { resolve = _resolve; reject = _reject; });

		// Register callbacks
		const setupHooks: (() => void)[] = [];
		const installLiveCallbacks: (() => void)[] = [];
		const registerWithSetupHook = <K extends keyof ValenceEvents>(
			event: K,
			base: ValenceEvents[K] | readonly ValenceEvents[K][] | undefined,
			setupHook?: ValenceEvents[K]
		) => {
			const session = this.#session;
			if (!session) return;

			const bases = base === undefined
				? []
				: Array.isArray(base)
					? base
					: [base];

			const handler = (async (...args: Parameters<ValenceEvents[K]>) => {
				try {
					// If a begin hook was defined then wrap the calls in a failable state, call base, then hook
					await Promise.all(bases.map(fn => (fn as (...a: typeof args) => unknown)(...args)));
					await (setupHook as (...a: typeof args) => unknown)(...args);

					// Resolve once authorized
					if (this.#pairing.roles >= REQUIRED_ACCESS_LEVEL)
						resolve();
				} catch (error) {
					// Setup will throw if the session state is invalid (e.g. authorization denied)
					this.#session?.close();
					reject(error);
				}
			}) as unknown as ValenceEvents[K];

			setupHooks.push(session.on(event, handler));

			if (bases.length > 0) {
				installLiveCallbacks.push(() => {
					const liveSession = this.#session;
					if (!liveSession) return;

					for (const fn of bases)
						liveSession.on(event, fn);
				});
			}
		};

		const ctCb = ct?.register(() => reject(new DOMException("Connection cancelled", "AbortError")));
		registerWithSetupHook("welcome", this.#onWelcome.bind(this), this.#setup_onWelcome.bind(this));
		registerWithSetupHook("pairGrant", undefined, this.#setup_onPairGrant.bind(this));
		registerWithSetupHook("event", undefined, this.#setup_onEvent.bind(this));
		// If the connection closes before we have setup then consider it a failure
		setupHooks.push(this.#session.on("close", () => reject(new DOMException("Valence connection closed", "NetworkError"))));

		// Begin the session lifecycle & await for ready
		try {
			ct?.throwIfCancellationRequested();
			this.#session.connect();
			await promise;
			installLiveCallbacks.forEach(install => install());
		} finally {
			ctCb?.unregister();
			setupHooks.splice(0).forEach(unregister => unregister());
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

	disconnect(): Promise<void> {
		// throw new Error("Method not implemented.");
		return Promise.resolve();
	}

	// #region Lifecycle callbacks
	async #onWelcome(info: ValenceWelcome): Promise<void> {
		if ((info.identity?.hub_instance_id ?? null) !== this.#hubId)
			throw new DOMException("Valence identity mismatch", "NetworkError");

		this.#pairing.roles = info.roles ?? Valence.ACCESS.watch;
		const sessionId = typeof info.sessionId === "number" && Number.isInteger(info.sessionId)
			? info.sessionId
			: undefined;

		this.#pairing.modes = info.pairingModes ?? 0;
	}
	// #endregion

	// #region Setup callbacks
	async #setup_onWelcome(info: ValenceWelcome): Promise<void> {
		this.#pairing.roles = info.roles ?? Valence.ACCESS.watch;
		if (!this.#session || this.#pairing.roles >= REQUIRED_ACCESS_LEVEL) return;

		if ((this.#pairing.modes & Valence.PAIRING_MODE.knock_approve)
			|| (this.#pairing.modes & Valence.PAIRING_MODE.push_to_pair))
			this.#pairing.sent = this.#session.sendPairReq({ role: REQUIRED_ACCESS_LEVEL });
	}

	async #setup_onPairGrant(grant: ValencePairGrant): Promise<void> {
		if (grant?.role != null)
			this.#pairing.roles = grant.role;

		if (this.#pairing.roles < REQUIRED_ACCESS_LEVEL) {
			// Clear possible stored token if permissions are invalid (allows for new token generation on next attempt, stops device from discarding request after denial)
			if (this.#session) Valence.clearPairedToken(ValenceProvider.#getTokenKey(this.#hubId, this.#session.origin));
			throw new DOMException("Pairing was accepted without required access", "InvalidAccessError");
		}

		// Only save token if the permissions were granted
		if (grant?.token && this.#session?.origin)
			Valence.setPairedToken(ValenceProvider.#getTokenKey(this.#hubId, this.#session.origin), grant.token);
	}

	async #setup_onEvent(event: ValenceEvent): Promise<void> {
		if (event.channel !== ValenceRegistryVocab.CORE_CHANNEL.pairing_events)
			return;

		switch (event.kind) {
			case Valence.PAIRING_EVENT_KIND.window_opened:
				this.#session?.sendPairReq({ role: REQUIRED_ACCESS_LEVEL });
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

	async #updateFromUi(newPlayState: PlayState): Promise<void> {
		throw new Error("Method not implemented.");
	}

	emergencyStop(): Promise<void> {
		throw new Error("Method not implemented.");
	}

	static #getTokenKey(hubId: string | null, origin: { host: string; port?: number }) {
		if (hubId) return `valence.hub-id.${hubId}`;
		return origin.host + (origin.port && origin.port !== 82 ? `:${origin.port}` : '');
	}
}
