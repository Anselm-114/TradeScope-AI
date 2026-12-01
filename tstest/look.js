const s = require('fs').readFileSync('D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/vendor/workbuddy-cloud-sdk.js', 'utf8');
const needle = 'method:"POST"';
let idx = 0, n = 0;
while ((idx = s.indexOf(needle, idx + 1)) > 0 && n < 2) {
  n++;
  console.log('### 第' + n + '处 @' + idx);
  console.log(s.slice(Math.max(0, idx - 700), idx + 450));
  console.log();
}
var k = s.indexOf('async update(');
console.log('=== update 方法 @' + k + ' ===');
console.log(s.slice(k - 60, k + 220));
