import test from 'node:test';
import assert from 'node:assert/strict';
import { validSessions,filteredSessions,validCatalog,applySelectedMutation } from '../src/panel-selection.mjs';
const a={conversationId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',cwd:'fixture-a',mode:'native',revision:0,governanceEnabled:false,modelPreference:null,ownedThreadIds:['thread-a'],reservation:{state:'reserved'}};
const b={...a,conversationId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',cwd:'fixture-b',ownedThreadIds:['thread-b']};
const projection=(x,changes)=>({...x,...changes});
test('list validates identity and never selects even one candidate; filtering stays local',()=>{
 assert.equal(validSessions({selection:null,conversations:[a]}),true);
 assert.equal(validSessions({selection:a.conversationId,conversations:[a]}),false);
 assert.equal(validSessions({selection:null,conversations:[a,a]}),false);
 assert.equal(validSessions({selection:null,conversations:[{...a,ownedThreadIds:null}]}),false);
 assert.deepEqual(filteredSessions([a,b],'fixture-b'),[b]);
 assert.deepEqual(filteredSessions([a,b],'aaaa'),[a]);
 assert.equal(validCatalog([{name:'Fixture',model:'fixture',efforts:['low']}]),true);
 assert.equal(validCatalog([{name:'Fixture',model:'fixture',efforts:null}]),false);
});
test('exact model/mode receipts preserve selected identity, invalidate stale runtime data and never change B',()=>{
 const pair={model:'fixture',effort:'low'};
 const saved=applySelectedMutation(a,projection(a,{revision:1,modelPreference:pair}),'model',pair);
 assert.equal(saved.conversationId,a.conversationId);
 assert.deepEqual(saved.modelPreference,pair);
 assert.equal(saved.snapshotStale,true);
 assert.deepEqual(saved.ownedThreadIds,[]);
 assert.equal(saved.reservation,null);
 const hybrid=applySelectedMutation(saved,projection(saved,{revision:2,mode:'hybrid'}),'mode','hybrid');
 assert.deepEqual(hybrid.modelPreference,pair);
 assert.equal(hybrid.revision,2);
 const native=applySelectedMutation(hybrid,projection(hybrid,{revision:3,mode:'native'}),'mode','native');
 const governed=applySelectedMutation(native,{conversationId:a.conversationId,policyRevision:4,enabled:true,mode:'native'},'governance',true);
 assert.equal(governed.mode,'native');assert.equal(governed.governanceEnabled,true);
 assert.deepEqual(b.ownedThreadIds,['thread-b']);assert.equal(b.revision,0);assert.equal(b.mode,'native');assert.equal(a.reservation.state,'reserved');
});
test('reject wrong identity, workspace, revision and unrelated profile; accept no-op only if unchanged',()=>{
 const pair={model:'fixture',effort:'low'};
 for(const changes of [{conversationId:b.conversationId},{cwd:b.cwd},{revision:0},{revision:2},{mode:'hybrid'},{governanceEnabled:true},{modelPreference:{model:'other',effort:'low'}}]){
  assert.throws(()=>applySelectedMutation(a,projection(a,{revision:1,modelPreference:pair,...changes}),'model',pair));
 }
 const saved={...a,revision:1,modelPreference:pair};
 assert.equal(applySelectedMutation(saved,saved,'model',pair).revision,1);
 assert.throws(()=>applySelectedMutation(saved,{conversationId:a.conversationId,policyRevision:1,enabled:true,mode:'native'},'governance',true));
});
