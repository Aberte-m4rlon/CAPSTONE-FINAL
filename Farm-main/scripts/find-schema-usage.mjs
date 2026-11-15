import fs from 'fs';
import path from 'path';

function walk(dir) {
  let res = [];
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory() && f.name !== 'node_modules' && f.name !== '.git') {
      res = res.concat(walk(p));
    } else if (/\.(ts|tsx)$/.test(f.name)) {
      res.push(p);
    }
  }
  return res;
}

const tables = new Set();
const rpcs = new Set();

for (const file of walk('src').concat(walk('api'))) {
  const content = fs.readFileSync(file, 'utf8');
  for (const m of content.matchAll(/\.from\(['"]([a-zA-Z0-9_]+)['"]\)/g)) {
    tables.add(m[1]);
  }
  for (const m of content.matchAll(/\.rpc\(['"]([a-zA-Z0-9_]+)['"]/g)) {
    rpcs.add(m[1]);
  }
}

console.log('TABLES:');
console.log(Array.from(tables).sort().join('\n'));
console.log('\nRPCS:');
console.log(Array.from(rpcs).sort().join('\n'));
