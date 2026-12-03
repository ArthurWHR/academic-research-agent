// Shared HTTP doubles for provider tests. No test in this file touches the network.

import type { HttpClient, HttpGetOptions, HttpResponse } from "../src/transport/http.ts";

export interface RecordedRequest {
	readonly url: string;
	readonly headers: Readonly<Record<string, string>> | undefined;
}

export function httpReturning(
	body: string,
	status = 200,
	responseHeaders: Record<string, string> = {},
): { client: HttpClient; requests: RecordedRequest[] } {
	const requests: RecordedRequest[] = [];
	return {
		requests,
		client: {
			async get(url: string, options?: HttpGetOptions): Promise<HttpResponse> {
				requests.push({ url, headers: options?.headers });
				return { status, headers: new Headers(responseHeaders), body };
			},
		},
	};
}

export function httpThrowing(error: Error): HttpClient {
	return {
		async get() {
			throw error;
		},
	};
}
