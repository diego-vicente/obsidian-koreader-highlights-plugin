import { Notice, Plugin, TFile, Modal, ButtonComponent } from "obsidian";
import {
	DEFAULT_SETTINGS,
	KOReaderHighlightsSettings,
	KOReaderHighlightsSettingTab,
} from "./settings";
import {
	isKoboConnected,
	scanForHighlightsLocal,
	scanForHighlightsSsh,
} from "./kobo-scanner";
import { generateNewBookNote, updateBookNote, bookNoteFilename, hasReadingStatus } from "./note-generator";
import { BookMetadata } from "./lua-parser";
import { findKoboIpQuick, findKoboIpScan, getMacForIp } from "./kobo-discovery";
import { getReadingDatesLocal, getReadingDatesSsh } from "./reading-dates";
import {
	generateAndStoreKeyPair,
	getPrivateKeyPath,
	installPublicKey,
	testPasswordlessConnection,
	testConnection,
	KOBO_ONBOARD_PATH,
} from "./ssh-connection";

export default class KOReaderHighlightsPlugin extends Plugin {
	settings: KOReaderHighlightsSettings;

	private get pluginDir(): string {
		const configDir = this.app.vault.configDir;
		const adapter = this.app.vault.adapter;
		return (adapter as any).getFullPath(`${configDir}/plugins/koreader-highlights`);
	}

	async onload() {
		await this.loadSettings();

		this.addRibbonIcon("book-open", "Import KOReader highlights", () => {
			this.importHighlights();
		});

		this.addCommand({
			id: "import-koreader-highlights",
			name: "Import highlights from Kobo",
			callback: () => this.importHighlights(),
		});

		this.addSettingTab(
			new KOReaderHighlightsSettingTab(this.app, this)
		);
	}

	async importHighlights() {
		let books: BookMetadata[];

		if (this.settings.connectionMode === "usb") {
			books = await this.importViaUsb();
		} else {
			books = await this.importViaWifi();
		}

		if (!books || books.length === 0) return;

		await this.writeBookNotes(books);
	}

	private async importViaUsb(): Promise<BookMetadata[]> {
		const { koboMountPath } = this.settings;

		if (!isKoboConnected(koboMountPath)) {
			new Notice(
				`Kobo not found at ${koboMountPath}. Connect the device and try again.`
			);
			return [];
		}

		new Notice("Scanning for KOReader highlights (USB)...");
		const books = await scanForHighlightsLocal(koboMountPath);
		const dates = await getReadingDatesLocal(koboMountPath);
		this.enrichBooksWithDates(books, dates);
		return books;
	}

	private async importViaWifi(): Promise<BookMetadata[]> {
		const { koboMac, sshPort } = this.settings;

		if (!koboMac) {
			new Notice(
				"WiFi not configured. Go to plugin settings to set up the connection."
			);
			return [];
		}

		const keyPath = getPrivateKeyPath(this.pluginDir);

		// Fast lookup first
		let ip = findKoboIpQuick(koboMac);

		if (!ip) {
			// Ask user before doing the slow scan
			const shouldScan = await this.confirmNetworkScan();
			if (!shouldScan) return [];

			new Notice("Scanning network for Kobo...");
			ip = findKoboIpScan(koboMac);
		}

		if (!ip) {
			new Notice(
				"Kobo not found on the network. Make sure WiFi and SSH server are enabled on the device."
			);
			return [];
		}

		new Notice(`Connecting to Kobo at ${ip}...`);

		const connected = await testConnection(ip, sshPort, keyPath);
		if (!connected) {
			new Notice(
				"SSH connection failed. Make sure the SSH server is running on the Kobo."
			);
			return [];
		}

		new Notice("Scanning for KOReader highlights (WiFi)...");
		const books = await scanForHighlightsSsh(ip, sshPort, keyPath, KOBO_ONBOARD_PATH);
		const dates = await getReadingDatesSsh(ip, sshPort, keyPath);
		this.enrichBooksWithDates(books, dates);
		return books;
	}

	private confirmNetworkScan(): Promise<boolean> {
		return new Promise((resolve) => {
			const modal = new ConfirmScanModal(this.app, resolve);
			modal.open();
		});
	}

	private enrichBooksWithDates(
		books: BookMetadata[],
		dates: Record<string, { startDate: string; endDate: string }>
	) {
		for (const book of books) {
			const bookDates = dates[book.title];
			if (bookDates) {
				book.startDate = bookDates.startDate;
				book.endDate = bookDates.endDate;
			}
		}
	}

