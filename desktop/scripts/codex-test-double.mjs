#!/usr/bin/env node
import fs from 'node:fs';

const args = process.argv.slice(2);

function readAllStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.resume();
  });
}

function captureEvent(payload) {
  const capturePath = process.env.CIEL_TEST_CODEX_CAPTURE_FILE;
  if (!capturePath) return;
  fs.appendFileSync(capturePath, `${JSON.stringify(payload)}\n`, 'utf8');
}

async function main() {
  if (args[0] === '--version') {
    process.stdout.write('codex-cli 0.99.0-test-double\n');
    process.exit(0);
  }

  if (args[0] === 'login' && args[1] === 'status') {
    const mode = process.env.CIEL_TEST_CODEX_AUTH_STATUS ?? 'authenticated';
    captureEvent({ kind: 'login_status', argv: args, codexHome: process.env.CODEX_HOME ?? '' });
    if (mode === 'unauthenticated') {
      process.stdout.write('Not logged in\n');
      process.exit(1);
    }
    process.stdout.write(`Logged in via ChatGPT Plus (test-double)\n`);
    process.exit(0);
  }

  if (args[0] === 'login') {
    captureEvent({ kind: 'login', argv: args, codexHome: process.env.CODEX_HOME ?? '' });
    process.stdout.write('Test double login completed\n');
    process.exit(0);
  }

  if (args[0] === 'exec') {
    const readsStdin = args.includes('-');
    const promptText = readsStdin ? await readAllStdin() : '';
    captureEvent({
      kind: 'exec',
      argv: args,
      codexHome: process.env.CODEX_HOME ?? '',
      readsStdin,
      promptLength: promptText.length,
      promptText,
    });

    const behavior = process.env.CIEL_TEST_CODEX_BEHAVIOR ?? 'success';
    if (behavior === 'exit_error') {
      process.stderr.write('Simulated Codex CLI execution error\n');
      process.exit(2);
    }
    if (behavior === 'rate_limit') {
      process.stdout.write(`${JSON.stringify({ type: 'error', message: 'rate_limit_exceeded' })}\n`);
      process.exit(1);
    }
    if (behavior === 'hang') {
      setInterval(() => {}, 1000);
      return;
    }

    process.stdout.write(
      `${JSON.stringify({ type: 'tool.call', item: { name: 'read_workspace' } })}\n`,
    );

    const isCodeDraft = /CODE DRAFTER|QUICK EDIT/i.test(promptText);
    if (isCodeDraft) {
      const targetRel = process.env.CIEL_TEST_CODEX_TARGET_PATH || 'office-deliverables/codex-double-output.ts';
      const payload = {
        edits: [
          {
            relativePath: targetRel,
            action: 'create',
            rationale: 'Drafted cleanly by controlled Codex CLI test double',
            proposedContent: `// Generated via stdin transport (chars=${promptText.length})\nexport const codexDoubleVerified = true;\n`,
          },
        ],
      };
      process.stdout.write(
        `${JSON.stringify({
          type: 'response.output_text.delta',
          delta: `Drafting ${targetRel}...\n`,
        })}\n`,
      );
      process.stdout.write(
        `${JSON.stringify({
          type: 'item.completed',
          item: { text: `\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\`` },
        })}\n`,
      );
      process.exit(0);
    }

    process.stdout.write(
      `${JSON.stringify({
        type: 'response.output_text.delta',
        delta: 'Controlled Codex response line 1.\n',
      })}\n`,
    );
    process.stdout.write(
      `${JSON.stringify({
        type: 'item.completed',
        item: { text: `Stdin bytes received: ${Buffer.byteLength(promptText, 'utf8')}` },
      })}\n`,
    );
    process.exit(0);
  }

  process.stderr.write(`Unknown test-double args: ${args.join(' ')}\n`);
  process.exit(1);
}

main().catch((err) => {
  process.stderr.write(String(err) + '\n');
  process.exit(1);
});
