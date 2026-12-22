#!/usr/bin/env node
// Plays Claude Code's stream-json side of the conversations photographed for aya.codes. It edits real files in the
// demo repo, so Aya's own turn diffs, artifacts and subagent panel are what the pictures show. See shots.spec.ts.
const fs = require('node:fs'), path = require('node:path');
const { PAPER, LATENCY_HTML } = { PAPER: { bg: '#faf9f5', ink: '#242c29', muted: '#52615a', accent: '#286859', red: '#943938', scheme: 'light' }, LATENCY_HTML: process.env.SITE_LATENCY_HTML };
const palette = process.env.SITE_PALETTE ? JSON.parse(process.env.SITE_PALETTE) : PAPER;
const write = value => process.stdout.write(JSON.stringify(value) + '\n');
// Everything takes SITE_SLOW times longer than in the film, so the recorder gets enough frames.
const SLOW = Number(process.env.SITE_SLOW) || 1;
const wait = ms => new Promise(done => setTimeout(done, ms * SLOW));
const pending = new Map();
let calls = 0;
const say = text => write({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
const done = result => write({ type: 'result', subtype: 'success', is_error: false, result });
const reply = async text => {
  for (const word of text.match(/\S+\s*/g)) { say(word); await wait(34); }
  // Edit from here cuts the session after this message.
  write({ type: 'assistant', uuid: require('node:crypto').randomUUID(), parent_tool_use_id: null, message: { content: [{ type: 'text', text }] } });
  done(text);
};
/** One finished tool call, as Claude reports it. */
async function tool(name, input, result = 'ok', act) {
  const id = `toolu_${++calls}`;
  write({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', content_block: { type: 'tool_use', id, name, input: {} } } });
  write({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id, name, input }] } });
  act?.(); await wait(420);
  write({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, content: result }] } });
}
const aya = (name, args) => new Promise(resolve => {
  const id = `mcp-${++calls}`; pending.set(id, resolve);
  write({ type: 'control_request', request_id: id, request: { subtype: 'mcp_message', server_name: 'aya', message: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } } } });
});
const put = (file, text) => { const at = path.join(process.cwd(), file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); };

const TAX = `import { api } from "../api";
import type { CartLine, TaxRate } from "../types";

/** Tax rates for every line in the cart, fetched in one request. */
export async function taxRates(lines: CartLine[]): Promise<TaxRate[]> {
  const codes = [...new Set(lines.map((line) => line.taxCode))];
  const rates = await api.post<TaxRate[]>("/tax/rates", { codes });
  const byCode = new Map(rates.map((rate) => [rate.code, rate]));
  return lines.map((line) => byCode.get(line.taxCode)!);
}
`;
const TAX_TEST = `import { expect, test, vi } from "vitest";
import { api } from "../api";
import { taxRates } from "./tax";

test("a cart with 14 lines makes one tax request", async () => {
  const post = vi.spyOn(api, "post").mockResolvedValue([{ code: "A", rate: 0.23 }]);
  const lines = Array.from({ length: 14 }, () => ({ taxCode: "A" }));
  expect(await taxRates(lines)).toHaveLength(14);
  expect(post).toHaveBeenCalledTimes(1);
});
`;

async function agent(id, name, summary) {
  const tool_use_id = `toolu_${id}`;
  write({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: tool_use_id, name: 'Agent', input: { description: name, subagent_type: 'general-purpose', prompt: name } }] } });
  write({ type: 'system', subtype: 'task_started', task_id: id, tool_use_id, description: name, subagent_type: 'general-purpose', is_backgrounded: true, task_type: 'local_agent' });
  write({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id, content: [{ type: 'text', text: 'Async agent launched successfully.' }] }] } });
  write({ type: 'system', subtype: 'task_progress', task_id: id, tool_use_id, summary });
  await wait(350);
}
const progress = (id, summary) => write({ type: 'system', subtype: 'task_progress', task_id: id, tool_use_id: `toolu_${id}`, summary });

