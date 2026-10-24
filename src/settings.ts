import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import KOReaderHighlightsPlugin from "./main";

export type ConnectionMode = "usb" | "wifi";

export interface KOReaderHighlightsSettings {
	connectionMode: ConnectionMode;
	koboMountPath: string;
	koboMac: string;
	sshPort: number;
	outputFolder: string;
	source: string;
}

export const DEFAULT_SETTINGS: KOReaderHighlightsSettings = {
	connectionMode: "usb",
	koboMountPath: "/Volumes/KOBOeReader",
	koboMac: "",
	sshPort: 2222,
	outputFolder: "Reference/Books",
	source: "KOReader",
};

export class KOReaderHighlightsSettingTab extends PluginSettingTab {
	plugin: KOReaderHighlightsPlugin;

	constructor(app: App, plugin: KOReaderHighlightsPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Connection method")
			.setDesc("How to connect to the Kobo device.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("usb", "USB")
					.addOption("wifi", "WiFi (SSH)")
					.setValue(this.plugin.settings.connectionMode)
					.onChange(async (value) => {
						this.plugin.settings.connectionMode = value as ConnectionMode;
						await this.plugin.saveSettings();
						this.display(); // Re-render to show/hide relevant settings
					})
			);

		if (this.plugin.settings.connectionMode === "usb") {
			this.displayUsbSettings(containerEl);
		} else {
			this.displayWifiSettings(containerEl);
		}

		this.displayOutputSettings(containerEl);
	}

	private displayUsbSettings(containerEl: HTMLElement): void {
		new Setting(containerEl)
			.setName("Kobo mount path")
			.setDesc("Filesystem path where the Kobo is mounted via USB.")
			.addText((text) =>
				text
					.setPlaceholder("/Volumes/KOBOeReader")
					.setValue(this.plugin.settings.koboMountPath)
					.onChange(async (value) => {
						this.plugin.settings.koboMountPath = value;
						await this.plugin.saveSettings();
					})
			);
	}

	private displayWifiSettings(containerEl: HTMLElement): void {
		const isConfigured = !!this.plugin.settings.koboMac;

		if (isConfigured) {
			new Setting(containerEl)
				.setName("Kobo MAC address")
				.setDesc("The Kobo is identified on the network by this address.")
				.addText((text) =>
					text
						.setValue(this.plugin.settings.koboMac)
						.setDisabled(true)
				);

			new Setting(containerEl)
				.setName("Reset WiFi setup")
				.setDesc("Remove the stored connection and start over.")
				.addButton((button) =>
					button.setButtonText("Reset").onClick(async () => {
						this.plugin.settings.koboMac = "";
						await this.plugin.saveSettings();
						new Notice("WiFi setup has been reset.");
						this.display();
					})
				);
		} else {
			new Setting(containerEl)
				.setName("Set up WiFi connection")
				.setDesc(
					"Before clicking, enable 'Login without password' in KOReader's SSH server settings (cog > Network > SSH server), then start the SSH server. Enter the IP address shown on the Kobo."
				)
				.addText((text) =>
					text.setPlaceholder("192.168.1.xxx").inputEl.setAttribute(
						"id",
						"kobo-setup-ip"
					)
				)
				.addButton((button) =>
					button
						.setButtonText("Connect and set up")
						.setCta()
						.onClick(async () => {
							const ipInput = containerEl.querySelector(
								"#kobo-setup-ip"
							) as HTMLInputElement | null;
							const ip = ipInput?.value?.trim();
							if (!ip) {
								new Notice("Enter the Kobo's IP address first.");
								return;
							}
							await this.plugin.setupWifiConnection(ip);
							this.display();
						})
				);
		}

		new Setting(containerEl)
			.setName("SSH port")
			.setDesc("Default is 2222.")
			.addText((text) =>
				text
					.setPlaceholder("2222")
					.setValue(String(this.plugin.settings.sshPort))
					.onChange(async (value) => {
						const port = parseInt(value, 10);
						if (!isNaN(port) && port > 0) {
							this.plugin.settings.sshPort = port;
							await this.plugin.saveSettings();
						}
					})
			);
	}

	private displayOutputSettings(containerEl: HTMLElement): void {
		new Setting(containerEl)
			.setName("Output folder")
			.setDesc("Vault folder where book highlight notes will be created.")
			.addText((text) =>
				text
					.setPlaceholder("Reference/Books")
					.setValue(this.plugin.settings.outputFolder)
					.onChange(async (value) => {
						this.plugin.settings.outputFolder = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Source label")
			.setDesc("Value for the 'source' field in generated notes.")
			.addText((text) =>
				text
					.setPlaceholder("KOReader")
					.setValue(this.plugin.settings.source)
					.onChange(async (value) => {
						this.plugin.settings.source = value;
						await this.plugin.saveSettings();
					})
			);
	}
}
