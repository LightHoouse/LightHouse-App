import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {existsSync,readFileSync,mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {writeAtomic} from './local-files.js';
const currentHeader=Buffer.from('LH2');
export function isProfileEncrypted(data:Buffer){
 const header=data.subarray(0,3).toString();
 return header==='LH1'||header==='LH2';
}
// DPAPI protects a durable profile key; Chromium's asynchronously saved key can be lost on first-run crashes.
export function localCrypto(directory:string,helper:string){
 const file=path.join(directory,'storage-key.dpapi');mkdirSync(directory,{recursive:true});
 const transform=(mode:string,value:Buffer)=>Buffer.from(execFileSync(helper,[mode],{input:value.toString('base64'),encoding:'utf8',windowsHide:true,timeout:10000}).trim(),'base64');
 let key:Buffer;
 if(existsSync(file))key=transform('unprotect',readFileSync(file));
 else{key=randomBytes(32);writeAtomic(file,transform('protect',key));}
 if(key.length!==32)throw new Error('Invalid protected profile key');
 return {
 encrypt(text:string){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(currentHeader);
  const data=Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
  return Buffer.concat([currentHeader,iv,cipher.getAuthTag(),data]);
 },
 decrypt(data:Buffer){
  if(data.length<31||!isProfileEncrypted(data))throw new Error('Invalid encrypted data');
  const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(3,15));
  if(data.subarray(0,3).equals(currentHeader))decipher.setAAD(currentHeader);
  decipher.setAuthTag(data.subarray(15,31));
  return Buffer.concat([decipher.update(data.subarray(31)),decipher.final()]).toString('utf8');
 }
 };
}
