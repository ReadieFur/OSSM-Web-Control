<script lang="ts">
    import { LandingView, type LandingViewProps } from "./LandingView.svelte.ts";
    import InfoContainer from "$component/InfoContainer.svelte";
    import { svelteFade } from "$lib/utils/Animation.svelte";
	import Button from "$component/Button.svelte";
	import TextInput from "$component/TextInput.svelte";
    import { page } from '$app/state';
    import "./LandingView.scss";

    let props: LandingViewProps = $props();
    const self = new LandingView(() => props);

    const noPulse = $derived(self.discoveredBleProviders !== undefined);
    const disableConnectionSelectors = $derived(self.isConnecting || self.showValencePreflightMenu);
    const showExtrasSection = $derived(self.showInstallButton || self.isFlasherSupported);
    const httpsUrl = $derived.by(() => {
        const url = new URL(page.url.href);
        url.protocol = 'https:';
        return url.toString();
    });
</script>

<main>
    <section
        class="landing-view card"
        class:scale-pulse={self.isConnecting && !noPulse}>
        <h1>OSSM Web Control</h1>

        {#if self.isSecureContext}
            <!-- #region BLE providers -->
            {#if self.isBleSupported}
                <Button
                    class="space-between"
                    iconPosition="left"
                    icon="bluetooth_searching"
                    disabled={disableConnectionSelectors}
                    onclick={self.connectBleDevice.bind(self)}>
                    Connect OSSM
                </Button>
            {:else}
                <InfoContainer
                    state="error"
                    title="BLE Unsupported"
                    message="Your browser does not support the required Bluetooth features">
                    {#if self.platform === "Windows" || self.platform === "Linux" || self.platform === "Macintosh" || self.platform === "Android"}
                        <p><small>Please use a compatible browser such as Chrome</small></p>
                    {:else if self.platform === "iOS"}
                        <p>
                            <small>
                                iOS devices must use the Bluefy browser
                                <a
                                    href="https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055"
                                    target="_blank"
                                    rel="noopener noreferrer">(App Store)
                                </a>
                            </small>
                        </p>
                    {:else}
                        <!-- Fallback for unknown platforms -->
                        <p><small>Please ensure your browser and device have bluetooth capabilities</small></p>
                    {/if}
                </InfoContainer>
            {/if}
            <!-- #endregion -->

            <!-- #region Valence -->
            <Button
                class="space-between"
                iconPosition="left"
                icon="lan"
                disabled={disableConnectionSelectors}
                onclick={() => self.showValencePreflightMenu = true}>
                Connect to Valence
            </Button>
            {#if self.showValencePreflightMenu}
                <div class="valence-preflight-menu">
                    <Button
                        icon="close"
                        aria-label="Cancel"
                        onclick={self.cancelValenceConnection.bind(self)}/>
                    <TextInput
                        bind:value={self.valenceAddress}
                        disabled={self.isConnecting}
                        placeholder="Valence IP/Hostname"
                        aria-label="Valence IP/Hostname"/>
                    <Button
                        icon="login"
                        aria-label="Connect"
                        disabled={self.isConnecting || !self.valenceAddress.trim()}
                        onclick={self.connectValenceDevice.bind(self)}/>
                </div>
            {/if}
            <!-- #endregion -->

            <!-- #region BLE options -->
            {#if self.discoveredBleProviders !== undefined}
                {#each self.discoveredBleProviders.providers as provider (provider.friendlyName)}
                    <Button
                        class="space-between"
                        iconPosition="left"
                        icon="terminal_2"
                        disabled={!self.isConnecting}
                        onclick={() => {self.discoveredBleProviders?.solver.resolve(provider)}}>
                        {provider.friendlyName}
                    </Button>
                {/each}
                <Button
                    class="space-between"
                    iconPosition="left"
                    icon="close"
                    disabled={!self.isConnecting}
                    onclick={() => {self.discoveredBleProviders?.solver.reject(new DOMException("User cancelled the operation", "NotFoundError"))}}>
                    Cancel
                </Button>
            {/if}
            <!-- #endregion -->
        {:else}
            <InfoContainer
                state="warning"
                title="Bluetooth unavailable"
                message="Bluetooth requires a secure context (HTTPS)">
                <small><i><a /*class="button"*/ rel="external" href={(() => { const u = new URL(page.url.href); u.protocol = 'https:'; return u.toString(); })()}>Reload as HTTPS</a></i></small>
            </InfoContainer>
        {/if}

        <Button
            class="space-between"
            iconPosition="left"
            icon="lan"
            disabled={disableConnectionSelectors}
            onclick={() => self.showValencePreflightMenu = true}>
            Connect to Valence
        </Button>
        {#if self.showValencePreflightMenu}
            <div class="valence-preflight-menu">
                <Button
                    icon="close"
                    aria-label="Cancel"
                    onclick={self.cancelValenceConnection.bind(self)}/>
                <TextInput
                    bind:value={self.valenceAddress}
                    disabled={self.isConnecting}
                    placeholder="Valence IP/Hostname"
                    aria-label="Valence IP/Hostname"/>
                <Button
                    icon="login"
                    aria-label="Connect"
                    disabled={self.isConnecting || !self.valenceAddress.trim()}
                    onclick={self.connectValenceDevice.bind(self)}/>
            </div>
        {/if}

        <!-- #region Extras section -->
        {#if showExtrasSection}
        <hr transition:svelteFade>
        {/if}
        
        {#if self.showInstallButton}
            <button
                class="space-between"
                disabled={self.isPwaInstalling}
                onclick={self.installPWA.bind(self)}
                transition:svelteFade>
                <span class="material-symbol" data-icon="deployed_code_update"></span>Install PWA
            </button>
        {/if}

        {#if self.isFlasherSupported}
            <Button
                class="space-between"
                disabled={self.isConnecting}
                onclick={self.flashFirmware.bind(self)}>
                <span class="material-symbol" data-icon="usb"></span>Flash Firmware
            </Button>
        {/if}
        <!-- #endregion -->

        <!-- #region Info dialog section -->
        {#if self.infoDialog}
            <hr>

            <InfoContainer
                state={self.infoDialog.state}
                title={self.infoDialog.title}
                message={self.infoDialog.message}>
                <small><i style="white-space: pre-wrap;">{self.infoDialog.extra}</i></small>
            </InfoContainer>
        {/if}
        <!-- #endregion -->
    </section>
</main>
