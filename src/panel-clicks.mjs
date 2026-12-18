// Local opt-in for a trusted desktop MCP host. Resource readers can see
// the capability. It is a routing check, not proof of a physical click.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function directPanelEnabled(root=path.join(os.homedir(),'.agy-codex-research')){
  try{
    const file=path.join(root,'panel-preferences.json');
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.size>1024)return false;
    return JSON.parse(fs.readFileSync(file,'utf8')).directPanelClicks===true;
  }catch{return false}
}
const direct=new Map([
  ['panel-history','view-history'],['panel-access','view'],['panel-models','view-models'],
  ['panel-mode','change-mode'],['panel-model-preference','change-model-preference'],
  ['panel-thread-status','view-thread-status'],['panel-prepare','prepare-history'],
  ['panel-cancel-history','cancel-history'],['governance-list','view-tasks'],
  ['governance-detail','view-task-detail']
]);
export function clickDecision(kind){return direct.get(kind)}