	private async writeBookNotes(books: BookMetadata[]) {
		const { outputFolder } = this.settings;

		if (books.length === 0) {
			new Notice("No books with highlights found on the device.");
			return;
		}

		const folderExists =
			this.app.vault.getAbstractFileByPath(outputFolder);
		if (!folderExists) {
			await this.app.vault.createFolder(outputFolder);
		}

		let created = 0;
		let updated = 0;

		for (const book of books) {
			const filename = bookNoteFilename(book);
			const filePath = `${outputFolder}/${filename}.md`;

			const existingFile =
				this.app.vault.getAbstractFileByPath(filePath);

			if (existingFile && existingFile instanceof TFile) {
				const existingContent = await this.app.vault.read(existingFile);

				// Never overwrite a note the user has marked as finished reading
				if (hasReadingStatus(existingContent, "read")) {
					continue;
				}

				const content = updateBookNote(existingContent, book);
				await this.app.vault.modify(existingFile, content);
				updated++;
			} else {
				const content = generateNewBookNote(book, this.settings);
				await this.app.vault.create(filePath, content);
				created++;
			}

			// Update progress in frontmatter if different or missing
			await this.updateProgress(filePath, book.percentFinished);
		}

		const parts: string[] = [];
		if (created > 0) parts.push(`${created} created`);
		if (updated > 0) parts.push(`${updated} updated`);
		new Notice(
			`Imported highlights from ${books.length} book(s): ${parts.join(", ")}.`
		);
	}

	private async updateProgress(
		filePath: string,
		percentFinished: number
	): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(filePath);
		if (!(file instanceof TFile)) return;

		const content = await this.app.vault.read(file);
		if (!content.startsWith("---")) return;

		const closingIndex = content.indexOf("\n---", 3);
		if (closingIndex === -1) return;

		const fmSection = content.slice(0, closingIndex + 1);
		const rest = content.slice(closingIndex + 1);
		const progressValue = parseFloat(percentFinished.toFixed(4));

		const fieldPattern = /^progress:.*$/m;
		const existingMatch = fmSection.match(fieldPattern);

		if (existingMatch) {
			const existingValue = parseFloat(existingMatch[0].split(":")[1]?.trim() ?? "0");
			if (existingValue === progressValue) return;
		}

		let newFm: string;
		if (fieldPattern.test(fmSection)) {
			newFm = fmSection.replace(
				fieldPattern,
				`progress: ${progressValue}`
			);
		} else {
			newFm = fmSection.trimEnd() + `\nprogress: ${progressValue}\n`;
		}

		await this.app.vault.modify(file, newFm + rest);
	}

	/**
	 * Initial WiFi setup: connects passwordlessly, installs SSH key, records MAC.
	 */
	async setupWifiConnection(ip: string) {
		const { sshPort } = this.settings;

		new Notice(`Connecting to Kobo at ${ip}...`);

		const connected = await testPasswordlessConnection(ip, sshPort);
		if (!connected) {
			new Notice(
				"Could not connect. Make sure 'Login without password' is enabled in KOReader SSH settings and the SSH server is running."
			);
			return;
		}

		try {
			// Generate key pair
			new Notice("Generating SSH key pair...");
			const keyPair = generateAndStoreKeyPair(this.pluginDir);

			// Install public key on the Kobo
			new Notice("Installing public key on Kobo...");
			await installPublicKey(ip, sshPort, keyPair.publicKey);

			// Record the Kobo's MAC address
			const mac = getMacForIp(ip);
			if (!mac) {
				new Notice(
					"Connected and installed key, but could not determine MAC address."
				);
			}

			// Save settings
			this.settings.koboMac = mac || "";
			this.settings.connectionMode = "wifi";
			await this.saveSettings();

			new Notice(
				"WiFi setup complete! You can now disable 'Login without password' on the Kobo."
			);
		} catch (err) {
			new Notice(`Setup failed: ${err}`);
		}
	}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			(await this.loadData()) as Partial<KOReaderHighlightsSettings>
		);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

class ConfirmScanModal extends Modal {
	private resolve: (value: boolean) => void;

	constructor(app: import("obsidian").App, resolve: (value: boolean) => void) {
		super(app);
		this.resolve = resolve;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h3", { text: "Kobo not found" });
		contentEl.createEl("p", {
			text: "The Kobo wasn't found in the network cache. Scan the local network? This may take a few seconds.",
		});

		const buttonContainer = contentEl.createDiv({ cls: "modal-button-container" });

		new ButtonComponent(buttonContainer)
			.setButtonText("Scan network")
			.setCta()
			.onClick(() => {
				this.close();
				this.resolve(true);
			});

		new ButtonComponent(buttonContainer)
			.setButtonText("Cancel")
			.onClick(() => {
				this.close();
				this.resolve(false);
			});
	}

	onClose() {
		this.contentEl.empty();
	}
}
