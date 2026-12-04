// URL and address safety for downloads. The same checks run before a request and again after every
// redirect. DNS is resolved once per hop and the validated address is pinned through the socket
// lookup hook, so the address checked is the address connected to.

import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupFunction } from "node:net";
import net from "node:net";
import { DownloadFailure } from "./errors.ts";

export interface UrlGuardOptions {
	/**
	 * Test-only escape hatch. It lets tests reach a loopback HTTP server. It must never be enabled
	 * by the UI or CLI.
	 */
	readonly allowPrivateAddresses?: boolean;
}

const BLOCKED_HOSTNAMES = new Set([
	"localhost",
	"metadata",
	"metadata.google.internal",
	"metadata.goog",
	"instance-data",
	"kubernetes.default.svc",
]);

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal"];

/** Validate scheme, credentials and literal addresses. Does not resolve DNS. */
export function validateTargetUrl(raw: string, options: UrlGuardOptions = {}): URL {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new DownloadFailure("invalid_url", `Not a valid URL: ${raw.slice(0, 120)}`);
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new DownloadFailure("blocked_url", `Unsupported URL scheme: ${url.protocol}`);
	}
	if (url.username.length > 0 || url.password.length > 0) {
		throw new DownloadFailure("blocked_url", "URLs with embedded credentials are not allowed");
	}
	const hostname = bareHostname(url.hostname);
	if (hostname.length === 0) {
		throw new DownloadFailure("invalid_url", "URL has no hostname");
	}
	if (options.allowPrivateAddresses !== true) {
		if (BLOCKED_HOSTNAMES.has(hostname)) {
			throw new DownloadFailure("blocked_url", `Refusing to download from ${hostname}`);
		}
		if (BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
			throw new DownloadFailure("blocked_url", `Refusing to download from ${hostname}`);
		}
		const family = net.isIP(hostname);
		if (family !== 0 && isBlockedAddress(hostname)) {
			throw new DownloadFailure("blocked_url", `Refusing to download from a non-public address: ${hostname}`);
		}
	}
	return url;
}

export interface PinnedAddress {
	readonly address: string;
	readonly family: 4 | 6;
}

/**
 * Resolve a hostname and validate every returned address. All validated addresses are returned so
 * the socket `lookup` hook can satisfy Node's `all: true` requests (used by autoSelectFamily) as
 * well as single-address lookups.
 */
export async function resolvePinnedAddresses(
	hostname: string,
	options: UrlGuardOptions = {},
): Promise<PinnedAddress[]> {
	const bare = bareHostname(hostname);
	const literalFamily = net.isIP(bare);
	if (literalFamily === 4 || literalFamily === 6) {
		if (options.allowPrivateAddresses !== true && isBlockedAddress(bare)) {
			throw new DownloadFailure("blocked_url", `Refusing to connect to a non-public address: ${bare}`);
		}
		return [{ address: bare, family: literalFamily }];
	}
	let results: readonly { address: string; family: number }[];
	try {
		results = await dnsLookup(bare, { all: true, verbatim: true });
	} catch {
		throw new DownloadFailure("network", `Could not resolve ${bare}`, { retryable: true });
	}
	if (results.length === 0) {
		throw new DownloadFailure("network", `Could not resolve ${bare}`, { retryable: true });
	}
	if (options.allowPrivateAddresses !== true) {
		for (const result of results) {
			if (isBlockedAddress(result.address)) {
				throw new DownloadFailure(
					"blocked_url",
					`${bare} resolves to a non-public address (${result.address})`,
				);
			}
		}
	}
	const addresses: PinnedAddress[] = results.map((result) => ({
		address: result.address,
		family: result.family === 6 ? 6 : 4,
	}));
	// Prefer IPv4, matching the previous single-address behaviour; IPv6 stays as a fallback.
	return [
		...addresses.filter((entry) => entry.family === 4),
		...addresses.filter((entry) => entry.family === 6),
	];
}

/**
 * Resolve a hostname and validate every returned address. The first address is returned for the
 * socket `lookup` hook; a hostname resolving to any blocked address is rejected outright.
 */
export async function resolvePinnedAddress(
	hostname: string,
	options: UrlGuardOptions = {},
): Promise<PinnedAddress> {
	const [first] = await resolvePinnedAddresses(hostname, options);
	if (first === undefined) {
		throw new DownloadFailure("network", `Could not resolve ${bareHostname(hostname)}`, {
			retryable: true,
		});
	}
	return first;
}

/** A `lookup` implementation for `http.request`/`https.request` that applies the guard. */
export function createPinnedLookup(options: UrlGuardOptions = {}): LookupFunction {
	return (hostname, lookupOptions, callback) => {
		resolvePinnedAddresses(hostname, options).then(
			(addresses) => {
				if (lookupOptions.all === true) {
					callback(null, addresses);
					return;
				}
				const first = addresses[0];
				if (first === undefined) {
					callback(new Error(`Could not resolve ${hostname}`), "", 0);
					return;
				}
				callback(null, first.address, first.family);
			},
			(error: unknown) => {
				const failure =
					error instanceof DownloadFailure
						? error
						: new DownloadFailure("network", error instanceof Error ? error.message : String(error));
				const nodeError = Object.assign(new Error(failure.message), {
					code: failure.code === "blocked_url" ? "EBLOCKEDADDRESS" : "ENETUNREACH",
					cause: failure,
				}) as NodeJS.ErrnoException;
				callback(nodeError, lookupOptions.all === true ? [] : "", 0);
			},
		);
	};
}

