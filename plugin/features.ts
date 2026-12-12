// Session signals read from the conversation Pi is about to send. No LLM is involved.
// Written for this project (Nebiyou Elias).

export interface Features {
	assistantCalls: number; // assistant responses so far in this session
	failStreak: number; // tool results in a row (most recent first) that were errors
	failingTestRuns: number; // test commands in the last 12 tool results whose output shows failures
	maxSameFileEdits: number; // most edits/writes to one file since the task started
	turnsWithoutProgress: number; // assistant responses since the last successful edit/write
	quietTurns: number; // assistant responses in a row with no failed tool result
	touchedPaths: string[]; // files read, edited or written
	taskText: string; // first user message (for floors only, never for lowering a tier)
	lastAssistantAt?: number; // ms timestamp of the last response
	lastModel?: string; // provider/id that produced the last response
	lastPrefixTokens: number; // input + cacheRead + cacheWrite + output of the last response
	newTokensSinceLast: number; // rough size of messages after the last response (chars / 4)
}

const TEST_CMD = /\b(pytest|tox|nox|unittest|npm (run )?test|go test|cargo test|make test)\b/;
const TEST_FAIL = /(\d+ failed|FAILED|ERROR collecting|AssertionError|Traceback \(most recent call last\))/;

function textOf(content: any): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((b: any) => (b?.type === "text" ? b.text : "")).join("\n");
}

export function extractFeatures(messages: readonly any[]): Features {
	const calls = new Map<string, { name: string; args: any }>();
	const assistants = messages.filter((m) => m.role === "assistant");
	const toolResults = messages.filter((m) => m.role === "toolResult");
	const firstUser = messages.find((m) => m.role === "user");

	for (const m of assistants) {
		for (const b of Array.isArray(m.content) ? m.content : []) {
			if (b?.type === "toolCall") calls.set(b.id, { name: b.name, args: b.arguments ?? {} });
		}
	}

	let failStreak = 0;
	for (let i = toolResults.length - 1; i >= 0 && toolResults[i].isError; i--) failStreak++;

	let failingTestRuns = 0;
	for (const r of toolResults.slice(-12)) {
		const call = calls.get(r.toolCallId);
		const cmd = String(call?.args?.command ?? "");
		if (call?.name === "bash" && TEST_CMD.test(cmd) && (r.isError || TEST_FAIL.test(textOf(r.content)))) failingTestRuns++;
	}

	const editCounts = new Map<string, number>();
	const touched = new Set<string>();
	for (const c of calls.values()) {
		const p = c.args?.path ?? c.args?.file_path;
		if (typeof p === "string") {
			touched.add(p);
			if (c.name === "edit" || c.name === "write") editCounts.set(p, (editCounts.get(p) ?? 0) + 1);
		}
	}

	// Walk messages once to count progress and quiet turns.
	let turnsWithoutProgress = 0;
	let quietTurns = 0;
	for (const m of messages) {
		if (m.role === "assistant") {
			turnsWithoutProgress++;
			quietTurns++;
		} else if (m.role === "toolResult") {
			if (m.isError) quietTurns = 0;
			else if (m.toolName === "edit" || m.toolName === "write") turnsWithoutProgress = 0;
		}
	}

	const last = assistants.at(-1);
	const lastIdx = last ? messages.lastIndexOf(last) : -1;
	const u = last?.usage ?? {};
	const lastPrefixTokens = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0) + (u.output ?? 0);
	const newChars = messages
		.slice(lastIdx + 1)
		.reduce((n: number, m: any) => n + textOf(m.content).length + JSON.stringify(m.content ?? "").length / 4, 0);

	return {
		assistantCalls: assistants.length,
		failStreak,
		failingTestRuns,
		maxSameFileEdits: Math.max(0, ...editCounts.values()),
		turnsWithoutProgress,
		quietTurns,
		touchedPaths: [...touched],
		taskText: textOf(firstUser?.content).slice(0, 4000),
		lastAssistantAt: last?.timestamp,
		lastModel: last ? `${last.provider}/${last.model}` : undefined,
		lastPrefixTokens,
		newTokensSinceLast: Math.round(newChars / 4),
	};
}
