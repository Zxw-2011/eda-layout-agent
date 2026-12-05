/**
 * 技术探针：现场探测本机客户端的 doc api 签名。
 * 赛事要求「以本机 --help / doc api 为准，不靠记忆」。
 * 用法：node src/probe.js [--bin lceda-pro]
 */

import { execFileSync } from 'node:child_process';

const bin = process.argv.includes('--bin') ? process.argv[process.argv.indexOf('--bin') + 1] : 'lceda-pro';

const classes = ['PCB_Document', 'PCB_PrimitiveComponent', 'PCB_Drc', 'PCB_ManufactureData', 'PCB_Net', 'DMT_Board'];

function run(args) {
  try {
    return execFileSync(bin, args, { encoding: 'utf8', maxBuffer: 5 * 1024 * 1024 });
  } catch (e) {
    return `ERROR: ${e.message}`;
  }
}

console.log(`=== 探针：${bin} ===`);
console.log('\n[doctor]');
console.log(run(['doctor']).slice(0, 1000));

for (const cls of classes) {
  console.log(`\n[doc api --class-name ${cls}]`);
  const out = run(['doc', 'api', '--class-name', cls]);
  console.log(out.slice(0, 1800));
}

console.log('\n[提示] 若某类返回 "not found" 或无方法，说明该版本客户端尚未提供，写回部分降级为报告输出。');