async function turn(prompt) {
  if (/slower/.test(prompt)) {
    await tool('Bash', { command: 'git log --since="2 weeks ago" --oneline src/checkout', description: 'Find recent checkout changes' });
    await tool('Read', { file_path: 'src/checkout/tax.ts' });
    await tool('Bash', { command: 'npm run trace -- checkout', description: 'Trace a checkout' });
    const html = fs.readFileSync(LATENCY_HTML, 'utf8').replace('<svg', '<svg class="draw"').replace(/__(SCHEME|BG|INK|MUTED|ACCENT|RED)__/g, (_, key) => palette[key.toLowerCase()]);
    await aya('aya_present', { kind: 'html', title: 'Checkout time', open: true, html });
    return reply('Checkout slowed down on 17 December, when **#482** stopped caching tax rates. Every line in the cart now makes its own request.\n\n| | Before | After |\n| --- | --- | --- |\n| Checkout time | 410 ms | 1.9 s |\n| Tax requests | 1 | 14 |\n\nThe chart is on the right. I can fetch all the rates in one request.');
  }
  if (/fix it/i.test(prompt)) {
    await tool('Edit', { file_path: 'src/checkout/tax.ts', old_string: 'a', new_string: 'b' }, 'ok', () => put('src/checkout/tax.ts', TAX));
    await tool('Write', { file_path: 'src/checkout/tax.test.ts', content: TAX_TEST }, 'ok', () => put('src/checkout/tax.test.ts', TAX_TEST));
    await tool('Bash', { command: 'npm test -- checkout', description: 'Run the checkout tests' }, '18 passed');
    return reply('Fixed. A cart with 14 lines now makes one tax request, and checkout is back to **420 ms** in my trace. All 18 checkout tests pass.');
  }
  if (/before launch/.test(prompt)) {
    await agent('a1', 'Check accessibility', 'Testing the address form with a keyboard');
    await agent('a2', 'Look for slow queries', 'Reading the plan for the orders query');
    await agent('a3', 'Review error messages', 'Checking what a declined card shows');
    await reply('Three subagents are on it: accessibility, slow queries and error messages. I will put their findings in one list, most serious first.');
    for (const [id, summary] of [['a2', 'Trying an index on customer_id'], ['a3', 'Reading the card error codes'], ['a1', 'Checking contrast on the pay button'], ['a2', 'Orders query: 900 ms down to 12 ms']]) { await wait(1100); progress(id, summary); }
    return;
  }
  if (/migration/.test(prompt)) {
    write({ type: 'control_request', request_id: 'approve', request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 'toolu_m', input: { command: 'npm run migrate', description: 'Add the index to orders' } } });
    return;
  }
  if (/import/.test(prompt)) {
    write({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 5400, overageStatus: 'rejected' } });
    write({ type: 'assistant', error: 'rate_limit', message: { content: [{ type: 'text', text: "You've hit your limit" }] } });
    return write({ type: 'result', subtype: 'success', is_error: true, result: "You've hit your limit" });
  }
  await reply('Done.');
}

require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.type === 'control_response') {
    const id = message.response?.request_id; pending.get(id)?.(); pending.delete(id); return;
  }
  if (message.type === 'user') {
    if (message.steer) return;
    const content = message.message?.content;
    void turn(typeof content === 'string' ? content : (content || []).find(part => part.type === 'text')?.text || '');
    return;
  }
  if (message.type !== 'control_request') return;
  const { subtype, mode } = message.request || {};
  const models = [{ value: 'opus', displayName: 'Opus 5.5' }, { value: 'sonnet', displayName: 'Sonnet 5.5' }];
  const answers = {
    initialize: { session_id: 'site-session', model: 'opus', models, commands: [] },
    get_context_usage: { totalTokens: 46000, maxTokens: 200000, rawMaxTokens: 200000, percentage: 23, model: 'opus', categories: [] },
    set_permission_mode: { mode },
    rewind_files: { canRewind: true, filesChanged: ['src/checkout/tax.ts', 'src/checkout/tax.test.ts'], insertions: 15, deletions: 4 },
  };
  write({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: answers[subtype] || {} } });
});
process.on('SIGTERM', () => process.exit(0));
