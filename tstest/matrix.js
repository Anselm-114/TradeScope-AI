const fs = require('fs');
const cap = JSON.parse(fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/headers.json', 'utf8'));
const base = cap.url.replace('/object/sign/', '/object/').replace(/\/x\.jpg$/, '');
const H = { ...cap.headers };

function bytes(n) {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = (i * 37 + 11) & 0xff;
  return b;
}
function mp(boundary, n) {
  return Buffer.concat([
    Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name=""\r\n\r\n'),
    bytes(n),
    Buffer.from('\r\n--' + boundary + '--\r\n')
  ]);
}

const cases = [
  { t: 'POST jpeg 12B', m: 'POST', ct: 'image/jpeg', body: bytes(12) },
  { t: 'POST jpeg 12KB', m: 'POST', ct: 'image/jpeg', body: bytes(12000) },
  { t: 'POST octet 12KB', m: 'POST', ct: 'application/octet-stream', body: bytes(12000) },
  { t: 'PUT octet 12KB', m: 'PUT', ct: 'application/octet-stream', body: bytes(12000) },
  { t: 'PUT jpeg 12KB', m: 'PUT', ct: 'image/jpeg', body: bytes(12000) },
  { t: 'POST multipart 12KB', m: 'POST', ct: 'multipart/form-data; boundary=----X9', body: mp('----X9', 12000) },
  { t: 'POST json 12KB', m: 'POST', ct: 'application/json', body: Buffer.from(JSON.stringify({ pad: 'a'.repeat(12000) })) }
];

(async () => {
  for (const c of cases) {
    const url = base + '/m_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7) + '.bin';
    try {
      const r = await fetch(url, { method: c.m, headers: { ...H, 'content-type': c.ct }, body: c.body });
      const txt = (await r.text()).slice(0, 160);
      console.log(`[${c.t}] ${r.status} :: ${txt}`);
    } catch (e) {
      console.log(`[${c.t}] 抛错 ${e.message} | cause=${(e.cause && (e.cause.code || e.cause.message)) || '无'}`);
    }
  }
})();
