import { Writable } from 'node:stream';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { stagePasswordReset } from './accounts.js';

async function readPassword() {
  if (!process.stdin.isTTY) {
    const chunks = [];
    let length = 0;
    for await (const chunk of process.stdin) {
      length += chunk.length;
      if (length > 2048) throw Error('输入过长');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks)
      .toString('utf8')
      .replace(/\r?\n$/, '');
  }
  const muted = new Writable({
    write(chunk, encoding, done) {
      done();
    },
  });
  const terminal = createInterface({
    input: process.stdin,
    output: muted,
    terminal: true,
  });
  try {
    process.stderr.write('输入新密码（隐藏输入）：');
    const first = await terminal.question('');
    process.stderr.write('\n再次输入新密码：');
    const second = await terminal.question('');
    if (first !== second) throw Error('两次密码不一致');
    return first;
  } finally {
    terminal.close();
    process.stderr.write('\n');
  }
}
try {
  if (process.argv.length !== 3)
    throw Error('用法：node reset-password.js 用户名');
  const dir =
    process.env.DATA_DIR || fileURLToPath(new URL('./data/', import.meta.url));
  await stagePasswordReset(dir, process.argv[2], await readPassword());
  console.log('密码重置已提交。该账号下次认证时会撤销全部旧登录。');
} catch (error) {
  console.error(
    error.code === 'ENOENT'
      ? '找不到账号数据库，请检查 DATA_DIR'
      : error.message
  );
  process.exitCode = 1;
}
