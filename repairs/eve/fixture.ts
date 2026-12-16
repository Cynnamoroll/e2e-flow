import { appendFileSync } from 'node:fs';
import { defineAgent } from 'eve';
import { mockModel } from 'eve/evals';

export default defineAgent({
  defaultTools: false, tool: false,
  limits: { sessionUsage: () => true, sessionTimeoutMs: 600_000 },
  model: mockModel(({ tools, lastUserMessage, userMessageCount }) => {
    const names = tools.map(tool => tool.name);
    appendFileSync('fixture-calls.jsonl', JSON.stringify(names) + '\n');
    if (names.length !== 1 || names[0] !== 'eve__reply' || userMessageCount !== 1) throw new Error('Unexpected turn');
    const { files } = JSON.parse(lastUserMessage!);
    const before = '{"total":"$42.00","accent":"#2563eb"}';
    if (files.length !== 1 || files[0].path !== 'src/receipt.json' || files[0].text !== before + '\n') {
      throw new Error('Expected synthetic receipt');
    }
    const edit = process.env.FLOW_EVE_FIXTURE === 'drift'
      ? { before, after: '{"total":"$24.00","accent":"#dc2626"}' }
      : { before: '$42.00', after: '$24.00' };
    return {
      toolCalls: [{ name: 'eve__reply', input: { edits: [{ path: files[0].path, ...edit }] } }],
      usage: { inputTokens: 384, outputTokens: 64 },
    };
  }),
});
