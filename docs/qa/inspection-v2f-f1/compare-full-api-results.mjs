import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const [baselinePath, e3Path, outputPath] = process.argv.slice(2).map(value => value && path.resolve(value));
if (!baselinePath || !e3Path) throw new Error('Usage: node compare-full-api-results.mjs BASELINE.xml E3.xml [OUTPUT.json]');
const decode = value => value.replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const attributes = text => Object.fromEntries([...text.matchAll(/([\w:-]+)="([^"]*)"/g)].map(match => [match[1], decode(match[2])]));

async function summarize(file) {
  const xml = await fs.readFile(file, 'utf8');
  const total = key => {
    const match = xml.match(new RegExp(`<!-- ${key} (\\d+) -->`));
    if (!match) throw new Error(`Node test summary '${key}' is missing from ${file}`);
    return Number(match[1]);
  };
  const totals = { tests: total('tests'), passed: total('pass'), failures: total('fail'), cancelled: total('cancelled'), skipped: total('skipped'), todo: total('todo') };
  // INSPECTION-V2F-F1 - attribute values may contain '>' and a self-closing
  // <testcase/> is a passing test: the E2/E3 pattern let it swallow the next
  // test's <failure>, so a failure was attributed to whichever test preceded it.
  const failures = [...new Set([...xml.matchAll(/<testcase\b((?:[^>"]|"[^"]*")*?)(\/>|>([\s\S]*?)<\/testcase>)/g)]
    .map(match => [match[0], match[1], match[3] ?? ''])
    .filter(testcase => /<(failure|error)\b/.test(testcase[2]))
    .map(testcase => {
      const attrs = attributes(testcase[1]);
      const normalized = (attrs.file ?? '').replaceAll('\\', '/');
      const apiIndex = normalized.toLowerCase().lastIndexOf('/apps/api/');
      const source = apiIndex === -1 ? normalized : normalized.slice(apiIndex + 1);
      return `${source} :: ${attrs.name ?? ''}`;
    }))].sort();
  return { totals, failureSetSha256: crypto.createHash('sha256').update(failures.join('\n')).digest('hex'), failures };
}

const baseline = await summarize(baselinePath);
const e3 = await summarize(e3Path);
const baselineSet = new Set(baseline.failures);
const e3Set = new Set(e3.failures);
const result = {
  generatedAt: new Date().toISOString(),
  baseline: { artifact: path.basename(baselinePath), ...baseline },
  e3: { artifact: path.basename(e3Path), ...e3 },
  newFailures: e3.failures.filter(name => !baselineSet.has(name)),
  baselineOnlyFailures: baseline.failures.filter(name => !e3Set.has(name)),
};
const json = `${JSON.stringify(result, null, 2)}\n`;
if (outputPath) await fs.writeFile(outputPath, json);
process.stdout.write(json);
if (result.newFailures.length || result.baselineOnlyFailures.length) process.exitCode = 1;
