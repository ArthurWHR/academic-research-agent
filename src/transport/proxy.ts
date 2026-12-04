// Proxy discovery for outbound HTTP. Node's http.request/fetch do not read the Windows system proxy,
// so the browser can be fast while the app connects directly. Standard proxy variables win; on
// Windows we fall back to the Internet Settings proxy so both take the same route.

import { spawnSync } from "node:child_process";
import http from "node:http";

export interface ProxySettings {
	readonly httpProxy?: string;
	readonly httpsProxy?: string;
	readonly noProxy?: string;
	readonly source: "env" | "system";
}

export interface WindowsProxy {
	readonly httpProxy?: string;
	readonly httpsProxy?: string;
	readonly noProxy?: string;
}

interface ProxyCapableHttp {
	setGlobalProxyFromEnv?: (env: NodeJS.ProcessEnv) => () => void;
}

/** Install Node's global proxy agents. Returns the settings actually used, if any. */
export function installProxyFromEnv(
	env: NodeJS.ProcessEnv = process.env,
): ProxySettings | undefined {
	const settings = proxyFromEnv(env) ?? systemProxyFromWindows(env);
	if (settings === undefined) return undefined;
	const setGlobalProxyFromEnv = (http as typeof http & ProxyCapableHttp).setGlobalProxyFromEnv;
	// Node gained proxy support in 24; older runtimes simply keep connecting directly.
	if (typeof setGlobalProxyFromEnv !== "function") return undefined;
	const proxyEnv: NodeJS.ProcessEnv = { ...env };
	if (settings.httpProxy !== undefined) proxyEnv.HTTP_PROXY = settings.httpProxy;
	if (settings.httpsProxy !== undefined) proxyEnv.HTTPS_PROXY = settings.httpsProxy;
	if (settings.noProxy !== undefined) proxyEnv.NO_PROXY = settings.noProxy;
	setGlobalProxyFromEnv(proxyEnv);
	return settings;
}

export function proxyFromEnv(env: NodeJS.ProcessEnv): ProxySettings | undefined {
	const all = firstValue(env.ALL_PROXY, env.all_proxy);
	const httpProxy = normalizeProxy(firstValue(env.HTTP_PROXY, env.http_proxy, all));
	const httpsProxy = normalizeProxy(firstValue(env.HTTPS_PROXY, env.https_proxy, all));
	if (httpProxy === undefined && httpsProxy === undefined) return undefined;
	const noProxy = firstValue(env.NO_PROXY, env.no_proxy)?.trim();
	return {
		...(httpProxy === undefined ? {} : { httpProxy }),
		...(httpsProxy === undefined ? {} : { httpsProxy }),
		...(noProxy === undefined || noProxy.length === 0 ? {} : { noProxy }),
		source: "env",
	};
}

/** Read the per-user Windows proxy. Set RESEARCH_USE_SYSTEM_PROXY=0 to opt out. */
export function systemProxyFromWindows(
	env: NodeJS.ProcessEnv = process.env,
): ProxySettings | undefined {
	if (process.platform !== "win32") return undefined;
	if (isDisabled(env.RESEARCH_USE_SYSTEM_PROXY)) return undefined;
	const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
	let output: string;
	try {
		const result = spawnSync("reg", ["query", key], {
			encoding: "utf8",
			timeout: 2000,
			windowsHide: true,
		});
		if (result.status !== 0 || typeof result.stdout !== "string") return undefined;
		output = result.stdout;
	} catch {
		return undefined;
	}
	const parsed = proxyFromWindowsRegistry(output);
	if (parsed === undefined) return undefined;
	const noProxy = firstValue(env.NO_PROXY, env.no_proxy);
	// Local embedding servers (Ollama, LM Studio) must never be sent through the system proxy.
	const bypass = [
		...(noProxy === undefined ? [] : [noProxy]),
		...(parsed.noProxy === undefined ? [] : [parsed.noProxy]),
		"localhost",
		"127.0.0.1",
		"::1",
	];
	return {
		...parsed,
		noProxy: [...new Set(bypass)].join(","),
		source: "system",
	};
}

/** Parse `reg query` output for the Internet Settings key. Exported for tests. */
export function proxyFromWindowsRegistry(output: string): WindowsProxy | undefined {
	if (!/ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(output)) return undefined;
	const server = registryValue(output, "ProxyServer");
	if (server === undefined) return undefined;
	const httpProxy = pickWindowsProxy(server, "http");
	const httpsProxy = pickWindowsProxy(server, "https") ?? httpProxy;
	if (httpProxy === undefined && httpsProxy === undefined) return undefined;
	const override = registryValue(output, "ProxyOverride");
	const noProxy = override === undefined ? undefined : noProxyFromOverride(override);
	return {
		...(httpProxy === undefined ? {} : { httpProxy }),
		...(httpsProxy === undefined ? {} : { httpsProxy }),
		...(noProxy === undefined ? {} : { noProxy }),
	};
}

/** Show a proxy URL without embedded credentials, for startup logs. */
export function redactProxyUrl(value: string): string {
	try {
		const url = new URL(value);
		return `${url.protocol}//${url.host}`;
	} catch {
		return value;
	}
}

function registryValue(output: string, name: string): string | undefined {
	const pattern = new RegExp(`${name}\\s+REG_SZ\\s+(.+?)\\s*$`, "im");
	return pattern.exec(output)?.[1]?.trim();
}

function pickWindowsProxy(server: string, scheme: "http" | "https"): string | undefined {
	if (!server.includes("=")) return normalizeProxy(server);
	for (const entry of server.split(";")) {
		const [key, value] = entry.split("=", 2);
		if (key?.trim().toLowerCase() === scheme && value !== undefined) {
			return normalizeProxy(value);
		}
	}
	return undefined;
}

function noProxyFromOverride(value: string): string | undefined {
	const parts: string[] = [];
	for (const raw of value.split(";")) {
		const entry = raw.trim();
		if (entry.length === 0) continue;
		if (entry.toLowerCase() === "<local>") {
			parts.push("localhost", "127.0.0.1", "::1");
		} else {
			parts.push(entry);
		}
	}
	return parts.length === 0 ? undefined : parts.join(",");
}

function normalizeProxy(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;
	const trimmed = value.trim();
	if (trimmed.length === 0) return undefined;
	const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
		? trimmed
		: `http://${trimmed}`;
	try {
		const url = new URL(withScheme);
		if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
		return withScheme;
	} catch {
		return undefined;
	}
}

function firstValue(...values: Array<string | undefined>): string | undefined {
	for (const value of values) {
		const trimmed = value?.trim();
		if (trimmed !== undefined && trimmed.length > 0) return trimmed;
	}
	return undefined;
}

function isDisabled(value: string | undefined): boolean {
	if (value === undefined) return false;
	const normalized = value.trim().toLowerCase();
	return normalized === "0" || normalized === "false" || normalized === "off" || normalized === "no";
}
