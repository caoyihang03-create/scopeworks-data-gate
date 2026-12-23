#!/usr/bin/env node
import {readFile, writeFile} from 'node:fs/promises';
import {gateCsv} from '../src/gate.mjs';
const usage = 'Usage: scopeworks-data-gate --input source.csv --schema mapping.json [--dry-run | --out valid.csv] [--allow-partial] [--raw]';
async function run() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) { console.log(usage); return; }
  const values = {}, flags = new Set();
  for (let i=0;i<args.length;i++) {
    const a=args[i];
    if (['--input','--schema','--out'].includes(a)) {
      if (values[a] || !args[i+1] || args[i+1].startsWith('--')) throw new Error('Missing or repeated option '+a);
      values[a]=args[++i];
    } else if (['--dry-run','--allow-partial','--raw'].includes(a)) flags.add(a);
    else throw new Error('Unknown option '+a);
  }
  const dry=flags.has('--dry-run');
  if (!values['--input'] || !values['--schema'] || (!dry && !values['--out']) || (dry && values['--out'])) throw new Error(usage);
  const result=gateCsv(await readFile(values['--input'],'utf8'),JSON.parse(await readFile(values['--schema'],'utf8')),{spreadsheet:!flags.has('--raw')});
  const allowed=!result.report.rejected || flags.has('--allow-partial');
  if (!dry && allowed) await writeFile(values['--out'],result.csv,{encoding:'utf8',flag:'wx'});
  console.log(JSON.stringify({...result.report,outputWritten:!dry && allowed},null,2));
  if (!allowed) process.exitCode=2;
}
run().catch(err=>{console.error('Gate error: '+err.message);process.exitCode=1;});
