import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ARTIFACTS = path.join(ROOT, 'artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });

const sources = {
  'contracts/AutoPilotVault.sol': { content: fs.readFileSync(path.join(ROOT, 'contracts/AutoPilotVault.sol'), 'utf8') },
  'contracts/AutoPilotReactive.sol': { content: fs.readFileSync(path.join(ROOT, 'contracts/AutoPilotReactive.sol'), 'utf8') },
};

function findImports(importPath) {
  const candidates = [
    path.resolve(ROOT, importPath),
    path.resolve(ROOT, 'contracts', importPath),
    path.resolve(ROOT, 'node_modules', importPath),
    path.resolve(ROOT, 'lib/reactive-lib-omni/src', importPath.replace(/^\.\.\//, '')),
    path.resolve(ROOT, '..', importPath),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return { contents: fs.readFileSync(c, 'utf8') };
  }
  return { error: `Not found: ${importPath}` };
}

const input = {
  language: 'Solidity',
  sources,
  settings: {
    viaIR: true,
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
  },
};

const out = JSON.parse(solc.compile(JSON.stringify(input), { import: findImports }));
if (out.errors) {
  let errFlag = false;
  for (const e of out.errors) {
    if (e.severity === 'error') errFlag = true;
    console[e.severity === 'error' ? 'error' : 'warn'](e.formattedMessage);
  }
  if (errFlag) process.exit(1);
}

for (const contracts of Object.values(out.contracts)) {
  for (const [name, data] of Object.entries(contracts)) {
    fs.writeFileSync(
      path.join(ARTIFACTS, `${name}.json`),
      JSON.stringify({ abi: data.abi, bytecode: `0x${data.evm.bytecode.object}` }, null, 2)
    );
    console.log(`Compiled ${name}`);
  }
}
