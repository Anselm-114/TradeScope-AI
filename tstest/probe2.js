const fs = require('fs');
const src = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/js/data.js', 'utf8');
const s = src.slice(src.indexOf('var RULES = ['), src.indexOf('var REFS'));
const blocks = s.split(/\n    \{\n/).slice(1);
blocks.forEach((b) => {
  const t = (b.match(/title:/s*'([^']+)'/) || [])[1];
  const c = (b.match(/cite:/s*'([^']*)'/) || [])[1];
  const m = (b.match(/market:/s*'([A-Z]{2})'/) || [])[1];
  if (t && !c) console.log('无 cite:', m, t);
});
