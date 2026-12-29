#!/usr/bin/env node
// Patch automatica delle librerie Maven vulnerabili dell'EMU, comprese quelle indirette
// (Dependabot vede solo quelle scritte nel pom).
//
//   node maven-autopatch.mjs fix <dir> <report.md> <changes.json>   cerca e prova gli aggiornamenti
//   node maven-autopatch.mjs apply <pom.xml> <changes.json>         li riapplica dopo averli convalidati
//
// `fix` prova ogni aggiornamento da solo con `mvn package` e tiene solo quelli che passano.
// `apply` gira nel job con il token: non si fida del pom prodotto dall'altro job, riceve solo
// l'elenco "libreria -> versione" e accetta esclusivamente versioni pubblicate su Maven Central
// da più di 3 giorni, più nuove, della stessa major e senza vulnerabilità note.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MIN_AGE_DAYS = 3;
const CENTRAL = 'https://repo1.maven.org/maven2';
const NAME = /^[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+$/;
// Solo versioni stabili: numeri, più eventualmente un suffisso di rilascio noto.
const VERSION = /^(\d+(?:\.\d+)*)(\.Final|\.RELEASE|-jre)?$/;

async function get(url, init, as = 'json')
{
    for(let attempt = 1; ; attempt++)
    {
        const r = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }).catch(e => ({ ok: false, status: e.message }));
        if(r.ok) return as === 'headers' ? r.headers : r[as]();
        if(r.status === 404) return null;
        if(attempt === 4) throw new Error(`${url}: ${r.status}`);
        await new Promise(res => setTimeout(res, attempt * 2000));
    }
}

/** [[id], ...] nello stesso ordine di `packages` ({ name, version }). */
async function vulnerabilities(packages)
{
    if(!packages.length) return [];
    const { results } = await get('https://api.osv.dev/v1/querybatch', {
        method: 'POST',
        body: JSON.stringify({ queries: packages.map(p => ({ package: { name: p.name, ecosystem: 'Maven' }, version: p.version })) })
    });
    // Una risposta più corta farebbe passare per "pulito" ciò che non è stato controllato.
    if(results?.length !== packages.length) throw new Error('risposta OSV incompleta');
    return results.map(r => (r.vulns ?? []).map(v => v.id));
}

export function isUpgrade(from, to)
{
    const [a, b] = [from.match(VERSION), to.match(VERSION)];
    if(!a || !b || a[2] !== b[2]) return false;
    const [x, y] = [a[1].split('.').map(Number), b[1].split('.').map(Number)];
    // Le versioni-data (20251224) non hanno una major da rispettare.
    if(x[0] !== y[0] && !(x[0] > 19_000_000 && y[0] > 19_000_000)) return false;
    for(let i = 0; i < Math.max(x.length, y.length); i++) if((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) > (x[i] ?? 0);
    return false;
}

const path = name => { const [group, artifact] = name.split(':'); return `${group.replaceAll('.', '/')}/${artifact}`; };

async function published(name, version)
{
    const h = await get(`${CENTRAL}/${path(name)}/${version}/${name.split(':')[1]}-${version}.pom`, { method: 'HEAD' }, 'headers');
    const at = Date.parse(h?.get('last-modified') ?? '');
    return Number.isNaN(at) ? null : at;
}
const oldEnough = at => at !== null && Date.now() - at >= MIN_AGE_DAYS * 86_400_000;

/** La versione più vicina a quella attuale che sia adottabile e senza vulnerabilità note. */
async function target(name, from)
{
    const xml = await get(`${CENTRAL}/${path(name)}/maven-metadata.xml`, {}, 'text') ?? '';
    const newer = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map(m => m[1]).filter(v => isUpgrade(from, v))
        .sort((a, b) => isUpgrade(a, b) ? -1 : 1);
    const found = await vulnerabilities(newer.map(version => ({ name, version })));
    for(const [i, version] of newer.entries()) if(!found[i].length && oldEnough(await published(name, version))) return version;
    return null;
}

const field = (block, k) => block.match(new RegExp(`<${k}>([^<]+)</${k}>`))?.[1].trim();

/** Scrive la versione nel pom: su chi la dichiara (e sulla sua famiglia), altrimenti in dependencyManagement. */
export function setVersion(pom, name, from, to)
{
    const [group, artifact] = name.split(':');
    const managed = pom.match(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/)?.[0] ?? '';
    const bump = (text, pick) =>
    {
        let hits = 0;
        const out = text.replace(/<dependency>[\s\S]*?<\/dependency>/g, b =>
            field(b, 'groupId') === group && field(b, 'version') === from && pick(b) ? (hits++, b.replace(`<version>${from}<`, `<version>${to}<`)) : b);
        return hits ? out : null;
    };
    const isIt = b => field(b, 'artifactId') === artifact;
    if(managed)
    {
        const out = bump(managed, isIt);
        if(out) return pom.replace(managed, () => out);
    }
    // Librerie dello stesso gruppo e versione (netty-all e netty-handler) vanno aggiornate insieme.
    const rest = managed ? pom.replace(managed, '@@managed@@') : pom;
    const family = bump(rest, () => true);
    if(family) return family.replace('@@managed@@', () => managed);

    const entry = `            <dependency>\n                <groupId>${group}</groupId>\n                <artifactId>${artifact}</artifactId>\n                <version>${to}</version>\n            </dependency>\n`;
    const end = '        </dependencies>\n    </dependencyManagement>';
    if(managed)
    {
        if(!pom.includes(end)) throw new Error('dependencyManagement in un formato inatteso');
        return pom.replace(end, () => entry + end);
    }
    if(!pom.includes('\n    <dependencies>')) throw new Error('sezione dependencies non trovata');
    return pom.replace('\n    <dependencies>', () => `\n    <dependencyManagement>\n        <dependencies>\n${entry}${end}\n\n    <dependencies>`);
}

/** Librerie che finiscono nel jar, dirette e indirette. */
function resolved(dir)
{
    const file = join(mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), 'mvn-')), 'deps.txt');
    execFileSync('mvn', ['-B', '-ntp', '-q', 'dependency:list', '-DincludeScope=runtime', '-Dstyle.color=never', `-DoutputFile=${file}`], { cwd: dir, stdio: 'inherit' });
    const text = readFileSync(file, 'utf8').replace(/\x1b\[[0-9;]*m/g, '');
    const list = [...text.matchAll(/^\s+([\w.-]+):([\w.-]+):[\w-]+:(?:[\w.-]+:)?([\w.-]+):(?:compile|runtime)\b/gm)].map(m => ({ name: `${m[1]}:${m[2]}`, version: m[3] }));
    const unique = [...new Map(list.map(p => [`${p.name}@${p.version}`, p])).values()];
    if(unique.length < 10) throw new Error(`lette solo ${unique.length} librerie, formato inatteso`);
    return unique;
}

