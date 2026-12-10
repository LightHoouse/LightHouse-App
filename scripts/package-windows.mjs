import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';

const include=new URL('../node_modules/app-builder-lib/templates/nsis/multiUser.nsh',import.meta.url);
const original=readFileSync(include,'utf8');
// The NSIS system plug-in can overread the Shell allocator's string on a fresh per-user install.
// Keep existing registered installations and the directory picker. Use LocalAppData for the default.
const shellLookup=/^(\s*StrCpy \$0 "\$LocalAppData\\Programs")\r?\n\s*System::Store S\r?\n[\s\S]*?^\s*System::Store L\r?\n/m;
if(!shellLookup.test(original))throw new Error('Review the per-user NSIS installation path for this electron-builder version.');
const patched=original.replace(shellLookup,'$1\n');
try{
 writeFileSync(include,patched,'utf8');
 execFileSync(process.execPath,['node_modules/electron-builder/cli.js','--win','nsis','--publish','never',...process.argv.slice(2)],{stdio:'inherit'});
}finally{
 writeFileSync(include,original,'utf8');
}