/** True for loopback, private, link-local, CGNAT, multicast, reserved and metadata addresses. */
export function isBlockedAddress(address: string): boolean {
	const bare = address.split("%")[0] ?? address;
	const family = net.isIP(bare);
	if (family === 4) return isBlockedIpv4(bare);
	if (family === 6) return isBlockedIpv6(bare);
	return true;
}

/** A URL key used for duplicate detection: fragments and the default port are irrelevant. */
export function normalizeUrlKey(raw: string): string {
	try {
		const url = new URL(raw);
		url.hash = "";
		return url.toString();
	} catch {
		return raw.trim();
	}
}

function bareHostname(value: string): string {
	return value.replace(/^\[/g, "").replace(/\]$/g, "").toLowerCase();
}

function isBlockedIpv4(address: string): boolean {
	const value = ipv4ToNumber(address);
	if (value === undefined) return true;
	const ranges: ReadonlyArray<readonly [number, number]> = [
		[0x00000000, 8], // "this" network
		[0x0a000000, 8], // private
		[0x64400000, 10], // CGNAT 100.64/10
		[0x7f000000, 8], // loopback
		[0xa9fe0000, 16], // link-local
		[0xac100000, 12], // private 172.16/12
		[0xc0000000, 24], // 192.0.0.0/24
		[0xc0000200, 24], // documentation 192.0.2.0/24
		[0xc0586300, 24], // 192.88.99.0/24
		[0xc0a80000, 16], // private
		[0xc6120000, 15], // benchmarking 198.18/15
		[0xc6336400, 24], // documentation 198.51.100/24
		[0xcb007100, 24], // documentation 203.0.113/24
		[0xe0000000, 4], // multicast
		[0xf0000000, 4], // reserved
	];
	for (const [base, prefix] of ranges) {
		if (inIpv4Range(value, base, prefix)) return true;
	}
	return false;
}

function isBlockedIpv6(address: string): boolean {
	const groups = expandIpv6(address);
	if (groups === undefined) return true;
	if (groups.every((group) => group === 0)) return true;
	const isLoopback = groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1;
	if (isLoopback) return true;
	const first = groups[0] ?? 0;
	// fc00::/7 unique local
	if ((first & 0xfe00) === 0xfc00) return true;
	// fe80::/10 link local
	if ((first & 0xffc0) === 0xfe80) return true;
	// ff00::/8 multicast
	if ((first & 0xff00) === 0xff00) return true;
	// 2001:db8::/32 documentation
	if (first === 0x2001 && groups[1] === 0x0db8) return true;
	// 100::/64 discard
	if (first === 0x0100 && groups.slice(1, 4).every((group) => group === 0)) return true;
	// IPv4-mapped ::ffff:0:0/96
	if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
		return isBlockedIpv4(groupsToIpv4(groups[6] ?? 0, groups[7] ?? 0));
	}
	// NAT64 64:ff9b::/96
	if (first === 0x0064 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) {
		return isBlockedIpv4(groupsToIpv4(groups[6] ?? 0, groups[7] ?? 0));
	}
	// 6to4 2002::/16 embeds an IPv4 address in groups 1 and 2
	if (first === 0x2002) {
		return isBlockedIpv4(groupsToIpv4(groups[1] ?? 0, groups[2] ?? 0));
	}
	return false;
}

function ipv4ToNumber(address: string): number | undefined {
	const parts = address.split(".");
	if (parts.length !== 4) return undefined;
	let value = 0;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return undefined;
		const octet = Number(part);
		if (octet > 255) return undefined;
		value = ((value << 8) | octet) >>> 0;
	}
	return value;
}

function inIpv4Range(value: number, base: number, prefix: number): boolean {
	if (prefix === 0) return true;
	const mask = (0xffffffff << (32 - prefix)) >>> 0;
	return (value & mask) === (base & mask);
}

function groupsToIpv4(high: number, low: number): string {
	return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
}

/** Expand an IPv6 address into eight 16-bit groups. Returns undefined for invalid input. */
function expandIpv6(address: string): number[] | undefined {
	let value = address.split("%")[0] ?? address;
	// Convert a trailing dotted-quad into two hextets.
	const dotted = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value);
	if (dotted !== null) {
		const ipv4 = ipv4ToNumber(dotted[2] ?? "");
		if (ipv4 === undefined) return undefined;
		const high = (ipv4 >>> 16).toString(16);
		const low = (ipv4 & 0xffff).toString(16);
		value = `${dotted[1]}${high}:${low}`;
	}
	const halves = value.split("::");
	if (halves.length > 2) return undefined;
	const parse = (part: string | undefined): number[] => {
		if (part === undefined || part.length === 0) return [];
		const groups = part.split(":");
		const result: number[] = [];
		for (const group of groups) {
			if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return [];
			result.push(Number.parseInt(group, 16));
		}
		return result;
	};
	const head = parse(halves[0]);
	const tail = parse(halves[1]);
	if (head.length === 0 && halves[0] !== "") return undefined;
	if (tail.length === 0 && halves.length === 2 && halves[1] !== "") return undefined;
	if (halves.length === 1) {
		return head.length === 8 ? head : undefined;
	}
	const zeros = 8 - head.length - tail.length;
	if (zeros < 0) return undefined;
	return [...head, ...Array.from({ length: zeros }, () => 0), ...tail];
}
