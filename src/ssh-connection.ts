import { execSync, execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";

const KOBO_SSH_USER = "root";
const KOBO_AUTHORIZED_KEYS_PATH =
	"/mnt/onboard/.adds/koreader/settings/SSH/authorized_keys";
const KOBO_ONBOARD_PATH = "/mnt/onboard";
const SSH_TIMEOUT_SECS = 10;

export interface SshKeyPair {
	privateKey: string;
	publicKey: string;
}

/**
 * Generates an ECDSA key pair and stores it in the plugin directory.
 */
export function generateAndStoreKeyPair(pluginDir: string): SshKeyPair {
	const keyDir = path.join(pluginDir, "ssh-keys");
	const privateKeyPath = path.join(keyDir, "kobo_ecdsa");
	const publicKeyPath = path.join(keyDir, "kobo_ecdsa.pub");

	if (!fs.existsSync(keyDir)) {
		fs.mkdirSync(keyDir, { recursive: true });
	}

	try { fs.unlinkSync(privateKeyPath); } catch { /* ignore */ }
	try { fs.unlinkSync(publicKeyPath); } catch { /* ignore */ }

	execSync(
		`ssh-keygen -t ecdsa -b 256 -f "${privateKeyPath}" -N "" -q`,
		{ timeout: 10000 }
	);

	const privateKey = fs.readFileSync(privateKeyPath, "utf-8");
	const publicKey = fs.readFileSync(publicKeyPath, "utf-8").trim();

	fs.chmodSync(privateKeyPath, 0o600);

	return { privateKey, publicKey };
}

export function getPrivateKeyPath(pluginDir: string): string {
	return path.join(pluginDir, "ssh-keys", "kobo_ecdsa");
}

function sshOptions(keyPath: string | null, port: number): string[] {
	const opts = [
		"-o", "StrictHostKeyChecking=no",
		"-o", "UserKnownHostsFile=/dev/null",
		"-o", `ConnectTimeout=${SSH_TIMEOUT_SECS}`,
		"-o", "LogLevel=ERROR",
		"-T", "-x",
		"-p", String(port),
	];
	if (keyPath) {
		opts.push("-i", keyPath);
	}
	return opts;
}

function execFileAsync(
	command: string,
	args: string[],
	timeoutMs: number
): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(
			command,
			args,
			{ encoding: "utf-8", timeout: timeoutMs },
			(error, stdout) => {
				if (error) reject(error);
				else resolve(stdout);
			}
		);
	});
}

function execAsync(command: string, timeoutMs: number): Promise<string> {
	return new Promise((resolve, reject) => {
		const { exec } = require("child_process");
		exec(
			command,
			{ encoding: "utf-8", timeout: timeoutMs },
			(error: Error | null, stdout: string) => {
				if (error) reject(error);
				else resolve(stdout);
			}
		);
	});
}

export async function testConnection(
	ip: string,
	port: number,
	keyPath: string | null
): Promise<boolean> {
	try {
		const opts = sshOptions(keyPath, port);
		const args = [...opts, `${KOBO_SSH_USER}@${ip}`, "echo ok"];
		const result = await execFileAsync(
			"ssh",
			args,
			(SSH_TIMEOUT_SECS + 5) * 1000
		);
		return result.trim() === "ok";
	} catch {
		return false;
	}
}

export async function testPasswordlessConnection(
	ip: string,
	port: number
): Promise<boolean> {
	try {
		const opts = [
			"-o", "StrictHostKeyChecking=no",
			"-o", "UserKnownHostsFile=/dev/null",
			"-o", `ConnectTimeout=${SSH_TIMEOUT_SECS}`,
			"-o", "LogLevel=ERROR",
			"-o", "PasswordAuthentication=yes",
			"-o", "PubkeyAuthentication=no",
			"-T", "-x",
			"-p", String(port),
		];
		const result = await execAsync(
			`echo "" | ssh ${opts.join(" ")} ${KOBO_SSH_USER}@${ip} "echo ok" 2>/dev/null`,
			(SSH_TIMEOUT_SECS + 5) * 1000
		);
		return result.trim() === "ok";
	} catch {
		return false;
	}
}

export async function installPublicKey(
	ip: string,
	port: number,
	publicKey: string
): Promise<void> {
	const sshDir = path.posix.dirname(KOBO_AUTHORIZED_KEYS_PATH);
	const cmd = [
		`mkdir -p "${sshDir}"`,
		`grep -qF "${publicKey}" "${KOBO_AUTHORIZED_KEYS_PATH}" 2>/dev/null || echo "${publicKey}" >> "${KOBO_AUTHORIZED_KEYS_PATH}"`,
	].join(" && ");

	const opts = [
		"-o", "StrictHostKeyChecking=no",
		"-o", "UserKnownHostsFile=/dev/null",
		"-o", `ConnectTimeout=${SSH_TIMEOUT_SECS}`,
		"-o", "LogLevel=ERROR",
		"-o", "PasswordAuthentication=yes",
		"-o", "PubkeyAuthentication=no",
		"-T", "-x",
		"-p", String(port),
	];

	await execAsync(
		`echo "" | ssh ${opts.join(" ")} ${KOBO_SSH_USER}@${ip} '${cmd}' 2>/dev/null`,
		(SSH_TIMEOUT_SECS + 5) * 1000
	);
}

export async function listRemoteDir(
	ip: string,
	port: number,
	keyPath: string,
	remotePath: string
): Promise<{ name: string; isDirectory: boolean }[]> {
	const opts = sshOptions(keyPath, port);
	const cmd = `ls -1F "${remotePath}" 2>/dev/null`;
	const args = [...opts, `${KOBO_SSH_USER}@${ip}`, cmd];

	try {
		const result = await execFileAsync(
			"ssh",
			args,
			(SSH_TIMEOUT_SECS + 10) * 1000
		);

		return result
			.split("\n")
			.filter((line) => line.trim() !== "")
			.map((line) => {
				const isDir = line.endsWith("/");
				const name = isDir ? line.slice(0, -1) : line.replace(/[*@=|]$/, "");
				return { name, isDirectory: isDir };
			});
	} catch {
		return [];
	}
}

export async function readRemoteFile(
	ip: string,
	port: number,
	keyPath: string,
	remotePath: string
): Promise<string> {
	const opts = sshOptions(keyPath, port);
	const args = [...opts, `${KOBO_SSH_USER}@${ip}`, `cat "${remotePath}"`];

	return execFileAsync(
		"ssh",
		args,
		(SSH_TIMEOUT_SECS + 30) * 1000
	);
}

export { KOBO_ONBOARD_PATH };
