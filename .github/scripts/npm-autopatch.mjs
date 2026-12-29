#!/usr/bin/env node
// Patch automatica delle dipendenze npm vulnerabili di un progetto yarn 1.
//
//   node npm-autopatch.mjs fix <dir> <report.md>   aggiorna <dir>/yarn.lock se serve
//   node npm-autopatch.mjs verify <yarn.lock>...   controlla la provenienza dei pacchetti
//
// Tocca SOLO yarn.lock: le versioni nuove restano dentro gli intervalli già dichiarati
// nei package.json, quindi niente major. Quello che non si risolve così finisce nel
// report e resta alle PR di Dependabot. Nessuna dipendenza npm: gira prima di `yarn install`.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MIN_AGE_DAYS = 3; // una release appena uscita può essere un pacchetto compromesso
const REGISTRIES = ['https://registry.yarnpkg.com/', 'https://registry.npmjs.org/'];

/** Blocchi del lockfile: [{ specs, name, version, deps, resolved, integrity, text }] */
export function parseLock(text)
{
    return text.split(/\n(?=\S)/).filter(b => !b.startsWith('#') && /^\S.*:$/m.test(b)).map(block =>
    {
        const lines = block.split('\n');
        const specs = lines[0].replace(/:$/, '').split(',').map(s => s.trim().replace(/^"|"$/g, ''));
        const field = k => block.match(new RegExp(`^  ${k} "?([^"\\n]+)"?$`, 'm'))?.[1];
        const deps = [];
        let inDeps = false;
        for(const l of lines.slice(1))
        {
            if(/^  \S/.test(l)) inDeps = /^  (optionalDependencies|dependencies):$/.test(l);
            else if(inDeps) { const m = l.match(/^    "?([^"\s]+)"? /); if(m) deps.push(m[1]); }
        }
        // Un alias ("x@npm:y@^1") installa y: è quello il nome da cercare.
        const alias = specs[0].match(/^@?[^@]+@npm:(@?[^@]+)/);
        return {
            specs, name: alias?.[1] ?? specs[0].match(/^@?[^@]+/)[0],
            version: field('version'), resolved: field('resolved'), integrity: field('integrity'), deps, text: block
        };
    });
}

const key = p => `${p.name}@${p.version}`;

async function getJson(url, init)
{
    for(let attempt = 1; ; attempt++)
    {
        const r = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }).catch(e => ({ ok: false, status: e.message }));
        if(r.ok) return r.json();
        if(attempt === 4) throw new Error(`${url}: ${r.status}`);
        await new Promise(res => setTimeout(res, attempt * 2000));
    }
}

/** Map "nome@versione" -> [id vulnerabilità], da OSV (include le advisory GitHub e i pacchetti malevoli). */
export async function findVulnerable(packages)
{
    const unique = [...new Map(packages.map(p => [key(p), p])).values()];
    const out = new Map();
    for(let i = 0; i < unique.length; i += 500)
    {
        const chunk = unique.slice(i, i + 500);
        const { results } = await getJson('https://api.osv.dev/v1/querybatch', {
            method: 'POST',
            body: JSON.stringify({ queries: chunk.map(p => ({ package: { name: p.name, ecosystem: 'npm' }, version: p.version })) })
        });
        // Una risposta più corta farebbe passare per "pulito" ciò che non è stato controllato.
        if(results?.length !== chunk.length) throw new Error('risposta OSV incompleta');
        results.forEach((r, n) => { if(r.vulns?.length) out.set(key(chunk[n]), r.vulns.map(v => v.id)); });
    }
    return out;
}

/** Toglie i blocchi scelti: al successivo install yarn li risolve di nuovo nell'intervallo dichiarato. */
export function strip(text, drop)
{
    const gone = new Set(parseLock(text).filter(drop).map(p => p.text));
    return text.split(/\n(?=\S)/).filter(b => !gone.has(b)).join('\n');
}

/** Nomi dei pacchetti che dipendono, anche indirettamente, da uno di quelli dati. */
export function ancestors(packages, names)
{
    const found = new Set(names);
    for(let grew = true; grew;)
    {
        grew = false;
        for(const p of packages) if(!found.has(p.name) && p.deps.some(d => found.has(d))) { found.add(p.name); grew = true; }
    }
    return found;
}

