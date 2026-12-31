// Static check: every named import from a local module must exist as an export there.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../src/', import.meta.url));
const files = [];
(function walk(d) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) walk(p);
    else if (p.endsWith('.js')) files.push(p);
  }
})(root);

const exportsOf = (src) => {
  const set = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z0-9_$]+)/g)) set.add(m[1]);
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) m[1].split(',').forEach((s) => set.add(s.trim().split(/\s+as\s+/).pop()));
  return set;
};

let errors = 0;
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/import\s+(?:([A-Za-z0-9_$]+)\s*,?\s*)?(?:\{([^}]*)\}\s*)?from\s+['"]([^'"]+)['"]/g)) {
    const spec = m[3];
    if (!spec.startsWith('.')) continue;
    const target = path.resolve(path.dirname(file), spec);
    if (!fs.existsSync(target)) { console.log(`MISSING FILE ${spec} in ${path.relative(root, file)}`); errors++; continue; }
    if (!m[2]) continue;
    const ex = exportsOf(fs.readFileSync(target, 'utf8'));
    for (const name of m[2].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
      if (!ex.has(name)) { console.log(`MISSING EXPORT ${name} from ${spec} in ${path.relative(root, file)}`); errors++; }
    }
  }
}
console.log(errors ? `${errors} problem(s)` : `imports ok (${files.length} files)`);
process.exit(errors ? 1 : 0);