async function scan(dir)
{
    const packages = resolved(dir);
    const ids = await vulnerabilities(packages);
    return packages.map((p, i) => ({ ...p, ids: ids[i] })).filter(p => p.ids.length);
}
const count = list => list.reduce((n, p) => n + p.ids.length, 0);

async function fix(dir, reportFile, changesFile)
{
    const pomPath = join(dir, 'pom.xml');
    const before = await scan(dir);
    let pom = readFileSync(pomPath, 'utf8');
    let open = before;
    const changes = [];
    const notes = new Map();
    for(const { name, version: from } of before)
    {
        if(!open.some(p => p.name === name && p.version === from)) continue; // già risolta con la sua famiglia
        const to = await target(name, from);
        if(!to) { notes.set(name, 'nessuna versione adottabile nella stessa major'); continue; }
        const next = setVersion(pom, name, from, to);
        writeFileSync(pomPath, next);
        try
        {
            const left = await scan(dir);
            if(count(left) >= count(open)) { notes.set(name, `${to} non riduce le vulnerabilità`); continue; }
            execFileSync('mvn', ['-B', '-ntp', '-q', 'package'], { cwd: dir, stdio: 'inherit' });
            pom = next; open = left; changes.push({ name, from, to });
        }
        catch(e) { console.error(e.message); notes.set(name, `con ${to} la compilazione o i test falliscono`); }
        finally { writeFileSync(pomPath, pom); }
    }

    const row = p => `- \`${p.name}@${p.version}\`: ${p.ids.join(', ')}`;
    const fixed = before.filter(p => !open.some(o => o.name === p.name && o.version === p.version));
    const report = [
        `### ${dir}`,
        fixed.length ? `Corretti:\n${fixed.map(row).join('\n')}\n\nAggiornamenti:\n${changes.map(c => `- \`${c.name}\` ${c.from} → ${c.to}`).join('\n')}` : '',
        open.length ? `Ancora aperte:\n${open.map(p => row(p) + (notes.has(p.name) ? ` (${notes.get(p.name)})` : '')).join('\n')}` : '',
        before.length ? '' : 'Nessuna vulnerabilità nota.'
    ].filter(Boolean).join('\n\n') + '\n';
    writeFileSync(reportFile, report);
    writeFileSync(changesFile, JSON.stringify(changes, null, 1));
    console.log(report);
    if(open.length) console.log(`::warning title=${dir}::${open.length} librerie ancora vulnerabili`);
    if(process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
    if(process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changes.length > 0}\n`);
}

async function apply(pomPath, changesFile)
{
    const changes = JSON.parse(readFileSync(changesFile, 'utf8'));
    if(!Array.isArray(changes) || changes.length > 50) throw new Error('elenco modifiche non valido');
    let pom = readFileSync(pomPath, 'utf8');
    for(const { name, from, to } of changes)
    {
        const label = JSON.stringify({ name, from, to });
        if(![name, from, to].every(v => typeof v === 'string') || !NAME.test(name) || !isUpgrade(from, to)) throw new Error(`modifica rifiutata: ${label}`);
        if(!oldEnough(await published(name, to))) throw new Error(`versione assente da Maven Central o troppo recente: ${label}`);
        if((await vulnerabilities([{ name, version: to }]))[0].length) throw new Error(`versione vulnerabile: ${label}`);
        pom = setVersion(pom, name, from, to);
    }
    writeFileSync(pomPath, pom);
    console.log(`Convalidate e applicate ${changes.length} modifiche a ${pomPath}`);
}

const [mode, ...args] = process.argv.slice(2);
if(mode === 'fix') await fix(...args);
else if(mode === 'apply') await apply(...args);
