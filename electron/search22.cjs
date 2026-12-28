"use strict";
// Transient index of the elected resource library. Persistent copies remain in safeStorage.
function terms(text){
  const runs=text.toLowerCase().match(/[a-z\d_]+|[\u3400-\u9fff]+/g)||[],out=[];
  for(const r of runs){
    if(!/^[\u3400-\u9fff]/.test(r))out.push(r.slice(0,48));
    else for(let i=0;i<r.length;i++){out.push(r[i]);if(i)out.push(r.slice(i-1,i+1))}
    if(out.length>=18000)break;
  }
  return out.slice(0,18000);
}
function vector(list){
  const v=new Float32Array(1024);
  for(const token of list){
    let h=17;for(let i=0;i<token.length;i++)h=(Math.imul(h,31)+token.charCodeAt(i))|0;
    v[h&1023]+=h&1024?1:-1;
  }
  let sq=0;for(const n of v)sq+=n*n;
  return sq?v.map(x=>x/Math.sqrt(sq)):v;
}
function indexResources(rows){
  let db,fts=false;
  try{
    const {DatabaseSync}=require("node:sqlite");
    db=new DatabaseSync(":memory:");
    db.exec("PRAGMA temp_store=MEMORY; CREATE TABLE docs(id TEXT PRIMARY KEY,body TEXT NOT NULL)");
    try{db.exec("CREATE VIRTUAL TABLE words USING fts5(id UNINDEXED, body)");fts=true}catch{}
  }catch{}
  const insert=db?.prepare("INSERT INTO docs(id,body) VALUES(?,?)"),expand=fts?db.prepare("INSERT INTO words(id,body) VALUES(?,?)"):null;
  const meta=rows.map(r=>{
    const full=(r.name+"\n"+r.text).toLowerCase(),tokens=terms(full.slice(0,18000));
    insert?.run(r.id,full);expand?.run(r.id,tokens.join(" "));
    return {id:r.id,v:vector(tokens),full:db?null:full};
  });
  return {close:()=>db?.close(),query(raw){
    const q=String(raw).trim().toLowerCase().slice(0,200);
    if(!q)return [];
    const tokens=[...new Set(terms(q))].slice(0,24),v=vector(tokens);
    const direct=new Set(db?db.prepare("SELECT id FROM docs WHERE instr(body,?)>0").all(q).map(r=>r.id):meta.filter(m=>m.full.includes(q)).map(m=>m.id));
    const ranks=new Map();
    if(fts&&tokens.length){
      const expression=tokens.map(t=>'"'+t+'"').join(" OR ");
      db.prepare("SELECT id FROM words WHERE words MATCH ? ORDER BY rank LIMIT 32").all(expression).forEach((r,i)=>ranks.set(r.id,1/(i+1)));
    }
    return meta.map(row=>{
      let score=0;for(let i=0;i<v.length;i++)score+=row.v[i]*v[i];
      return {id:row.id,score:score+(direct.has(row.id)?5:0)+(ranks.get(row.id)||0),exact:direct.has(row.id)};
    }).filter(r=>r.score>.14).sort((a,b)=>b.score-a.score).slice(0,24);
  },engine:fts?"sqlite-fts5":db?"sqlite":"memory"};
}
module.exports={indexResources};
