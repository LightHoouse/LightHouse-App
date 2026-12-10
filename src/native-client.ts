import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {createInterface} from 'node:readline';

type PendingRequest={
 resolve:(result:any)=>void;
 reject:(error:Error)=>void;
 timeout:ReturnType<typeof setTimeout>;
};

export class NativeClient {
 private child?:ChildProcessWithoutNullStreams;
 private pending?:PendingRequest;
 private queue:Promise<unknown>=Promise.resolve();
 private closed=false;

 constructor(private executable:()=>string){}

 request(args:string[]){
  const reply=this.queue.then(()=>this.send(args));
  this.queue=reply.catch(()=>{});
  return reply;
 }

 close(){
  this.closed=true;
  if(this.child)this.disconnect(this.child,new Error('Windows accessibility helper closed.'));
 }

 private start(){
  const child=spawn(this.executable(),['serve'],{windowsHide:true});
  this.child=child;
  child.stderr.resume();
  createInterface({input:child.stdout}).on('line',line=>{
   if(this.child!==child||!this.pending)return;
   try{
    const data=JSON.parse(line.replace(/^\uFEFF/,''));
    const request=this.pending;
    this.pending=undefined;
    clearTimeout(request.timeout);
    if(data?.kind==='error')request.reject(new Error(data.error));
    else request.resolve(data);
   }catch{this.disconnect(child,new Error('Windows accessibility helper returned an invalid reply.'));}
  });
  child.on('error',()=>this.disconnect(child,new Error('Windows accessibility helper is unavailable.')));
  child.on('exit',()=>this.disconnect(child,new Error('Windows accessibility helper stopped.')));
  child.stdin.on('error',()=>this.disconnect(child,new Error('Windows accessibility helper connection failed.')));
  return child;
 }

 private send(args:string[]){
  if(this.closed)throw new Error('Windows accessibility helper closed.');
  const child=this.child??this.start();
  return new Promise<any>((resolve,reject)=>{
   const timeout=setTimeout(()=>this.disconnect(child,new Error('Windows accessibility helper did not respond.')),15000);
   this.pending={resolve,reject,timeout};
   child.stdin.write(JSON.stringify(args)+'\n');
  });
 }

 private disconnect(child:ChildProcessWithoutNullStreams,error:Error){
  if(this.child!==child)return;
  this.child=undefined;
  child.kill();
  if(!this.pending)return;
  clearTimeout(this.pending.timeout);
  this.pending.reject(error);
  this.pending=undefined;
 }
}
