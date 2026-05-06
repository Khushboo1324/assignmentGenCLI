import 'dotenv/config';
import readlineSync from 'readline-sync';
import Groq from 'groq-sdk';

import { createFile, makeDir, readFile, writeManyFiles } from './tools/fileTool.js';
import { executeCommand } from './tools/commandTool.js';

const apiKey = process.env.GROQ_API_KEY;
if (!apiKey) {
  console.error('Missing GROQ_API_KEY. Add it to .env (e.g. GROQ_API_KEY=...).');
  process.exit(1);
}

const groq = new Groq({ apiKey });

const toolMap = {
  createFile: async ({ path, content }) => {
    if (typeof path !== 'string') throw new Error('createFile: "path" must be a string');
    await createFile(path, content ?? '');
    return { ok: true, path };
  },
  readFile: async ({ path }) => {
    if (typeof path !== 'string') throw new Error('readFile: "path" must be a string');
    const content = await readFile(path);
    return { ok: true, path, content };
  },
  makeDir: async ({ path }) => {
    if (typeof path !== 'string') throw new Error('makeDir: "path" must be a string');
    await makeDir(path);
    return { ok: true, path };
  },
  executeCommand: async ({ cmd }) => {
    if (typeof cmd !== 'string') throw new Error('executeCommand: "cmd" must be a string');
    const { stdout, stderr } = await executeCommand(cmd);
    return { ok: true, cmd, stdout, stderr };
  },
  writeManyFiles: async ({ files }) => {
    return writeManyFiles(files);
  }
};

const systemPrompt = `You are an AI Agent.

Respond with EXACTLY ONE valid JSON object.
No markdown.
No explanation.
No extra text.

Format:
{
  "step": "START | THINK | TOOL | OUTPUT",
  "content": "string",
  "tool_name": "string",
  "tool_args": "valid JSON string"
}

You ONLY have these tools:

1) makeDir
tool_args:
{"path":"folder_name"}

2) createFile
tool_args:
{"path":"file_path","content":"file content"}

3) readFile
tool_args:
{"path":"file_path"}

4) executeCommand
tool_args:
{"cmd":"command"}

5) writeManyFiles
tool_args:
{
  "files":[
    {"path":"output/index.html","content":"..."},
    {"path":"output/style.css","content":"..."},
    {"path":"output/script.js","content":"..."}
  ]
}

NEVER invent tool names like:
mkdir
shell
os
fs

Only use:
makeDir
createFile
readFile
executeCommand
writeManyFiles

Think step by step.
After TOOL wait for OBSERVE.
Finish with OUTPUT.
`;

function formatStepLabel(step) {
  const s = String(step || '').toUpperCase();
  if (['START', 'THINK', 'TOOL', 'OBSERVE', 'OUTPUT'].includes(s)) return s;
  return 'OUTPUT';
}

function printStep(step, obj) {
  const label = formatStepLabel(step);
  console.log(`\n${label}:`);
  console.log(JSON.stringify(obj, null, 2));
}

function safeJsonParse(str) {
  try {
    return { ok: true, value: JSON.parse(str) };
  } catch {
    try {
      // trim extra closing braces
      let fixed = str.trim();

      while (fixed.endsWith("}}")) {
        fixed = fixed.slice(0, -1);
      }

      return { ok: true, value: JSON.parse(fixed) };
    } catch (e2) {
      return { ok: false, error: String(e2), raw: str };
    }
  }
}

async function agentStep(messages) {
  const completion = await groq.chat.completions.create({
    model: 'llama-3.3-70b-versatile',
    messages,
    temperature: 0.2
  });

  const text = completion?.choices?.[0]?.message?.content ?? '';
  const cleaned = text
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const parsed = safeJsonParse(cleaned);

  if (!parsed.ok || typeof parsed.value !== 'object' || parsed.value === null) {
    return {
      step: 'OUTPUT',
      content: `JSON parse failed. Raw response: ${text}`,
      tool_name: 'none',
      tool_args: ''
    };
  }

  // Normalize fields
  const obj = parsed.value;
  obj.step = formatStepLabel(obj.step);
  obj.content = typeof obj.content === 'string' ? obj.content : String(obj.content ?? '');
  obj.tool_name = typeof obj.tool_name === 'string' ? obj.tool_name : String(obj.tool_name ?? '');

  if (typeof obj.tool_args === 'object' && obj.tool_args !== null) {
    obj.tool_args = JSON.stringify(obj.tool_args);
  } else if (typeof obj.tool_args !== 'string') {
    obj.tool_args = String(obj.tool_args ?? '');
  }

  return obj;
}

async function runToolFromStep(stepObj) {
  const toolName = stepObj.tool_name?.trim();
  const toolFn = toolMap[toolName];

  if (!toolFn) {
    return { ok: false, error: `Unknown tool_name: ${toolName}` };
  }

  const argsParsed = safeJsonParse(stepObj.tool_args || '{}');
  if (!argsParsed.ok || typeof argsParsed.value !== 'object' || argsParsed.value === null) {
    return { ok: false, error: `tool_args must be a JSON string. Parse error: ${argsParsed.error}` };
  }

  try {
    return await toolFn(argsParsed.value);
  } catch (err) {
    return { ok: false, error: err?.message ?? String(err) };
  }
}

async function runAgentLoopForUser(userText) {
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userText },
    { role: 'user', content: 'Begin with step START. STRICT JSON only.' }
  ];

  // eslint-disable-next-line no-constant-condition
  while (true) {
    let stepObj;

    try {
      stepObj = await agentStep(messages);
    } catch (err) {
      const out = {
        step: 'OUTPUT',
        content: `Groq API error: ${err?.message ?? String(err)}`,
        tool_name: 'none',
        tool_args: ''
      };
      printStep('OUTPUT', out);
      messages.push({ role: 'assistant', content: JSON.stringify(out) });
      return;
    }

    printStep(stepObj.step, stepObj);
    messages.push({ role: 'assistant', content: JSON.stringify(stepObj) });
    messages.push({ role: 'user', content: 'Continue with the next step in STRICT JSON.' });

    if (stepObj.step === 'TOOL') {
      const observe = await runToolFromStep(stepObj);

      printStep('OBSERVE', {
        step: 'OBSERVE',
        content: 'Tool executed. See result.',
        tool_name: stepObj.tool_name,
        tool_args: stepObj.tool_args,
        result: observe
      });

      messages.push({ role: 'user', content: `OBSERVE RESULT (JSON): ${JSON.stringify(observe)}` });
      continue;
    }

    if (stepObj.step === 'OUTPUT') return;
  }
}

async function main() {
  console.log('Groq Agent CLI started. Type "exit" to quit.');

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const userText = readlineSync.question('\nYou: ');
    if (!userText) continue;
    if (userText.trim().toLowerCase() === 'exit') break;

    await runAgentLoopForUser(userText);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
