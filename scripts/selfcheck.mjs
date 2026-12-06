#!/usr/bin/env node
// 一条命令跑完全部可离线复算的检查：单元测试 + 场景表 + 题型分发表 + 截图清单 + WXML 自检。任一步失败即 exit 1。
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bin = (p) => join(root, 'node_modules', p);
const steps = [
  { name: '单元测试 (vitest run)', cmd: [bin('vitest/vitest.mjs'), 'run', '--reporter=basic'] },
  { name: '场景表 (scripts/ac-states.mts)', cmd: [bin('vite-node/vite-node.mjs'), 'scripts/ac-states.mts'] },
  { name: '题型分发表 (scripts/render-cases.mts)', cmd: [bin('vite-node/vite-node.mjs'), 'scripts/render-cases.mts'] },
  { name: '截图清单 (scripts/screenshots.mts)', cmd: [bin('vite-node/vite-node.mjs'), 'scripts/screenshots.mts'] },
  { name: 'WXML 结构与绑定 (scripts/wxml-check.mts)', cmd: [bin('vite-node/vite-node.mjs'), 'scripts/wxml-check.mts'] },
];

const chunks = [];
let failed = 0;
for (const step of steps) {
  const res = spawnSync(process.execPath, step.cmd, { cwd: root, encoding: 'utf8' });
  // 去掉 ANSI 颜色码、vitest 的 RUN 头（含本机绝对路径）与 Vite CJS 弃用告警，日志可直接入库
  const body = ((res.stdout || '') + (res.stderr || ''))
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split('\n')
    .filter((line) => !/^\s*RUN\s+v/.test(line) && !line.includes('CJS build of Vite'))
    .join('\n')
    .trimEnd();
  const ok = res.status === 0;
  if (!ok) failed += 1;
  chunks.push(`[${ok ? 'ok' : 'FAIL'}] ${step.name} (exit ${res.status})`, body, '');
  console.log(`[${ok ? 'ok' : 'FAIL'}] ${step.name} (exit ${res.status})`);
}

const log = join(root, 'docs/checks/selfcheck.log');
mkdirSync(dirname(log), { recursive: true });
writeFileSync(log, `# selfcheck 输出（node scripts/selfcheck.mjs）\n\n${chunks.join('\n')}`, 'utf8');
console.log(`\n日志：docs/checks/selfcheck.log`);
process.exit(failed === 0 ? 0 : 1);
