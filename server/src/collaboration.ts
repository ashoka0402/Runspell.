import type {FastifyInstance} from 'fastify';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {IdentifierSchema} from '../../shared/registry.js';
import {SharedGraphSchema,SharedPointSchema,validateSharedGraph,type SharedGraph} from '../../shared/collaboration.js';
import type {InWorkspace} from './runtime/routes.js';

const root='/api/v1/workspaces/:wid/collaboration';
const roomPath=z.object({wid:z.uuid(),rid:z.uuid()});
const syncBody=z.strictObject({afterRevision:z.number().int().min(-1).max(2147483647),sessionId:z.uuid(),cursor:SharedPointSchema.nullable(),selectedId:IdentifierSchema.nullable(),graph:SharedGraphSchema.optional()});
type Row={id:string;revision:number;graph:SharedGraph};
async function approvedGraph(client:PoolClient,wid:string,graph:unknown,origins:readonly string[]){
  const connections=await client.query<{id:string}>('SELECT id FROM runspell.connections WHERE workspace_id=$1 AND revoked_at IS NULL',[wid]);
  return validateSharedGraph(graph,origins,connections.rows.map(r=>'connection_'+r.id.replaceAll('-','')));
}
export function registerCollaboration(app:FastifyInstance,inWorkspace:InWorkspace,origins:readonly string[]){
  app.post(root,async(request,reply)=>{
    const {wid}=z.object({wid:z.uuid()}).parse(request.params);
    const {graph}=z.strictObject({graph:SharedGraphSchema}).parse(request.body);
    reply.header('Cache-Control','private, no-store');
    return inWorkspace(request,wid,true,async(client,actor)=>{
      let valid:SharedGraph;try{valid=await approvedGraph(client,wid,graph,origins);}catch{return reply.code(422).send({code:'INVALID_SHARED_GRAPH'});}
      const result=await client.query<Row>('INSERT INTO runspell.canvas_rooms(workspace_id,graph,created_by) VALUES($1,$2,$3) RETURNING id,revision,graph',[wid,valid,actor]);
      return reply.code(201).send(result.rows[0]);
    });
  });
  app.post(root+'/:rid/sync',async(request,reply)=>{
    const {wid,rid}=roomPath.parse(request.params),body=syncBody.parse(request.body);
    reply.header('Cache-Control','private, no-store');
    return inWorkspace(request,wid,true,async(client,actor)=>{
      // Serialize writes to a room; reads and presence updates use the same transaction.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',[rid]);
      const found=await client.query<Row>('SELECT id,revision,graph FROM runspell.canvas_rooms WHERE workspace_id=$1 AND id=$2',[wid,rid]);
      let room=found.rows[0];if(!room)return reply.code(404).send({code:'ROOM_NOT_FOUND'});
      await client.query("DELETE FROM runspell.canvas_presence WHERE workspace_id=$1 AND room_id=$2 AND seen_at<now()-interval '30 seconds'",[wid,rid]);
      const peers=await client.query<{count:number}>('SELECT count(*)::int AS count FROM runspell.canvas_presence WHERE workspace_id=$1 AND room_id=$2 AND NOT(user_id=$3 AND session_id=$4)',[wid,rid,actor,body.sessionId]);
      if((peers.rows[0]?.count??0)>=50)return reply.code(429).send({code:'ROOM_FULL'});
      let conflict=false;
      if(body.graph){
        if(body.afterRevision!==room.revision)conflict=true;
        else{
          let valid:SharedGraph;try{valid=await approvedGraph(client,wid,body.graph,origins);}catch{return reply.code(422).send({code:'INVALID_SHARED_GRAPH'});}
          const updated=await client.query<Row>('UPDATE runspell.canvas_rooms SET graph=$3,revision=revision+1,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND revision=$4 RETURNING id,revision,graph',[wid,rid,valid,body.afterRevision]);
          if(!updated.rows[0])return reply.code(409).send({code:'REVISION_CONFLICT'});room=updated.rows[0];
        }
      }
      await client.query('INSERT INTO runspell.canvas_presence(workspace_id,room_id,user_id,session_id,cursor,selected_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(workspace_id,room_id,user_id,session_id) DO UPDATE SET cursor=EXCLUDED.cursor,selected_id=EXCLUDED.selected_id,seen_at=now()',[wid,rid,actor,body.sessionId,body.cursor,body.selectedId]);
      const presence=await client.query<{sessionId:string;label:string;cursor:unknown;selectedId:string|null}>(`SELECT session_id AS "sessionId", 'Editor '||left(user_id::text,6) AS label,cursor,selected_id AS "selectedId" FROM runspell.canvas_presence WHERE workspace_id=$1 AND room_id=$2 AND NOT(user_id=$3 AND session_id=$4) ORDER BY seen_at DESC LIMIT 50`,[wid,rid,actor,body.sessionId]);
      return {revision:room.revision,graph:body.afterRevision!==room.revision||conflict?room.graph:undefined,conflict,participants:presence.rows};
    });
  });
  app.post(root+'/:rid/leave',async(request,reply)=>{
    const {wid,rid}=roomPath.parse(request.params),{sessionId}=z.strictObject({sessionId:z.uuid()}).parse(request.body);
    return inWorkspace(request,wid,true,async(client,actor)=>{await client.query('DELETE FROM runspell.canvas_presence WHERE workspace_id=$1 AND room_id=$2 AND user_id=$3 AND session_id=$4',[wid,rid,actor,sessionId]);return reply.code(204).send();});
  });
}
