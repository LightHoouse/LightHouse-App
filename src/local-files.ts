import {randomUUID} from 'node:crypto';
import {closeSync,fsyncSync,openSync,renameSync,rmSync,writeFileSync} from 'node:fs';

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
