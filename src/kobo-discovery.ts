import { execSync, exec } from "child_process";

const KOBO_SSH_PORT = 2222;
const SCAN_TIMEOUT_MS = 8000;

/**
 * Quick lookup: check ARP table for the Kobo's MAC address.
 * Returns the IP if found, null if the ARP entry has expired.
 */
export function findKoboIpQuick(mac: string): string | null {
	if (!mac) return null;
	return lookupMacInArp(mac.toLowerCase().trim());
}

/**
 * Slow scan: scan the local subnet for devices with SSH on port 2222,
 * then re-check the ARP table. Takes up to ~8 seconds.
 */
export function findKoboIpScan(mac: string): string | null {
	if (!mac) return null;
	scanSubnetForSshPort();
	return lookupMacInArp(mac.toLowerCase().trim());
}

/**
 * Resolves the MAC address for a given IP from the ARP table.
 */
export function getMacForIp(ip: string): string | null {
	try {
		const arpOutput = execSync("arp -a", { encoding: "utf-8", timeout: 5000 });

		for (const line of arpOutput.split("\n")) {
			const macMatch = line.match(
				/\((\d+\.\d+\.\d+\.\d+)\)\s+at\s+([0-9a-f:]+)/i
			);
			if (!macMatch) continue;

			if (macMatch[1] === ip && macMatch[2]) {
				return macMatch[2].toLowerCase();
			}
		}
	} catch {
		// arp command failed
	}

	return null;
}

/**
 * Scans the local subnet for devices listening on the Kobo SSH port.
 * Uses parallel nc (netcat) probes to quickly find the device,
 * which also populates the ARP table as a side effect.
 */
function scanSubnetForSshPort(): void {
	const subnet = getLocalSubnet();
	if (!subnet) return;

	try {
		// Scan common DHCP range (.100-.254) in parallel using background jobs
		// nc -z -G 1 tests TCP connection with 1 second timeout
		const scanCmd = `for i in $(seq 100 254); do nc -z -G 1 ${subnet}.$i ${KOBO_SSH_PORT} 2>/dev/null & done; wait`;
		execSync(scanCmd, { timeout: SCAN_TIMEOUT_MS, encoding: "utf-8" });
	} catch {
		// Timeout or failures expected for most IPs
	}
}

/**
 * Gets the local subnet prefix (e.g., "192.168.1") from the default interface.
 */
function getLocalSubnet(): string | null {
	try {
		const routeOutput = execSync("route -n get default 2>/dev/null", {
			encoding: "utf-8",
			timeout: 3000,
		});
		const ifaceMatch = routeOutput.match(/interface:\s*(\S+)/);
		const iface = ifaceMatch?.[1] ?? "en0";

		const ifconfigOutput = execSync(`ifconfig ${iface}`, {
			encoding: "utf-8",
			timeout: 3000,
		});
		const subnetMatch = ifconfigOutput.match(/inet\s+(\d+\.\d+\.\d+)\.\d+/);
		return subnetMatch?.[1] ?? null;
	} catch {
		return null;
	}
}

function lookupMacInArp(normalizedMac: string): string | null {
	try {
		const arpOutput = execSync("arp -a", { encoding: "utf-8", timeout: 5000 });

		for (const line of arpOutput.split("\n")) {
			const macMatch = line.match(
				/\((\d+\.\d+\.\d+\.\d+)\)\s+at\s+([0-9a-f:]+)/i
			);
			if (!macMatch) continue;

			const ip = macMatch[1];
			const entryMac = macMatch[2]?.toLowerCase();

			if (entryMac === normalizedMac) {
				return ip ?? null;
			}
		}
	} catch {
		// arp command failed
	}

	return null;
}
