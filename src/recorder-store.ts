import {existsSync,readFileSync,mkdirSync,rmSync} from 'node:fs';
import path from 'node:path';
import {mkdir,rm} from 'node:fs/promises';
import {writeAtomic,writeAtomicAsync} from './local-files.js';
export type RecorderJournal={schemaVersion:1;groupId:string;recordingId:string;queue:any[];events?:any[];captured:number;uploaded:number;elapsedMs:number;stopRequested:boolean;importing?:boolean};
export class RecorderStore {
 private pending:Promise<void>=Promise.resolve();
 constructor(private file:string,private encrypt:(text:string)=>Buffer,private decrypt:(data:Buffer)=>string){}
 save(value:RecorderJournal){mkdirSync(path.dirname(this.file),{recursive:true});writeAtomic(this.file,this.encrypt(JSON.stringify(value)));}
 clear(){rmSync(this.file,{force:true});}
 saveAsync(value:RecorderJournal){
  const contents=JSON.stringify(value);
  return this.run(async()=>{
   await mkdir(path.dirname(this.file),{recursive:true});
   await writeAtomicAsync(this.file,this.encrypt(contents));
  });
 }
 clearAsync(){return this.run(()=>rm(this.file,{force:true}));}
 private run(operation:()=>Promise<void>){
  const result=this.pending.then(operation);
  this.pending=result.catch(()=>{});
  return result;
 }
 load():RecorderJournal|undefined{if(!existsSync(this.file))return;const value=JSON.parse(this.decrypt(readFileSync(this.file)));if(value.schemaVersion!==1||!Array.isArray(value.queue)||typeof value.groupId!=='string'||typeof value.recordingId!=='string'||typeof value.stopRequested!=='boolean'||![value.captured,value.uploaded,value.elapsedMs].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0)||value.uploaded>value.captured||value.queue.some((e:any)=>!e||typeof e.eventId!=='string'||typeof e.enrichment!=='boolean'))throw new Error('Invalid recording journal');return value;}
}
