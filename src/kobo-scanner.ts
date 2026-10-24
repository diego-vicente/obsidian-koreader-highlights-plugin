import * as fs from "fs";
import * as path from "path";
import { parseLuaTable, extractBookMetadata, BookMetadata } from "./lua-parser";
import {
	listRemoteDir,
	readRemoteFile,
} from "./ssh-connection";

const SDR_SUFFIX = ".sdr";
const METADATA_PREFIX = "metadata.";
const METADATA_SUFFIX = ".lua";

// --- Filesystem abstraction ---

interface FsAdapter {
	readdir(dir: string): Promise<{ name: string; isDirectory: boolean }[]>;
	readFile(filePath: string): Promise<string>;
	joinPath(...parts: string[]): string;
}

class LocalFsAdapter implements FsAdapter {
	async readdir(dir: string) {
		const entries = fs.readdirSync(dir, { withFileTypes: true });
		return entries.map((e) => ({ name: e.name, isDirectory: e.isDirectory() }));
	}
	async readFile(filePath: string) {
		return fs.readFileSync(filePath, "utf-8");
	}
	joinPath(...parts: string[]) {
		return path.join(...parts);
	}
}

class SshFsAdapter implements FsAdapter {
	constructor(
		private ip: string,
		private port: number,
		private keyPath: string
	) {}

	async readdir(dir: string) {
		return listRemoteDir(this.ip, this.port, this.keyPath, dir);
	}
	async readFile(filePath: string) {
		return readRemoteFile(this.ip, this.port, this.keyPath, filePath);
	}
	joinPath(...parts: string[]) {
		return path.posix.join(...parts);
	}
}

// --- Public API ---

export function isKoboConnected(mountPath: string): boolean {
	try {
		const koboDir = path.join(mountPath, ".kobo");
		return fs.existsSync(mountPath) && fs.existsSync(koboDir);
	} catch {
		return false;
	}
}

export async function scanForHighlightsLocal(
	mountPath: string
): Promise<BookMetadata[]> {
	const adapter = new LocalFsAdapter();
	return scanWithAdapter(adapter, mountPath);
}

export async function scanForHighlightsSsh(
	ip: string,
	port: number,
	keyPath: string,
	rootPath: string
): Promise<BookMetadata[]> {
	const adapter = new SshFsAdapter(ip, port, keyPath);
	return scanWithAdapter(adapter, rootPath);
}

// --- Internal scanning logic ---

async function scanWithAdapter(
	adapter: FsAdapter,
	rootPath: string
): Promise<BookMetadata[]> {
	const books: BookMetadata[] = [];
	const searchDirs = await findSearchDirs(adapter, rootPath);

	for (const dir of searchDirs) {
		const sdrDirs = await findSdrDirectories(adapter, dir);
		for (const sdrDir of sdrDirs) {
			const metadata = await readMetadataFromSdr(adapter, sdrDir);
			if (metadata) {
				books.push(metadata);
			}
		}
	}

	return books;
}

async function findSearchDirs(
	adapter: FsAdapter,
	rootPath: string
): Promise<string[]> {
	const dirs: string[] = [rootPath];

	try {
		const entries = await adapter.readdir(rootPath);
		for (const entry of entries) {
			if (
				entry.isDirectory &&
				!entry.name.startsWith(".") &&
				entry.name !== "fonts"
			) {
				dirs.push(adapter.joinPath(rootPath, entry.name));
			}
		}
	} catch {
		// Ignore read errors
	}

	return dirs;
}

async function findSdrDirectories(
	adapter: FsAdapter,
	dir: string
): Promise<string[]> {
	const sdrDirs: string[] = [];

	try {
		const entries = await adapter.readdir(dir);
		for (const entry of entries) {
			if (entry.isDirectory && entry.name.endsWith(SDR_SUFFIX)) {
				sdrDirs.push(adapter.joinPath(dir, entry.name));
			}
		}
	} catch {
		// Ignore read errors
	}

	return sdrDirs;
}

async function readMetadataFromSdr(
	adapter: FsAdapter,
	sdrDir: string
): Promise<BookMetadata | null> {
	try {
		const entries = await adapter.readdir(sdrDir);
		const metadataEntry = entries.find(
			(e) =>
				!e.isDirectory &&
				e.name.startsWith(METADATA_PREFIX) &&
				e.name.endsWith(METADATA_SUFFIX)
		);

		if (!metadataEntry) return null;

		const filePath = adapter.joinPath(sdrDir, metadataEntry.name);
		const content = await adapter.readFile(filePath);
		const luaTable = parseLuaTable(content);
		return extractBookMetadata(luaTable);
	} catch (e) {
		console.error(`Failed to parse metadata in ${sdrDir}:`, e);
		return null;
	}
}
