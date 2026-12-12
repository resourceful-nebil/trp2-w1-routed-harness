// Decision records: one JSONL line per decision, plus the receipt at the end of the task.
// Written for this project (Nebiyou Elias).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const TRACE_DIR = process.env.ROUTER_TRACE_DIR || path.join(os.homedir(), ".pi", "router");

function ensure(): void {
	fs.mkdirSync(TRACE_DIR, { recursive: true });
}

export function writeRecord(file: string, record: unknown): void {
	try {
		ensure();
		fs.appendFileSync(path.join(TRACE_DIR, file), JSON.stringify(record) + "\n");
	} catch (e) {
		// Tracing must never break the agent run.
		console.error("router: trace write failed", e);
	}
}

export function writeJson(file: string, data: unknown): void {
	try {
		ensure();
		fs.writeFileSync(path.join(TRACE_DIR, file), JSON.stringify(data, null, 2));
	} catch (e) {
		console.error("router: write failed", e);
	}
}
