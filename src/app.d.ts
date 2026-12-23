/// <reference types="web-bluetooth" />

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}

	interface BeforeInstallPromptEvent extends Event {
		readonly platforms: Array<string>;
		readonly userChoice: Promise<{
			outcome: "accepted" | "dismissed";
			platform: string;
		}>;
		prompt(): Promise<{
			outcome: "accepted" | "dismissed";
			platform: string;
		}>;
	}

	interface Window {
		pwaInstallContext?: BeforeInstallPromptEvent | undefined | null;
		managedContext?: {
			doHttpUpgrade?: boolean;
		};
	}
}

export {};
