import { tasks } from '@trigger.dev/sdk';
export async function dispatchRuntimeRun(runId:string,key?:string){
  await tasks.trigger('runspell-workflow',{runId},{idempotencyKey:`runspell:${runId}:${key??'initial'}`});
}
