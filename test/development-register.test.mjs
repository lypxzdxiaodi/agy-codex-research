import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const register=JSON.parse(readFileSync(new URL('../docs/TASK_REGISTER.json',import.meta.url),'utf8'));
function validate(r){
 assert.equal(r.schema,1);
 assert.ok(Array.isArray(r.tasks)&&r.tasks.length>0);
 const map=new Map(r.tasks.map(t=>[t.id,t]));
 assert.equal(map.size,r.tasks.length,'duplicate task ID');
 const valid=new Set(['pending','active','awaiting-ci','blocked','accepted']);
 for(const t of r.tasks){
   assert.match(t.id,/^AGY-[0-9]{3,}$/);
   assert.ok(valid.has(t.status),'invalid status');
   assert.ok(typeof t.scope==='string'&&t.scope.trim());
   assert.ok(Array.isArray(t.dependsOn)&&Array.isArray(t.evidence));
   assert.equal(new Set(t.dependsOn).size,t.dependsOn.length);
   if(t.status==='accepted'){
     assert.ok(t.evidence.some(e=>/^[0-9a-f]{40}$/.test(e.commit)&&Number.isSafeInteger(e.run)&&e.run>0&&e.result==='success'&&typeof e.scope==='string'&&e.scope.trim()),'accepted task lacks CI evidence record');
     assert.equal(t.next,null);
   }else assert.ok(typeof t.next==='string'&&t.next.trim(),'missing next action');
   if(t.status==='blocked')assert.ok(typeof t.blocker==='string'&&t.blocker.trim(),'missing blocker');
   for(const id of t.dependsOn)assert.ok(map.has(id),'unknown dependency');
 }
 const visit=(id,chain=new Set())=>{
   assert.ok(!chain.has(id),'dependency cycle');
   const next=new Set(chain).add(id);
   for(const dep of map.get(id).dependsOn)visit(dep,next);
 };
 for(const t of r.tasks){
   visit(t.id);
   if(['active','awaiting-ci','accepted'].includes(t.status)){
     for(const id of t.dependsOn)assert.equal(map.get(id).status,'accepted','prerequisite not accepted');
   }
 }
 const current=r.tasks.filter(t=>['active','awaiting-ci','blocked'].includes(t.status));
 if(r.tasks.every(t=>t.status==='accepted')){assert.equal(r.activeTask,null);assert.equal(current.length,0);}
 else{assert.equal(current.length,1,'exactly one work cursor');assert.equal(current[0].id,r.activeTask);}
}
test('development register has one dependency-respecting cursor and documented evidence',()=>validate(register));
test('rejects skipped dependency, duplicate identity, cycle and unsupported acceptance',()=>{
 const fresh=()=>({schema:1,activeTask:'AGY-002',tasks:[
 {id:'AGY-001',status:'accepted',scope:'fixture',dependsOn:[],evidence:[{commit:'a'.repeat(40),run:1,result:'success',scope:'synthetic fixture'}],next:null},
 {id:'AGY-002',status:'active',scope:'fixture',dependsOn:['AGY-001'],evidence:[],next:'implement'},
 {id:'AGY-003',status:'pending',scope:'fixture',dependsOn:['AGY-002'],evidence:[],next:'implement'}
 ]});
 let r=fresh();r.tasks.find(t=>t.id===r.activeTask).status='pending';r.tasks.find(t=>t.id==='AGY-003').status='active';r.activeTask='AGY-003';assert.throws(()=>validate(r),/prerequisite/);
 r=fresh();r.tasks.push(structuredClone(r.tasks[0]));assert.throws(()=>validate(r),/duplicate/);
 r=fresh();r.tasks[0].dependsOn=['AGY-002'];assert.throws(()=>validate(r),/cycle/);
 r=fresh();r.tasks[0].evidence=[];assert.throws(()=>validate(r),/evidence/);
});
