// 截图清单：把 docs/screenshots/*.jpg 的字节事实（大小、JPEG 头尾标记、像素尺寸、sha256）
// 抽成可离线复算的文本表，写进 docs/checks/screenshots.log（LF、无 BOM）。
// 不读图片内容做任何渲染判断——只回答「文件在不在、是不是完整 JPEG、尺寸是不是 428x927、内容有没有被换过」。
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'docs/screenshots');
const pad = (s: string, w = 34) => (s.length >= w ? s : s + ' '.repeat(w - s.length));

/** 扫 JPEG 段找 SOF0-SOF15（排除 DHT/JPG/DAC 三个非 SOF 标记），拿真实像素尺寸。 */
function jpegSize(buf: Buffer): { width: number; height: number } | null {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

const files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.jpg')).sort();
const out: string[] = [];
const say = (s = '') => out.push(s);
const EXPECT = { width: 428, height: 927 };
let bad = 0;

say('# 截图取证清单（node scripts/screenshots.mts 生成）');
say(`# 目录 docs/screenshots，共 ${files.length} 个 .jpg；尺寸口径 = 模拟器 iPhone 12/13 Pro 逻辑 390x844 的 428x927 实际像素`);
say(pad('file') + pad('bytes') + pad('jpeg 头尾') + pad('尺寸') + 'sha256（前 16 位）');
for (const name of files) {
  const buf = readFileSync(join(dir, name));
  const head = buf[0] === 0xff && buf[1] === 0xd8;
  const tail = buf[buf.length - 2] === 0xff && buf[buf.length - 1] === 0xd9;
  const size = jpegSize(buf);
  const sizeOk = !!size && size.width === EXPECT.width && size.height === EXPECT.height;
  if (!head || !tail || !sizeOk) bad++;
  const sha = createHash('sha256').update(buf).digest('hex').slice(0, 16);
  say(
    pad(name) +
      pad(String(buf.length)) +
      pad(head && tail ? 'FFD8..FFD9' : '异常') +
      pad(size ? `${size.width}x${size.height}` : '(解析失败)') +
      sha,
  );
}
say(`共 ${files.length} 张，头尾标记与尺寸全部合格：${files.length - bad}，异常：${bad}`);

const report = out.join('\n') + '\n';
mkdirSync(join(root, 'docs/checks'), { recursive: true });
writeFileSync(join(root, 'docs/checks/screenshots.log'), report, 'utf8');
process.stdout.write(report);
