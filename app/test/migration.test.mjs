import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {randomBytes,scryptSync} from 'node:crypto';
import {once} from 'node:events';

test('21 v1.0 database migration and restart preserve data',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'ims-migration-'));const path=join(dir,'legacy.sqlite');
 let server;
 const halt=async()=>{if(server&&!server.killed){const exited=once(server,'exit');server.kill();await exited;}};
 const open=async()=>{server=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:'0',DB_PATH:path},stdio:['ignore','pipe','inherit']});const [d]=await once(server.stdout,'data');return 'http://127.0.0.1:'+String(d).trim().split(' ').at(-1)};
 try{
 // Reconstruct the v1.0 schema by removing only the two new columns.
 let db=new DatabaseSync(path);
 const oldSchema=readFileSync('schema.sql','utf8').replace(" root_cause TEXT NOT NULL DEFAULT '', resolution TEXT NOT NULL DEFAULT '',",'');
 db.exec(oldSchema);const salt=randomBytes(16).toString('hex'),hash=salt+':'+scryptSync('demo1234',salt,64).toString('hex');
 db.prepare('INSERT INTO users(id,username,name,department,role,password_hash) VALUES(1,?,?,?,?,?)').run('admin','김관리','IT운영팀','ADMIN',hash);
 db.exec("INSERT INTO assets(id,code,name,category,department,owner,status,acquired) VALUES(9,'IT-2026-009','기존 노트북','PC','경영지원팀','최민','사용중','2026-12-24'); INSERT INTO tickets(id,title,description,requester_id,asset_id,priority,status,assignee_id) VALUES(6,'기존 요청','보존 테스트',1,9,'높음','종료',1); INSERT INTO audit_logs(user_id,action,entity,entity_id,detail) VALUES(1,'등록','ASSET',9,'이전 기록')");
 db.close();
 for(let i=0;i<2;i++){
 const base=await open();const r=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'demo1234'})});assert.equal(r.status,200);const headers={Cookie:r.headers.get('set-cookie').split(';')[0]};
 const assets=await (await fetch(base+'/api/assets',{headers})).json();assert.equal(assets.length,1);assert.equal(assets[0].id,9);
 const tickets=await (await fetch(base+'/api/tickets',{headers})).json();assert.equal(tickets.length,1);assert.equal(tickets[0].id,6);assert.equal(tickets[0].status,'종료');assert.equal(tickets[0].root_cause,'');assert.equal(tickets[0].resolution,'');
 const logs=await (await fetch(base+'/api/logs',{headers})).json();assert.ok(logs.some(l=>l.detail==='이전 기록'));
 await halt();
 }
 db=new DatabaseSync(path);assert.equal(db.prepare('PRAGMA user_version').get().user_version,2);db.close();
 }finally{await halt();rmSync(dir,{recursive:true,force:true})}
});
