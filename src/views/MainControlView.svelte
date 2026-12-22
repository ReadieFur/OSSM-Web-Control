<script lang="ts">
    // UI imports
    import Button from "$component/Button.svelte";
	import RadioInput from "$component/RadioInput.svelte";
	import SliderDoubleInput from "$component/SliderDoubleInput.svelte";
	import SliderInput from "$component/SliderInput.svelte";
	import NumericInput from "$component/NumericInput.svelte";
	import CheckboxInput from "$component/CheckboxInput.svelte";
    import "./MainControlView.scss";
    
    // Logic imports
    import { mediaQuery } from "$lib/utils/Helpers.svelte";
    import { MainControlView, type MainControlViewProps } from "./MainControlView.svelte.ts";
    import type { RangeChangeEvent } from "$component/SliderDoubleInput.svelte";
	import { svelteFade } from "$lib/utils/Animation.svelte";
	import { State } from "$lib/services/OssmProvider.svelte";
	import { SvelteWakeLockSentinel } from "$lib/utils/WakeLockManager.svelte";
	import { onMount } from "svelte";

    let props: MainControlViewProps = $props();
    const self = new MainControlView(() => props);

    /* Auto acquires a wake lock lives on this components lifecycle
     * Used to keep the screen awake while on the controls page,
     * both for user safety having the UI at their fingertips at all times and to keep the underlying connections alive.
    */
    let _wakeLockSentinel = new SvelteWakeLockSentinel();

    const isLandscape = mediaQuery("(orientation: landscape)");
    const orientation = $derived(isLandscape.matches ? "horizontal" : "vertical");
    const stateText = $derived.by(() => {
        switch (self.ossmProvider.state) {
            case State.EmergencyStop:
                return "EMERGENCY STOP";
            default:
                return self.ossmProvider.state[0].toUpperCase() + self.ossmProvider.state.slice(1);
        }
    });
    const minGap = 1;
    const updateRateInterval = $derived(1000 / self.ossmProvider.maxUpdateRateHz);
    const settingItems = $derived(self.ossmProvider.settings
        ? self.ossmProvider.settings instanceof Map
            ? [...self.ossmProvider.settings.values()]
            : [...self.ossmProvider.settings]
        : []
    );
</script>

