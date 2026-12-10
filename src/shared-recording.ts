import {createCipheriv,createDecipheriv,randomBytes,scrypt} from 'node:crypto';
import {promisify} from 'node:util';

const deriveKey=promisify(scrypt);
const header=Buffer.from('LHS1');
const saltSize=16;
const nonceSize=12;
const tagSize=16;
const nonceOffset=header.length+saltSize;
const tagOffset=nonceOffset+nonceSize;
const dataOffset=tagOffset+tagSize;

export function isSharedRecording(data:Buffer){
 return data.subarray(0,header.length).equals(header);
}

function validatePassphrase(passphrase:unknown):asserts passphrase is string{
 if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>256){
  throw new Error('Enter a passphrase between 12 and 256 characters.');
 }
}

export async function encryptSharedRecording(text:string,passphrase:unknown){
 validatePassphrase(passphrase);
 const salt=randomBytes(saltSize);
 const nonce=randomBytes(nonceSize);
 const key=await deriveKey(passphrase,salt,32) as Buffer;
 try{
  const cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(header);
  const data=Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
  return Buffer.concat([header,salt,nonce,cipher.getAuthTag(),data]);
 }finally{key.fill(0);}
}

export async function decryptSharedRecording(data:Buffer,passphrase:unknown){
 validatePassphrase(passphrase);
 if(data.length<=dataOffset||!isSharedRecording(data))throw new Error('Invalid encrypted recording.');
 const key=await deriveKey(passphrase,data.subarray(header.length,nonceOffset),32) as Buffer;
 try{
  const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(nonceOffset,tagOffset));
  decipher.setAAD(header);
  decipher.setAuthTag(data.subarray(tagOffset,dataOffset));
  return Buffer.concat([decipher.update(data.subarray(dataOffset)),decipher.final()]).toString('utf8');
 }catch{throw new Error('Incorrect passphrase or damaged recording.');}
 finally{key.fill(0);}
}
