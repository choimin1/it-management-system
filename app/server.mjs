import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=dirname(fileURLToPath(import.meta.url));
const dbPath=process.env.DB_PATH||resolve(root,'data/ims.sqlite');
mkdirSync(dirname(dbPath),{recursive:true});
const db=new DatabaseSync(dbPath);
db.exec(readFileSync(resolve(root,'schema.sql'),'utf8'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000');
const hash=s=>createHash('sha256').update(s).digest('hex');
const passwordHash=p=>{const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(p,salt,64).toString('hex')};
function verify(p,h){const [s,k]=h.split(':');return timingSafeEqual(Buffer.from(k,'hex'),scryptSync(p,s,64))}
const q=(s,...p)=>db.prepare(s).all(...p);
const one=(s,...p)=>db.prepare(s).get(...p);
const run=(s,...p)=>db.prepare(s).run(...p);
// Additive, idempotent migration preserves v1.0 rows and sessions.
db.exec('BEGIN');
try {
 const columns=q('PRAGMA table_info(tickets)').map(c=>c.name);
 for(const column of ['root_cause','resolution']) if(!columns.includes(column)) db.exec("ALTER TABLE tickets ADD COLUMN "+column+" TEXT NOT NULL DEFAULT ''");
 db.exec('PRAGMA user_version=2; COMMIT');
} catch(e) {db.exec('ROLLBACK');throw e}
const demo=process.env.DEMO_MODE!=='0';
if(!one('SELECT id FROM users LIMIT 1')){
 const initialPassword=process.env.ADMIN_PASSWORD||(demo?'demo1234':null);
 if(!initialPassword) throw new Error('Set ADMIN_PASSWORD for initial non-demo startup');
 const insert=(u,n,d,r,p)=>run('INSERT INTO users(username,name,department,role,password_hash) VALUES(?,?,?,?,?)',u,n,d,r,passwordHash(p));
 insert('admin','김관리','IT운영팀','ADMIN',initialPassword);
 if(demo){
 insert('staff','이전산','IT운영팀','STAFF','demo1234');
 insert('employee','박현업','경영지원팀','EMPLOYEE','demo1234');
 const rows=[
 ['IT-2026-001','업무용 노트북 A','PC','경영지원팀','박현업','사용중','2026-03-02',''],
 ['IT-2026-002','27인치 모니터','모니터','IT운영팀','이전산','사용중','2026-02-12',''],
 ['IT-2026-003','ERP 애플리케이션 서버','서버','IT운영팀','IT운영팀','사용중','2025-08-01','업무 시스템'],
 ['IT-2026-004','업무용 데스크톱','PC','고객지원팀','공용','수리중','2026-01-15','전원 점검'],
 ['IT-2026-005','사무실 스위치','네트워크','IT운영팀','공용','사용중','2025-10-06',''],
 ['IT-2026-006','예비 노트북','PC','IT운영팀','공용','재고','2026-10-02',''],
 ['IT-2026-007','업무용 라이선스','소프트웨어','경영지원팀','공용','사용중','2026-01-01',''],
 ['IT-2026-008','구형 PC','PC','IT운영팀','공용','폐기','2022-10-15','']];
 for(const a of rows)run('INSERT INTO assets(code,name,category,department,owner,status,acquired,note) VALUES(?,?,?,?,?,?,?,?)',...a);
 const ts=[
 ['업무용 PC 부팅 오류','전원 연결 후 부팅 화면에서 멈춤',3,4,'긴급','처리중',2],
 ['회원 시스템 조회 지연','오전 시간대 검색 응답 지연',3,3,'높음','접수',null],
 ['모니터 화면 깜빡임','케이블 연결 상태 확인 요청',3,2,'보통','접수',null],
 ['신규 사용자 계정 요청','경영지원팀 신규 구성원 권한 요청',3,null,'낮음','해결',2],
 ['프린터 연결 문제','공용 프린터 연결 복구 완료',3,null,'보통','종료',2]];
 for(const t of ts)run('INSERT INTO tickets(title,description,requester_id,asset_id,priority,status,assignee_id) VALUES(?,?,?,?,?,?,?)',...t);
 run('INSERT INTO audit_logs(user_id,action,entity,detail) VALUES(1,?,?,?)','초기화','SYSTEM','시연용 가상 데이터 초기화');
 }}
const json=(res,status,data,headers={})=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers});res.end(JSON.stringify(data))};
class HttpError extends Error{constructor(status,msg){super(msg);this.status=status}}
const fail=(s,m)=>{throw new HttpError(s,m)};
async function body(req){let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>65536)fail(413,'요청 데이터가 너무 큽니다.')}try{const b=JSON.parse(raw||'{}');if(!b||Array.isArray(b)||typeof b!=='object')throw Error();return b}catch{fail(400,'잘못된 JSON입니다.')}}
const clean=(v,label,max=120)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max)fail(400,label+'을(를) 확인하세요.');return v.trim()};
const opt=(v,max=1000)=>{if(typeof v!=='string'||v.length>max)fail(400,'입력값을 확인하세요.');return v.trim()};
const choice=(v,options)=>{if(!options.includes(v))fail(400,'허용되지 않은 값입니다.');return v};
const audit=(u,act,entity,id,detail)=>run('INSERT INTO audit_logs(user_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?)',u.id,act,entity,id,detail);
const roles=(u,...allowed)=>{if(!allowed.includes(u.role))fail(403,'접근 권한이 없습니다.')};
const getUser=req=>{const token=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('ims_session='))?.slice(12);if(!token)return null;return one('SELECT u.id,u.username,u.name,u.department,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1',hash(token),Date.now())||null};
const cookieFlags='; HttpOnly; SameSite=Strict; Path=/'+(process.env.SECURE_COOKIE==='1'?'; Secure':'');
const diff=(old,next,fields)=>fields.filter(([key])=>String(old[key]??'')!==String(next[key]??'')).map(([key,label])=>label+': '+(old[key]??'미지정')+' → '+(next[key]??'미지정')).join(' / ');
const assetKeys=[['code','자산번호'],['name','자산명'],['category','유형'],['department','부서'],['owner','사용자'],['status','상태'],['acquired','취득일'],['note','비고']];
const csvCell=v=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
function csv(res,name,labels,rows){res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="'+name+'.csv"','Cache-Control':'no-store'});res.end('\uFEFF'+[labels,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n'))}
const kst=v=>v?new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(v.replace(' ','T')+'Z')):'';
const ticketQuery='SELECT t.*,u.name requester,a.name asset_name,s.name assignee FROM tickets t JOIN users u ON u.id=t.requester_id LEFT JOIN assets a ON a.id=t.asset_id LEFT JOIN users s ON s.id=t.assignee_id';
const assetFields=b=>{const date=clean(b.acquired,'취득일',10);if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||isNaN(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)fail(400,'취득일을 확인하세요.');return [clean(b.code,'자산번호',40),clean(b.name,'자산명'),choice(b.category,['PC','모니터','서버','네트워크','소프트웨어','기타']),clean(b.department,'부서'),clean(b.owner,'사용자'),choice(b.status,['사용중','수리중','재고','폐기']),date,opt(b.note||'')]};
function tx(fn){db.exec('BEGIN');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}}
const attempt=new Map();
const server=http.createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,'http://localhost');const p=url.pathname;const method=req.method;
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');
 if(!p.startsWith('/api/')){
 if(method!=='GET')fail(405,'Method not allowed');
 const files={'/':'index.html','/styles.css':'styles.css','/app.js':'app.js'};
 if(!files[p])fail(404,'Not found');const f=resolve(root,'public',files[p]);res.setHeader('Content-Type',({'.html':'text/html','.css':'text/css','.js':'text/javascript'})[extname(f)]+'; charset=utf-8');return res.end(readFileSync(f));
 }
 if(method!=='GET'&&req.headers['sec-fetch-site']==='cross-site')fail(403,'외부 요청이 차단되었습니다.');
 if(p==='/api/login'&&method==='POST'){
 const b=await body(req);const username=clean(b.username,'아이디',60),pass=b.password;if(typeof pass!=='string'||!pass.trim()||pass.length>128)fail(400,'비밀번호를 확인하세요.');
 const key=req.socket.remoteAddress;const a=attempt.get(key)||{count:0,until:Date.now()+60000};if(a.until<Date.now()){a.count=0;a.until=Date.now()+60000}if(a.count>=12)fail(429,'잠시 후 다시 시도하세요.');
 const u=one('SELECT * FROM users WHERE username=? AND active=1',username);
 if(!u||!verify(pass,u.password_hash)){a.count++;attempt.set(key,a);fail(401,'아이디 또는 비밀번호가 올바르지 않습니다.')}
 attempt.delete(key);const token=randomBytes(32).toString('hex');run('DELETE FROM sessions WHERE expires_at<=?',Date.now());run('INSERT INTO sessions VALUES(?,?,?)',hash(token),u.id,Date.now()+8*3600000);audit(u,'로그인','USER',u.id,'로그인 성공');return json(res,200,{id:u.id,name:u.name,role:u.role,department:u.department},{'Set-Cookie':'ims_session='+token+cookieFlags+'; Max-Age=28800'});
 }
 const u=getUser(req);if(!u)fail(401,'로그인이 필요합니다.');
 if(p==='/api/me'&&method==='GET')return json(res,200,u);
 if(p==='/api/logout'&&method==='POST'){const token=(req.headers.cookie||'').match(/ims_session=([^;]+)/)?.[1];if(token)run('DELETE FROM sessions WHERE token_hash=?',hash(token));audit(u,'로그아웃','USER',u.id,'로그아웃');return json(res,200,{ok:true},{'Set-Cookie':'ims_session='+cookieFlags+'; Max-Age=0'})}
 const employee=u.role==='EMPLOYEE';const where=employee?' WHERE t.requester_id=?':'';const args=employee?[u.id]:[];
 if(p==='/api/dashboard'&&method==='GET'){
 const tickets=q(ticketQuery+where+' ORDER BY t.id DESC',...args);
 const assets=employee?q('SELECT * FROM assets WHERE owner=? OR department=?',u.name,u.department):q('SELECT * FROM assets');
 return json(res,200,{assets:assets.length,active:assets.filter(a=>a.status==='사용중').length,open:tickets.filter(t=>['접수','처리중'].includes(t.status)).length,resolved:tickets.filter(t=>['해결','종료'].includes(t.status)).length,assetStatus:['사용중','수리중','재고','폐기'].map(s=>({label:s,count:assets.filter(a=>a.status===s).length})),ticketStatus:['접수','처리중','해결','종료'].map(s=>({label:s,count:tickets.filter(a=>a.status===s).length})),recent:tickets.slice(0,5)});
 }
 if(p==='/api/assets'&&method==='GET')return json(res,200,employee?q('SELECT * FROM assets WHERE owner=? OR department=? ORDER BY id DESC',u.name,u.department):q('SELECT * FROM assets ORDER BY id DESC'));
 if(p==='/api/assets'&&method==='POST'){roles(u,'ADMIN','STAFF');const b=await body(req);const fields=assetFields(b);return json(res,201,tx(()=>{const id=Number(run('INSERT INTO assets(code,name,category,department,owner,status,acquired,note) VALUES(?,?,?,?,?,?,?,?)',...fields).lastInsertRowid);audit(u,'등록','ASSET',id,fields[1]);return one('SELECT * FROM assets WHERE id=?',id)}))}
 const am=p.match(/^\/api\/assets\/(\d+)$/);if(am&&method==='PUT'){roles(u,'ADMIN','STAFF');const id=Number(am[1]);const old=one('SELECT * FROM assets WHERE id=?',id);if(!old)fail(404,'자산 없음');const fields=assetFields(await body(req));return json(res,200,tx(()=>{run('UPDATE assets SET code=?,name=?,category=?,department=?,owner=?,status=?,acquired=?,note=? WHERE id=?',...fields,id);const next=one('SELECT * FROM assets WHERE id=?',id);const changes=diff(old,next,assetKeys);if(changes)audit(u,'수정','ASSET',id,changes);return next}))}
 const hm=p.match(/^\/api\/assets\/(\d+)\/history$/);
 if(hm&&method==='GET'){roles(u,'ADMIN','STAFF');const id=Number(hm[1]);if(!one('SELECT id FROM assets WHERE id=?',id))fail(404,'자산 없음');return json(res,200,q("SELECT l.*,u.name FROM audit_logs l JOIN users u ON u.id=l.user_id WHERE l.entity='ASSET' AND l.entity_id=? ORDER BY l.id DESC",id))}
 if(p==='/api/export/assets'&&method==='GET'){roles(u,'ADMIN','STAFF');return csv(res,'assets',['자산번호','자산명','유형','부서','사용자','상태','취득일','비고'],q('SELECT * FROM assets ORDER BY id').map(a=>assetKeys.map(([k])=>a[k])))}
 if(p==='/api/export/tickets'&&method==='GET'){roles(u,'ADMIN','STAFF');return csv(res,'tickets',['번호','제목','요청자','관련 자산','우선순위','상태','담당자','접수일(KST)','수정일(KST)','장애 원인','조치 결과'],q(ticketQuery+' ORDER BY t.id').map(t=>[t.id,t.title,t.requester,t.asset_name,t.priority,t.status,t.assignee,kst(t.created_at),kst(t.updated_at),t.root_cause,t.resolution]))}
 if(p==='/api/tickets'&&method==='GET')return json(res,200,q(ticketQuery+where+' ORDER BY t.id DESC',...args));
 if(p==='/api/tickets'&&method==='POST'){const b=await body(req);const title=clean(b.title,'제목'),desc=clean(b.description,'상세 내용',2000),priority=choice(b.priority,['긴급','높음','보통','낮음']);const aid=b.asset_id?Number(b.asset_id):null;if(aid){const a=one('SELECT * FROM assets WHERE id=?',aid);if(!a||(employee&&a.owner!==u.name&&a.department!==u.department))fail(400,'유효한 자산을 선택하세요.')}
 return json(res,201,tx(()=>{const id=Number(run('INSERT INTO tickets(title,description,priority,requester_id,asset_id) VALUES(?,?,?,?,?)',title,desc,priority,u.id,aid).lastInsertRowid);audit(u,'접수','TICKET',id,title);return one(ticketQuery+' WHERE t.id=?',id)}))}
 const tm=p.match(/^\/api\/tickets\/(\d+)$/);if(tm&&method==='PUT'){
 roles(u,'ADMIN','STAFF');const id=Number(tm[1]),b=await body(req),old=one('SELECT * FROM tickets WHERE id=?',id);if(!old)fail(404,'요청 없음');
 const status=choice(b.status,['접수','처리중','해결','종료']);const transitions={'접수':['접수','처리중'],'처리중':['처리중','접수','해결'],'해결':['해결','처리중','종료'],'종료':['종료']};if(!transitions[old.status].includes(status))fail(400,'허용되지 않은 처리 단계입니다.');
 const assignee=b.assignee_id?Number(b.assignee_id):null;if(assignee&&!one("SELECT id FROM users WHERE id=? AND active=1 AND role IN ('ADMIN','STAFF')",assignee))fail(400,'담당자가 유효하지 않습니다.');if(['처리중','해결','종료'].includes(status)&&!assignee)fail(400,'담당자를 지정하세요.');
 const cause=opt(b.root_cause??old.root_cause,2000),resolution=opt(b.resolution??old.resolution,2000);
 if(status==='해결'&&old.status!=='해결'&&(!cause||!resolution))fail(400,'해결 처리 시 장애 원인과 조치 결과를 입력하세요.');
 if(old.status==='종료'&&(assignee!==old.assignee_id||cause!==old.root_cause||resolution!==old.resolution))fail(400,'종료된 요청은 수정할 수 없습니다.');
 return json(res,200,tx(()=>{const previous={...old,assignee:old.assignee_id?one('SELECT name FROM users WHERE id=?',old.assignee_id)?.name:null};const next={status,assignee:assignee?one('SELECT name FROM users WHERE id=?',assignee)?.name:null,root_cause:cause,resolution};const changes=diff(previous,next,[['status','상태'],['assignee','담당자'],['root_cause','장애 원인'],['resolution','조치 결과']]);
 if(changes){run('UPDATE tickets SET status=?,assignee_id=?,root_cause=?,resolution=?,updated_at=CURRENT_TIMESTAMP WHERE id=?',status,assignee,cause,resolution,id);audit(u,'처리 변경','TICKET',id,changes)}
 return one(ticketQuery+' WHERE t.id=?',id)}))}
 if(p==='/api/operators'&&method==='GET'){roles(u,'ADMIN','STAFF');return json(res,200,q("SELECT id,name FROM users WHERE active=1 AND role IN ('ADMIN','STAFF') ORDER BY id"))}
 if(p==='/api/users'&&method==='GET'){roles(u,'ADMIN');return json(res,200,q('SELECT id,username,name,department,role,active FROM users ORDER BY id'))}
 if(p==='/api/users'&&method==='POST'){
 roles(u,'ADMIN');const b=await body(req),username=clean(b.username,'아이디',60),name=clean(b.name,'이름'),department=clean(b.department,'부서'),role=choice(b.role,['ADMIN','STAFF','EMPLOYEE']),password=String(b.password??'');
 if(!/^[a-zA-Z0-9_.-]{3,60}$/.test(username))fail(400,'아이디는 영문, 숫자, . _ - 3~60자로 입력하세요.');
 if(password.length<8||password.length>128||!password.trim())fail(400,'비밀번호는 8~128자로 입력하세요.');
 return json(res,201,tx(()=>{const id=Number(run('INSERT INTO users(username,name,department,role,password_hash) VALUES(?,?,?,?,?)',username,name,department,role,passwordHash(password)).lastInsertRowid);audit(u,'계정 등록','USER',id,username+' / '+department+' / '+role);return one('SELECT id,username,name,department,role,active FROM users WHERE id=?',id)}))}
 const um=p.match(/^\/api\/users\/(\d+)$/);if(um&&method==='PUT'){roles(u,'ADMIN');const id=Number(um[1]);if(id===u.id)fail(400,'본인 계정은 변경할 수 없습니다.');const b=await body(req),role=choice(b.role,['ADMIN','STAFF','EMPLOYEE']);const old=one('SELECT * FROM users WHERE id=?',id);if(!old)fail(404,'사용자 없음');const active=b.active===undefined?old.active:Number(b.active);if(![0,1].includes(active))fail(400,'계정 상태를 확인하세요.');if(old.role==='ADMIN'&&old.active&&(role!=='ADMIN'||!active)&&one("SELECT COUNT(*) n FROM users WHERE role='ADMIN' AND active=1").n<=1)fail(400,'관리자 한 명은 유지해야 합니다.');return json(res,200,tx(()=>{const changes=diff(old,{role,active},[['role','권한'],['active','활성 상태']]);if(changes){run('UPDATE users SET role=?,active=? WHERE id=?',role,active,id);run('DELETE FROM sessions WHERE user_id=?',id);audit(u,'계정 변경','USER',id,changes)}return {ok:true}}))}
 if(p==='/api/logs'&&method==='GET'){roles(u,'ADMIN','STAFF');return json(res,200,q('SELECT l.*,u.name FROM audit_logs l JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 200'))}
 fail(404,'요청을 찾을 수 없습니다.');
 }catch(e){if(e.status)return json(res,e.status,{error:e.message});if(e.code?.includes('SQLITE_CONSTRAINT')||e.message?.includes('UNIQUE constraint'))return json(res,409,{error:'중복되거나 유효하지 않은 데이터입니다.'});console.error(e);return json(res,500,{error:'서버 처리 중 오류가 발생했습니다.'})}
});
server.listen(Number(process.env.PORT||3000),process.env.HOST||'127.0.0.1',()=>console.log('IT Management System listening '+server.address().port));