export function provenanceErrors(text)
{
    return parseLock(text).flatMap(p => [
        ...(REGISTRIES.some(r => p.resolved?.startsWith(r)) ? [] : [`${key(p)}: origine non ammessa (${p.resolved})`]),
        ...(p.integrity?.startsWith('sha512-') || /#[0-9a-f]{40}$/.test(p.resolved ?? '') ? [] : [`${key(p)}: hash mancante`])
    ]);
}

async function tooRecent(before, after)
{
    const known = new Set(before.map(key));
    const fresh = [...new Map(after.filter(p => !known.has(key(p))).map(p => [key(p), p])).values()];
    const out = [];
    await Promise.all(fresh.map(async p =>
    {
        const published = (await getJson(`https://registry.npmjs.org/${p.name.replace('/', '%2f')}`)).time?.[p.version];
        if(!published || Date.now() - Date.parse(published) < MIN_AGE_DAYS * 86_400_000) out.push(`${key(p)} (${published ?? 'data ignota'})`);
    }));
    return out;
}

async function fix(dir, reportFile)
{
    const lockPath = join(dir, 'yarn.lock');
    const original = readFileSync(lockPath, 'utf8');
    const before = parseLock(original);
    if(before.length < 10) throw new Error(`${lockPath}: letti solo ${before.length} pacchetti, formato inatteso`);
    const vulnerable = await findVulnerable(before);
    const install = () => execFileSync('yarn', ['install', '--ignore-scripts', '--non-interactive'], { cwd: dir, stdio: 'inherit' });

    // Prova a risolvere di nuovo i pacchetti scelti partendo da `from`. Restituisce il nuovo
    // stato solo se le vulnerabilità calano e nessuna versione introdotta è troppo recente.
    const recent = new Set();
    const attempt = async (from, drop) =>
    {
        writeFileSync(lockPath, strip(from.lock, drop));
        install();
        const lock = readFileSync(lockPath, 'utf8');
        const packages = parseLock(lock);
        const left = await findVulnerable(packages);
        if(left.size >= from.vulnerable.size) return null;
        const fresh = await tooRecent(before, packages);
        fresh.forEach(f => recent.add(f));
        return fresh.length ? null : { lock, packages, vulnerable: left };
    };
    const nameOf = k => k.slice(0, k.lastIndexOf('@'));
    const isVulnerable = state => p => state.vulnerable.has(key(p));

    let best = { lock: original, packages: before, vulnerable };
    if(vulnerable.size) best = await attempt(best, isVulnerable(best)) ?? best;
    // Quello che resta si prova un pacchetto alla volta, così uno rinviato non blocca gli
    // altri; se non basta, insieme ai genitori che lo tengono fermo alla versione vecchia.
    for(const name of new Set([...best.vulnerable.keys()].map(nameOf)))
    {
        const vulnerableHere = isVulnerable(best);
        const single = await attempt(best, p => p.name === name && vulnerableHere(p));
        if(single) best = single;
        if(![...best.vulnerable.keys()].some(k => nameOf(k) === name)) continue;
        const chain = ancestors(best.packages, [name]);
        best = await attempt(best, p => chain.has(p.name)) ?? best;
    }
    const provenance = provenanceErrors(best.lock);
    if(provenance.length) throw new Error(provenance.join('\n'));
    writeFileSync(lockPath, best.lock);

    const fixed = [...vulnerable].filter(([k]) => !best.vulnerable.has(k));
    const row = ([k, ids]) => `- \`${k}\`: ${ids.join(', ')}`;
    const report = [
        `### ${dir}`,
        fixed.length ? `Corretti:\n${fixed.map(row).join('\n')}` : '',
        best.vulnerable.size ? `Ancora aperte (nessuna correzione adottabile negli intervalli dichiarati):\n${[...best.vulnerable].map(row).join('\n')}` : '',
        best.vulnerable.size && recent.size ? `Scartate per ora perché pubblicate da meno di ${MIN_AGE_DAYS} giorni: ${[...recent].join(', ')}` : '',
        vulnerable.size ? '' : 'Nessuna vulnerabilità nota.'
    ].filter(Boolean).join('\n\n') + '\n';
    writeFileSync(reportFile, report);
    console.log(report);
    if(best.vulnerable.size) console.log(`::warning title=${dir}::${best.vulnerable.size} vulnerabilità ancora aperte`);
    if(process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
    if(process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${best.lock !== original}\n`);
}

const [mode, ...args] = process.argv.slice(2);
if(mode === 'fix') await fix(...args);
else if(mode === 'verify')
{
    const errors = args.flatMap(f => provenanceErrors(readFileSync(f, 'utf8')).map(e => `${f}: ${e}`));
    if(errors.length) { console.error(errors.join('\n')); process.exit(1); }
    console.log(`Provenienza verificata: ${args.join(', ')}`);
}
