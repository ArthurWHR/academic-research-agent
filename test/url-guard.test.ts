import { describe, expect, it } from "vitest";
import {
	createPinnedLookup,
	isBlockedAddress,
	normalizeUrlKey,
	resolvePinnedAddress,
	validateTargetUrl,
} from "../src/download/url-guard.ts";
import { DownloadFailure } from "../src/download/errors.ts";

function failureCode(run: () => unknown): string | undefined {
	try {
		run();
	} catch (error) {
		return error instanceof DownloadFailure ? error.code : "not-a-download-failure";
	}
	return undefined;
}

describe("URL guard", () => {
	it.each([
		"ftp://example.org/a.pdf",
		"file:///etc/passwd",
		"http://user:pass@example.org/a.pdf",
		"http://localhost/a.pdf",
		"http://metadata.google.internal/a.pdf",
		"http://127.0.0.1/a.pdf",
		"http://[::1]/a.pdf",
		"http://10.0.0.1/a.pdf",
		"http://169.254.169.254/latest/meta-data",
		"http://100.64.0.1/a.pdf",
		"http://192.168.1.1/a.pdf",
		"http://172.16.0.1/a.pdf",
		"http://0.0.0.0/a.pdf",
		"http://224.0.0.1/a.pdf",
	])("rejects %s", (url) => {
		expect(failureCode(() => validateTargetUrl(url))).toBeDefined();
	});

	it("accepts public http and https URLs", () => {
		expect(validateTargetUrl("https://example.org/a.pdf").hostname).toBe("example.org");
		expect(validateTargetUrl("http://8.8.8.8/a.pdf").hostname).toBe("8.8.8.8");
	});

	it("allows loopback only with the test escape hatch", () => {
		expect(validateTargetUrl("http://127.0.0.1/a.pdf", { allowPrivateAddresses: true }).hostname).toBe(
			"127.0.0.1",
		);
	});

	it("classifies IPv4 and IPv6 addresses", () => {
		const blocked = [
			"0.0.0.0",
			"10.1.2.3",
			"100.64.1.1",
			"127.0.0.1",
			"169.254.1.1",
			"172.16.0.1",
			"172.31.255.255",
			"192.0.2.1",
			"192.168.0.1",
			"198.18.0.1",
			"203.0.113.1",
			"224.0.0.1",
			"255.255.255.255",
			"::",
			"::1",
			"fc00::1",
			"fd12::1",
			"fe80::1",
			"ff02::1",
			"2001:db8::1",
			"::ffff:127.0.0.1",
			"64:ff9b::7f00:1",
		];
		for (const address of blocked) {
			expect(isBlockedAddress(address), address).toBe(true);
		}
		for (const address of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
			expect(isBlockedAddress(address), address).toBe(false);
		}
	});

	it("resolves literal addresses without DNS", async () => {
		await expect(resolvePinnedAddress("127.0.0.1")).rejects.toMatchObject({ code: "blocked_url" });
		await expect(
			resolvePinnedAddress("127.0.0.1", { allowPrivateAddresses: true }),
		).resolves.toEqual({ address: "127.0.0.1", family: 4 });
	});

	it("returns every address when the socket lookup asks for all", async () => {
		const lookup = createPinnedLookup({ allowPrivateAddresses: true });
		const addresses = await new Promise<Array<{ address: string; family: number }>>(
			(resolve, reject) => {
				lookup("localhost", { all: true }, (error, result) => {
					if (error) reject(error);
					else resolve(Array.isArray(result) ? result : []);
				});
			},
		);
		expect(addresses.length).toBeGreaterThan(0);
		for (const entry of addresses) {
			expect(typeof entry.address).toBe("string");
			expect([4, 6]).toContain(entry.family);
		}

		const single = await new Promise<{ address: string; family?: number }>(
			(resolve, reject) => {
				lookup("localhost", {}, (error, address, family) => {
					if (error) reject(error);
					else resolve({ address: address as string, family });
				});
			},
		);
		expect(typeof single.address).toBe("string");
		expect([4, 6]).toContain(single.family);
	});

	it("normalizes URL keys for duplicate detection", () => {
		expect(normalizeUrlKey("https://Example.org/a.pdf#page=2")).toBe("https://example.org/a.pdf");
		expect(normalizeUrlKey("https://example.org:443/a.pdf")).toBe("https://example.org/a.pdf");
	});
});
