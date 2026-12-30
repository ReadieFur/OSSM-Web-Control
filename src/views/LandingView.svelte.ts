import { onMount, type Snippet } from "svelte";
import type { ViewManager, ViewManagerProps } from "$lib/services/ViewManager.svelte";
import MainControlView from "./MainControlView.svelte";
import { CancellationTokenSource, isClientBleCapable } from "ossm-ble-web";
import { BleInitializer, type BleProvidersResult } from "$lib/services/BleInitializer";
import type { ResolveReject } from "$lib/utils/Helpers.svelte";
import { HTTP_CONTEXT_ERROR, ValenceProvider } from "$lib/services/ValenceProvider.svelte";
import { SvelteURL, SvelteURLSearchParams } from "svelte/reactivity";

interface NavigatorUAData {
    userAgentData?: {
        getHighEntropyValues(hints: string[]): Promise<{ platform: string }>;
    };
}

const MANAGED_CONTEXT_KEY = "managed_context";
type ManagedContext = {
    doHttpUpgrade?: boolean;
};

export interface LandingViewProps extends ViewManagerProps {
    readonly viewManager: ViewManager;
}

const DEFAULT_CONNECTION_TIMEOUT = 30_000;
const IPV4_OR_HOSTNAME_REGEX = /^(?:\d{1,3}(?:\.\d{1,3}){3}|(?:(?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)$/i;

export class LandingView {
    isPwaInstalling = $state<boolean>(false);
    showInstallButton = $derived(this._pwaInstallContext !== null);
    isBleSupported = $state<boolean | null>(null);
    isSecureContext = $state<boolean>(true);
    isSerialSupported = $state<boolean | null>(null);
    platform = $state<string | undefined>(undefined);
    infoDialog: {
        state: "info" | "success" | "warning" | "error";
        title?: string;
        message?: string;
        extra?: string;
    } | null = $state(null);
    isConnecting = $state(false);
    pageContextIsManaged = $state(false);

    get viewManager() { return this.getProps().viewManager; }

    #pwaInstallContext = $state<BeforeInstallPromptEvent | null>(null);
    private get _pwaInstallContext() { return this.#pwaInstallContext; }
    private set _pwaInstallContext(value: BeforeInstallPromptEvent | null) { this.#pwaInstallContext = window.pwaInstallContext = value; }

    constructor(private getProps: () => LandingViewProps) {
        onMount(this.#checkCompatibility.bind(this));
        onMount(this.#capturePwaPromptEvent.bind(this));
        onMount(this.#handlePageContext.bind(this));
    }

    // #region Compatibility Checks
    #parseLegacyUserAgent(): string | undefined {
        const ua = navigator.userAgent;
        if (ua.includes("Windows")) return "Windows";
        if (ua.includes("Linux")) return "Linux";
        if (ua.includes("Macintosh")) return "Macintosh";
        if (ua.includes("Android")) return "Android";
        if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
        return undefined;
    }

    async #checkCompatibility(): Promise<void> {
        this.isSecureContext = window.isSecureContext;
        this.isSerialSupported = "serial" in navigator;

        if (!isClientBleCapable()) {
            this.isBleSupported = false;

            const nav = navigator as Navigator & NavigatorUAData;

            if (nav.userAgentData?.getHighEntropyValues) {
                try { this.platform = (await nav.userAgentData.getHighEntropyValues(["platform"])).platform; }
                catch { this.platform = this.#parseLegacyUserAgent(); }
            } else if (navigator.userAgent) {
                this.platform = this.#parseLegacyUserAgent();
            }
        } else {
            this.isBleSupported = true;
        }
    }
    // #endregion

    async #handlePageContext(): Promise<void> {
        const capturedUrl = window.location.href;
        const url = new SvelteURL(window.location.href);

        const navigateManagedContext = () => {
            const managedContext = JSON.parse(sessionStorage.getItem(MANAGED_CONTEXT_KEY) ?? "null");
            if (!managedContext) return;
            sessionStorage.removeItem(MANAGED_CONTEXT_KEY);

            if (this.infoDialog) url.searchParams.set("info", JSON.stringify(this.infoDialog));
            if (managedContext.doHttpUpgrade) url.protocol = "https:";

            const urlString = url.toString();
            if (capturedUrl !== urlString)
                window.location.replace(urlString); // no-return
        };
        navigateManagedContext();

        if (url.searchParams.has("info")) {
            const infoParam = url.searchParams.get("info")!;
            url.searchParams.delete("info");
            window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);

            try {
                const infoObj = JSON.parse(infoParam);
                if (typeof infoObj === "object" && "state" in infoObj) this.infoDialog = { ...infoObj };
            } catch (error) {
                console.error(error);
            }
        }

        if (url.searchParams.has("valence")) {
            try { this.valenceAddress = url.searchParams.get("valence")!; }
            catch (e) { console.error(e); return; }

            this.showValencePreflightMenu = true;

            /* Browsers clients often tend to enforce HTTPS-First
             * So on top of ws being inaccessible from a wss context even if it's a local IP address
             * I now have to deal with the PITA that this is (fuck you modern browsers trying to protect normies 🖕, oddly Apple of all people doesn't do this though lol).
             * So if we detect that we tried to redirect but wound up back on this HTTPS page
             * then display a prompt to the user that they will have to enter the URL manually
             * explicitly declaring http so that the correct page context is loaded.
             */
            if (url.protocol === "https:" && url.searchParams.has("https")) {
                this.infoDialog = {
                    state: "warning",
                    title: "Manual redirect required",
                    message: "Please copy the following url and paste it into your browser",
                    extra: `http://${url.host}${url.pathname}?valence=${url.searchParams.get("valence")!}${url.hash}`
                };
                return;
            }

            this.pageContextIsManaged = true;
            sessionStorage.setItem(MANAGED_CONTEXT_KEY, JSON.stringify({
                doHttpUpgrade: url.searchParams.has("https")
            }));

            url.searchParams.delete("valence");
            url.searchParams.delete("https");
            window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);

            try { await this.connectValenceDeviceWireless(); } catch { /* Ignore */ }

            if (this.viewManager.view !== MainControlView)
                navigateManagedContext();
        }
    }

    // #region PWA
    #capturePwaPromptEvent(): () => void {
        if (!this._pwaInstallContext && window.pwaInstallContext)
            this._pwaInstallContext = window.pwaInstallContext;

        const handleInstallPrompt = (e: Event) => {
            const event = e as BeforeInstallPromptEvent;
            event.preventDefault();
            this._pwaInstallContext = event;
        };

        window.addEventListener("beforeinstallprompt", handleInstallPrompt);

        return () => window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
    }

    async installPWA(): Promise<void> {
        if (!this._pwaInstallContext || this.isPwaInstalling) return;
        this.isPwaInstalling = true;
        try {
            await this._pwaInstallContext.prompt();
            this._pwaInstallContext = null; // Context always gets made invalid after prompt()
        } catch (error) {
            console.error("[PWA] Prompt failed:", error);
        } finally {
            this.isPwaInstalling = false;
        }
    }
    // #endregion

    // #region BLE
    discoveredBleProviders: {
        solver: ResolveReject<BleProvidersResult>;
        providers: BleProvidersResult[];
    } | undefined = $state(undefined);

    async connectBleDevice(): Promise<void> {
        if (this.isConnecting) return;
        this.isConnecting = true;

        // 'using' keyword can't be used here :c so I will have to handle cleanup of it manually
        let cts = CancellationTokenSource.createWithTimeout(DEFAULT_CONNECTION_TIMEOUT, "Connection timed out");

        try {
            this.infoDialog = {
                state: "info",
                message: "Connecting to BLE device...",
                extra: "This can take a moment"
            };

            const providers = await BleInitializer.pairDeviceAndDiscoverProviders(cts.token);
            if (providers.length === 0)
                throw new DOMException("Failed to find a matching provider for the selected device", "OperationError");
            cts.dispose();

            let autoDetected;
            let provider: BleProvidersResult;
            if (providers.length === 1) {
                autoDetected = true;
                provider = providers[0];
            } else {
                // Prompt the user to pick a provider for their device
                let promiseSolvers: ResolveReject<BleProvidersResult>;
                const optionLock = new Promise<BleProvidersResult>((resolve, reject) => promiseSolvers = {
                    resolve: resolve as ResolveReject<BleProvidersResult>["resolve"],
                    reject
                });
                this.discoveredBleProviders = {
                    solver: promiseSolvers!,
                    providers: providers
                };

                this.infoDialog = {
                    state: "info",
                    message: "Please select the firmware your device is running"
                };

                // This waits for the user to pick an option from the UI
                const selectedProvider = await optionLock;
                this.discoveredBleProviders = undefined;

                autoDetected = false;
                provider = selectedProvider;
            }

            this.infoDialog = {
                state: "info",
                message: "Initializing device...",
                extra: "This can take a moment"
                    + (autoDetected ? `\n- ${provider.friendlyName} -` : '')
            };

            // Reset timeout here
            cts = CancellationTokenSource.createWithTimeout(DEFAULT_CONNECTION_TIMEOUT, "Connection timed out");
            const providerInstance = await provider.initialize(cts.token);

            // Provider has successfully initialized, switch view to the control screen
            this.viewManager.setViewAndProps(MainControlView, { viewManager: this.viewManager, ossmProvider: providerInstance });
        } catch (error) {
            const allowedErrors: string[] = [
                "NotFoundError" // Occurs when user cancels the pairing prompt (or cancels selecting a provider)
            ];
            if (error instanceof DOMException && allowedErrors.includes(error.name))
                return;

            console.error("[BLE] Connection failed:", error);
            this.infoDialog = {
                state: "error",
                title: "Failed to connect to device",
            };

            if (error instanceof Error) {
                this.infoDialog.extra = error.message;
            }
        } finally {
            cts.dispose();
            this.discoveredBleProviders = undefined;
            this.isConnecting = false;
            if (this.infoDialog?.state !== "error")
                this.infoDialog = null;
        }
    }
    // #endregion

    // #Valence
    showValencePreflightMenu = $state(false);
    valenceAddress = $state((function() {
        try { return localStorage?.getItem("valence.last-host") ?? "" }
        catch { return ""; }
    })());
    #valenceCts?: CancellationTokenSource;

    cancelValenceConnection(): void {
        if (this.#valenceCts) this.#valenceCts.cancel("Connection cancelled by user");
        this.showValencePreflightMenu = false;
        this.infoDialog = null;
    }

    async connectValenceDeviceWireless(): Promise<void> {
        if (this.isConnecting) return;
        this.infoDialog = null;

        const host = this.valenceAddress.trim();
        if (!host || !IPV4_OR_HOSTNAME_REGEX.test(host)) {
            this.infoDialog = {
                state: "error",
                title: "Invalid address",
                message: "Please enter a valid IP or hostname"
            };
            return;
        }

        try { localStorage?.setItem("valence.last-host", host); } catch { /* Ignore */ }
        this.isConnecting = true;

        // Extra time added for the possible 120s manual authentication window timeout.
        const cts = CancellationTokenSource.createWithTimeout(DEFAULT_CONNECTION_TIMEOUT + 150_000, "Pairing timed out");
        this.#valenceCts = cts;

        try {
            const defaultConnectingMessage = () => this.infoDialog = {
                state: "info",
                message: "Connecting to valence..."
            };
            defaultConnectingMessage();

            const providerInstance = await ValenceProvider.initializeViaWebSocket(host, cts.token, status => {
                if (!status || (!status.title && !status.message && !status.extra)) {
                    defaultConnectingMessage();
                    return;
                }

                this.infoDialog = {
                    state: "info",
                    title: status.title,
                    message: status.message,
                    extra: status.extra
                };
            });

            this.showValencePreflightMenu = false;
            this.viewManager.setViewAndProps(MainControlView, { viewManager: this.viewManager, ossmProvider: providerInstance });
        } catch (error) {
            if (cts.isCancellationRequested && cts.token.reason === "Connection cancelled by user") return;

            /* If the site was loaded via HTTPS & the WS attempt was denied
             * then we must redirect to HTTP since the Valence websocket only works on WS
             */
            if (error instanceof DOMException
                && error.name === "NetworkError"
                && (error.message === HTTP_CONTEXT_ERROR)
            ) {
                const windowUrl = new SvelteURL(window.location.href);
                windowUrl.searchParams.set("valence", host);
                windowUrl.searchParams.set("https", String());
                windowUrl.protocol = "http:";
                window.location.replace(windowUrl.toString()); // no-return
                return;
            }

            console.error("[Valence] Connection failed:", error);
            this.infoDialog = {
                state: "error",
                title: "Failed to connect to Valence",
                extra: cts.token.reason ?? (error instanceof Error ? error.message : String(error))
            };
        } finally {
            this.#valenceCts = undefined;
            cts.dispose();
            this.isConnecting = false;
        }
    }

    async connectValenceDeviceSerial(): Promise<void> {
        if (this.isConnecting) return;
        this.infoDialog = null;
        this.isConnecting = true;
        const cts = CancellationTokenSource.createWithTimeout(DEFAULT_CONNECTION_TIMEOUT + 150_000, "Connection timed out");
        this.#valenceCts = cts;

        try {
            this.infoDialog = {
                state: "info",
                message: "Connecting to USB device...",
                extra: "Please make sure you have the CP210x driver installed"
            };

            const port = await navigator.serial.requestPort({
                filters: [
                    { usbVendorId: 0x10c4, usbProductId: 0xea60 }, // CP210x
                    { usbVendorId: 0x303a, usbProductId: 0x1001 }  // Espressif USB Serial/JTAG
                ]
            });

            const defaultConnectingMessage = () => this.infoDialog = {
                state: "info",
                message: "Connecting to valence..."
            };
            defaultConnectingMessage();

            const providerInstance = await ValenceProvider.initializeViaSerial(port, cts.token, status => {
                if (!status || (!status.title && !status.message && !status.extra)) {
                    defaultConnectingMessage();
                    return;
                }

                this.infoDialog = {
                    state: "info",
                    title: status.title,
                    message: status.message,
                    extra: status.extra
                };
            });

            this.viewManager.setViewAndProps(MainControlView, { viewManager: this.viewManager, ossmProvider: providerInstance });
        } catch (error) {
            if (
                (error instanceof Error && error.name === "NotFoundError" && error.message?.endsWith("No port selected by the user."))
                || (cts.isCancellationRequested && cts.token.reason === "Connection cancelled by user")
            ) {
                this.infoDialog = null;
                return;
            }

            console.error("[Valence] Connection failed:", error);
            this.infoDialog = {
                state: "error",
                title: "Failed to connect to Valence",
                extra: cts.token.reason ?? (error instanceof Error ? error.message : String(error))
            };
        } finally {
            this.#valenceCts = undefined;
            cts.dispose();
            this.isConnecting = false;
        }
    }
    // #endregion
}
