import { describe, expect, it } from "vitest";
import {
	proxyFromEnv,
	proxyFromWindowsRegistry,
	redactProxyUrl,
} from "../src/transport/proxy.ts";

describe("proxy discovery", () => {
	it("reads standard proxy variables", () => {
		const settings = proxyFromEnv({
			HTTPS_PROXY: "http://127.0.0.1:7897",
			NO_PROXY: "localhost,127.0.0.1",
		});
		expect(settings).toEqual({
			httpsProxy: "http://127.0.0.1:7897",
			noProxy: "localhost,127.0.0.1",
			source: "env",
		});
	});

	it("falls back to ALL_PROXY and adds a missing scheme", () => {
		expect(proxyFromEnv({ ALL_PROXY: "127.0.0.1:7897" })).toEqual({
			httpProxy: "http://127.0.0.1:7897",
			httpsProxy: "http://127.0.0.1:7897",
			source: "env",
		});
	});

	it("ignores invalid proxy values", () => {
		expect(proxyFromEnv({ HTTPS_PROXY: "not a url" })).toBeUndefined();
		expect(proxyFromEnv({})).toBeUndefined();
	});

	it("parses the Windows Internet Settings proxy", () => {
		const output = [
			"HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
			"    ProxyEnable    REG_DWORD    0x1",
			"    ProxyServer    REG_SZ    127.0.0.1:7897",
			"    ProxyOverride    REG_SZ    *.local;<local>",
		].join("\r\n");
		expect(proxyFromWindowsRegistry(output)).toEqual({
			httpProxy: "http://127.0.0.1:7897",
			httpsProxy: "http://127.0.0.1:7897",
			noProxy: "*.local,localhost,127.0.0.1,::1",
		});
	});

	it("honors per-protocol Windows proxies", () => {
		const output = [
			"    ProxyEnable    REG_DWORD    0x1",
			"    ProxyServer    REG_SZ    http=127.0.0.1:1;https=127.0.0.1:2",
		].join("\r\n");
		expect(proxyFromWindowsRegistry(output)).toEqual({
			httpProxy: "http://127.0.0.1:1",
			httpsProxy: "http://127.0.0.1:2",
		});
	});

	it("ignores a disabled Windows proxy", () => {
		const output = [
			"    ProxyEnable    REG_DWORD    0x0",
			"    ProxyServer    REG_SZ    127.0.0.1:7897",
		].join("\r\n");
		expect(proxyFromWindowsRegistry(output)).toBeUndefined();
	});

	it("redacts credentials in displayed proxy URLs", () => {
		expect(redactProxyUrl("http://user:secret@127.0.0.1:7897")).toBe(
			"http://127.0.0.1:7897",
		);
	});
});
