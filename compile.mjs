import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('file:///e:/try/reactive-omni/package.json');
const solc = require('solc');

const ROOT = path.resolve('e:/try/autopilot-omni');
const ARTIFACTS = path.join(ROOT, 'artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });

const sources = {
  'contracts/AutoPilotVault.sol': { content: fs.readFileSync(path.join(ROOT, 'contracts/AutoPilotVault.sol'), 'utf8') },
  'contracts/AutoPilotReactive.sol': { content: fs.readFileSync(path.join(ROOT, 'contracts/AutoPilotReactive.sol'), 'utf8') },
};

function findImports(importPath) {
  const candidates = [
    path.resolve('e:/try', importPath),
    path.resolve(ROOT, importPath),
    path.resolve(ROOT, 'contracts', importPath),
    path.resolve('e:/try/reactive-omni/lib/reactive-lib-omni/src', importPath.replace(/^\.\.\//, '')),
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
