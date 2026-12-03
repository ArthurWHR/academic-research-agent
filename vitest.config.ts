import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["test/**/*.test.ts"],
		environment: "node",
		// Node 26.14 + Vitest 4.1.12 fails to initialize the threads/forks pools
		// ("failed to find the current suite"). vmForks runs the same tests in a VM.
		pool: "vmForks",
	},
});
