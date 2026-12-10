import {randomUUID} from 'node:crypto';
import {closeSync,fsyncSync,openSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {open,rename,rm} from 'node:fs/promises';

export function writeAtomic(file:string,data:string|Buffer){
 const temporary=file+'.'+randomUUID()+'.tmp';
 const descriptor=openSync(temporary,'wx',0o600);
 try{
  try{
   writeFileSync(descriptor,data);
   fsyncSync(descriptor);
  }finally{
   closeSync(descriptor);
  }
  renameSync(temporary,file);
 }finally{
  rmSync(temporary,{force:true});
 }
}

export async function writeAtomicAsync(file:string,data:string|Buffer){
 const temporary=file+'.'+randomUUID()+'.tmp';
 const descriptor=await open(temporary,'wx',0o600);
 try{
  try{
   await descriptor.writeFile(data);
   await descriptor.sync();
  }finally{
   await descriptor.close();
  }
  await rename(temporary,file);
 }finally{
  await rm(temporary,{force:true});
 }
}
