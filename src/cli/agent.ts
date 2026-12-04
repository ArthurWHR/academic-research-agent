// CLI entry point: run the research agent from the terminal.
//
//   ANTHROPIC_API_KEY=... npm run agent -- "Find recent papers about retrieval evaluation."

import { createResearchAgent } from "../agent.ts";
import { loadConfig } from "../config.ts";
import { createSearchService } from "../search/factory.ts";
import { installProxyFromEnv } from "../transport/proxy.ts";

installProxyFromEnv();

const prompt = process.argv.slice(2).join(" ").trim();
if (prompt.length === 0) {
	console.error('Usage: npm run agent -- "Find recent papers about ..."');
	process.exit(2);
}

const service = createSearchService(loadConfig());
const agent = createResearchAgent({ searcher: service });

agent.subscribe((event) => {
	switch (event.type) {
		case "message_update":
			if (event.assistantMessageEvent.type === "text_delta") {
				process.stdout.write(event.assistantMessageEvent.delta);
			}
			break;
		case "tool_execution_start":
			process.stdout.write(`\n[${event.toolName}] `);
			break;
		case "tool_execution_end":
			process.stdout.write(`[${event.isError ? "failed" : "done"}]\n`);
			break;
	}
});

await agent.prompt(prompt);
process.stdout.write("\n");
if (agent.state.errorMessage !== undefined) {
	console.error(agent.state.errorMessage);
	process.exitCode = 1;
}
