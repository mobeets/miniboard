import express from 'express';
import Database from 'better-sqlite3';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const dataDir=process.env.DATA_DIR||path.join(__dirname,'data'); fs.mkdirSync(dataDir,{recursive:true});
const uploadDir=path.join(dataDir,'uploads'); fs.mkdirSync(uploadDir,{recursive:true});
const db=new Database(path.join(dataDir,'board.db')); db.pragma('journal_mode = WAL');
db.exec(`CREATE TABLE IF NOT EXISTS stacks(id INTEGER PRIMARY KEY,title TEXT NOT NULL,pos REAL NOT NULL,archived INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS cards(id INTEGER PRIMARY KEY,stack_id INTEGER NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL DEFAULT '',pos REAL NOT NULL,archived INTEGER NOT NULL DEFAULT 0,FOREIGN KEY(stack_id) REFERENCES stacks(id) ON DELETE CASCADE);`);
for (const [table,col] of [['stacks','archived'],['cards','archived']]) { try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`); } catch {} }
if(!db.prepare('SELECT 1 FROM stacks LIMIT 1').get()){ const ins=db.prepare('INSERT INTO stacks(title,pos) VALUES(?,?)'); ['Ideas','In progress','Done'].forEach((x,i)=>ins.run(x,i)); }
const app=express(); app.use(express.json({limit:'5mb'})); app.use(express.static(path.join(__dirname,'public'))); app.use('/uploads',express.static(uploadDir));
const board=()=>({stacks:db.prepare('SELECT * FROM stacks WHERE archived=0 ORDER BY pos,id').all().map(s=>({...s,cards:db.prepare('SELECT * FROM cards WHERE stack_id=? AND archived=0 ORDER BY pos,id').all(s.id)}))});
app.get('/api/board',(q,r)=>r.json(board()));
app.get('/api/archive',(q,r)=>r.json({cards:db.prepare(`SELECT cards.*,stacks.title stack_title FROM cards JOIN stacks ON stacks.id=cards.stack_id WHERE cards.archived=1 ORDER BY cards.id DESC`).all(),stacks:db.prepare('SELECT * FROM stacks WHERE archived=1 ORDER BY id DESC').all()}));
app.post('/api/stacks',(q,r)=>{const p=db.prepare('SELECT COALESCE(MAX(pos),-1)+1 p FROM stacks WHERE archived=0').get().p; r.json(db.prepare('INSERT INTO stacks(title,pos) VALUES(?,?)').run(q.body.title||'Untitled',p));});
app.patch('/api/stacks/:id',(q,r)=>{let s=db.prepare('SELECT * FROM stacks WHERE id=?').get(q.params.id); if(!s)return r.sendStatus(404); db.prepare('UPDATE stacks SET title=?,pos=?,archived=? WHERE id=?').run(q.body.title??s.title,q.body.pos??s.pos,q.body.archived??s.archived,q.params.id);r.json({ok:true});});
app.delete('/api/stacks/:id',(q,r)=>{db.prepare('DELETE FROM stacks WHERE id=?').run(q.params.id);r.json({ok:true});});
app.post('/api/cards',(q,r)=>{const p=db.prepare('SELECT COALESCE(MAX(pos),-1)+1 p FROM cards WHERE stack_id=? AND archived=0').get(q.body.stack_id).p;r.json(db.prepare('INSERT INTO cards(stack_id,title,pos) VALUES(?,?,?)').run(q.body.stack_id,q.body.title||'Untitled',p));});
app.patch('/api/cards/:id',(q,r)=>{let c=db.prepare('SELECT * FROM cards WHERE id=?').get(q.params.id); if(!c)return r.sendStatus(404); db.prepare('UPDATE cards SET stack_id=?,title=?,body=?,pos=?,archived=? WHERE id=?').run(q.body.stack_id??c.stack_id,q.body.title??c.title,q.body.body??c.body,q.body.pos??c.pos,q.body.archived??c.archived,q.params.id);r.json({ok:true});});
app.delete('/api/cards/:id',(q,r)=>{db.prepare('DELETE FROM cards WHERE id=?').run(q.params.id);r.json({ok:true});});
const upload=multer({storage:multer.diskStorage({destination:uploadDir,filename:(req,f,cb)=>cb(null,Date.now()+'-'+Math.random().toString(36).slice(2)+path.extname(f.originalname))}),limits:{fileSize:15*1024*1024},fileFilter:(req,f,cb)=>cb(null,f.mimetype.startsWith('image/'))});
app.post('/api/upload',upload.single('image'),(q,r)=>r.json({url:'/uploads/'+q.file.filename}));
app.get('/*splat',(q,r)=>r.sendFile(path.join(__dirname,'public','index.html')));
app.listen(process.env.PORT||3000,'0.0.0.0',()=>console.log(`MiniBoard running at http://localhost:${process.env.PORT||3000}`));