<main class="fill-page">
    <section class="control-screen">
        <div class="status card">
            <div>
                <p class="state-indicator" data-state={self.ossmProvider.state} data-text={stateText}>
                    <span
                        class="material-symbol fill small"
                        data-icon="circle"
                        class:scale-pulse={self.ossmProvider.state === State.Calibrating || self.ossmProvider.state === State.EmergencyStop}
                    ></span>
                </p>
            </div>
            <div>
                <Button
                    class="stop-button"
                    aria-label="Stop"
                    icon="dangerous"
                    onclick={self.onUiStopClick.bind(self)}/>
            </div>
            <div>
                {#if self.ossmProvider.settings !== undefined}
                    <Button
                        class={(self.settingsCheckboxChecked ? 'checked' : '') + ' ' + (self.ossmProvider.state === State.EmergencyStop && !self.settingsCheckboxChecked ? 'highlight' : '')}
                        icon={self.settingsCheckboxChecked ? 'tune' : 'settings'}
                        onclick={() => self.settingsCheckboxChecked = !self.settingsCheckboxChecked}/>
                    <!-- TODO: Properly fix the scss for this to be consistent with the buttons -->
                    <!-- <CheckboxInput
                        class={self.ossmProvider.state === State.EmergencyStop ? 'highlight' : ''}
                        checkedIcon="tune"
                        uncheckedIcon="settings"
                        bind:checked={self.settingsCheckboxChecked}/> -->
                {/if}
                <Button
                    aria-label="Disconnect"
                    icon="logout"
                    onclick={self.onUiDisconnectClick.bind(self)}/>
            </div>
        </div>

        <div
            class="options-and-controls"
            class:scale-pulse={(self.ossmProvider.state === State.Calibrating || self.ossmProvider.state === State.EmergencyStop) && !self.settingsCheckboxChecked}>
            <div class="options card">
                {#if !self.settingsCheckboxChecked}
                    <div class="patterns-panel" transition:svelteFade={{ duration: 200, switching: true }}>
                        <div class="pattern-list">
                            <h3>Patterns</h3>
                            <div class="pattern-select">
                                {#each self.ossmProvider.patterns as [id, pattern] (id)}
                                    <RadioInput
                                        group="pattern"
                                        checked={self.selectedPattern === id}
                                        onchange={() => self.onUiPatternChange(id)}
                                        disabled={self.disableControls}>
                                        {pattern.name}
                                    </RadioInput>
                                {/each}
                            </div>
                        </div>
                        <div class="pattern-settings">
                            {#key self.selectedPattern}
                                <p class="description-text" transition:svelteFade={{ duration: 200, switching: true }}>{self.ossmProvider.patterns.get(self.selectedPattern)?.description ?? ""}</p>
                            {/key}
                        </div>
                    </div>
                {:else}
                    <div class="settings-panel" transition:svelteFade={{ duration: 200, switching: true }}>
                        {#each settingItems as setting (setting.friendlyName)}
                            {@const inputId = `setting-${setting.friendlyName.toLowerCase().replace(/\s+/g, '-')}`}
                            <div>
                                {#if setting.type === "label"}
                                    <p style="
                                        {setting.bold !== false ? 'font-weight: bold;' : ''}
                                        {setting.italic ? 'font-style: italic;' : ''}
                                        {setting.underline ? 'text-decoration: underline;' : ''}
                                        {setting.align ? `text-align: ${setting.align};` : ''}">
                                        {setting.friendlyName}
                                    </p>
                                {:else if setting.type === "number"}
                                    <label for="{inputId}">{setting.friendlyName}</label>
                                    <NumericInput
                                        id={inputId}
                                        spin="split"
                                        disabled={setting.disabled}
                                        value={setting.get()}
                                        min={setting.min}
                                        max={setting.max}
                                        step={setting.step}
                                        onchange={e => { if (e.value !== null) setting.set(e.value) }}/>
                                {:else if setting.type === "boolean"}
                                    <label for="{inputId}">{setting.friendlyName}</label>
                                    <CheckboxInput
                                        id={inputId}
                                        disabled={setting.disabled}
                                        checked={setting.get()}
                                        onchange={e => setting.set(e.currentTarget.checked)}/>
                                {:else if setting.type === "button"}
                                    <Button
                                        id={inputId}
                                        class={setting.spaceBetween ? 'space-between' : ''}
                                        disabled={setting.disabled}
                                        onclick={setting.action}
                                        icon={setting.icon}
                                        iconPosition={setting.iconPosition}>
                                        {setting.friendlyName}
                                    </Button>
                                {/if}
                            </div>
                        {/each}
                    </div>
                {/if}
            </div>

            <div
                class="controls card"
                class:scale-pulse={(self.ossmProvider.state === State.Calibrating || self.ossmProvider.state === State.EmergencyStop) && self.settingsCheckboxChecked}>
                <!-- Range Control -->
                <div>
                    <NumericInput
                        disabled={self.disableControls}
                        spin="split"
                        spinOnly
                        min={self.controlRange.from + minGap}
                        max={100}
                        bind:value={self.controlRange.to}
                        onchange={(event: { value: number | null }) => { 
                            if (event.value !== null) {
                                self.onUiRangeChange({
                                    value: { from: self.controlRange.from, to: event.value },
                                    activeHandle: "to"
                                });
                            }
                        }}
                    />
                    <div class="glass-border">
                        <SliderDoubleInput
                            disabled={self.disableControls}
                            orientation={orientation}
                            min={0}
                            max={100}
                            minGap={minGap}
                            dragUpdateInterval={updateRateInterval}
                            bind:from={self.controlRange.from}
                            bind:to={self.controlRange.to}
                            onchange={(event: RangeChangeEvent) => self.onUiRangeChange(event)}
                            ondrag={(event: RangeChangeEvent) => self.onUiRangeChange(event)}
                        />
                        <span class="material-symbol no-offset" data-icon="arrow_range"></span>
                    </div>
                    <NumericInput
                        disabled={self.disableControls}
                        spin="split"
                        spinOnly
                        min={0}
                        max={self.controlRange.to - minGap}
                        bind:value={self.controlRange.from}
                        onchange={(event: { value: number | null }) => { 
                            if (event.value !== null) {
                                self.onUiRangeChange({
                                    value: { from: event.value, to: self.controlRange.to },
                                    activeHandle: "from"
                                });
                            }
                        }}
                    />
                </div>

                <!-- Speed Control -->
                <div>
                    <div></div> <!-- Placeholder element to maintain the layout -->
                    <div class="glass-border">
                        <SliderInput
                            disabled={self.disableControls}
                            orientation={orientation}
                            min={0}
                            max={100}
                            dragUpdateInterval={updateRateInterval}
                            bind:value={self.controlSpeed}
                            onchange={(event: { value: number }) => self.onUiSpeedChange(event.value) }
                            ondrag={(event: { value: number }) => self.onUiSpeedChange(event.value) }
                        />
                        <span class="material-symbol no-offset" data-icon="speed"></span>
                    </div>
                    <NumericInput
                        disabled={self.disableControls}
                        spin="split"
                        spinOnly
                        min={0}
                        max={100}
                        bind:value={self.controlSpeed}
                        onchange={(event: { value: number | null }) => { if (event.value !== null) self.onUiSpeedChange(event.value); }}
                    />
                </div>

                <!-- Sensation Control -->
                {#if self.controlHasSensation}
                    <!-- TODO: Fade this element in and out (currently broken and snaps in/out when I try to use transition on it) -->
                    <div>
                        <CheckboxInput
                            class="invert-sensation {self.controlCanInvertSensation ? "" : "hidden"}"
                            disabled={self.disableControls}
                            checkedIcon="flip"
                            uncheckedIcon="flip"
                            bind:checked={self.controlInvertSensation}
                            onchange={() => self.onUiSensationChange(self.controlSensation) }
                        />
                        <div class="glass-border">
                            <SliderInput
                                disabled={self.disableControls}
                                orientation={orientation}
                                min={0}
                                max={100}
                                dragUpdateInterval={updateRateInterval}
                                bind:value={self.controlSensation}
                                onchange={(event: { value: number }) => self.onUiSensationChange(event.value) }
                                ondrag={(event: { value: number }) => self.onUiSensationChange(event.value) }
                            />
                            <span class="material-symbol no-offset" data-icon="nest_true_radiant"></span>
                        </div>
                        <NumericInput
                            disabled={self.disableControls}
                            spin="split"
                            spinOnly
                            min={0}
                            max={100}
                            bind:value={self.controlSensation}
                            onchange={(event: { value: number | null }) => { if (event.value !== null) self.onUiSensationChange(event.value); }}
                        />
                    </div>
                {/if}
            </div>
        </div>

        <Button class="stop-button" aria-label="Stop" icon="dangerous" onclick={self.onUiStopClick.bind(self)} />
    </section>
</main>
