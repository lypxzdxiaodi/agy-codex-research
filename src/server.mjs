// Small dependency-free MCP stdio server. No stdout logs other than JSON-RPC.
import readline from 'node:readline';
import {Store} from './store.mjs';
const store=new Store();
const S={type:'string'}, I={type:'integer',minimum:1}, cwd={cwd:S}, task={...cwd,id:I};
const tool=(name,description,properties,required,run)=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},run});
const tools=[
 tool('research_status','Read private project ledger; do not reproduce unrelated task contents.',cwd,['cwd'],a=>store.status(a.cwd)),
 tool('research_plan','Register an engineering task; does not authorize execution.',{...cwd,lane:S,goal:S,scope:S,checks:S,mode:{type:'string',enum:['write','review']}},['cwd','lane','goal','scope','checks'],a=>store.plan(a.cwd,a.lane,a)),
 tool('research_prepare','Reserve one approved task and return exact arguments for native codex_run. Never retry automatically.',task,['cwd','id'],a=>store.prepare(a.cwd,a.id)),
 tool('research_record','Record actual Codex status and evidence; never invent completion.',{...task,status:{type:'string',enum:['running','completed','failed','uncertain']},thread_id:S,result:S,evidence:S,note:S},['cwd','id','status'],a=>store.record(a.cwd,a.id,a))
];
function validate(schema,a){if(!a||typeof a!=='object'||Array.isArray(a))throw Error('arguments must be an object');for(const k of schema.required)if(!Object.hasOwn(a,k))throw Error(`Missing ${k}`);for(const [k,v] of Object.entries(a)){const p=schema.properties[k];if(!p)throw Error(`Unknown argument ${k}`);if(p.type==='string'&&typeof v!=='string'||p.type==='integer'&&(!Number.isSafeInteger(v)||v<p.minimum)||p.enum&&!p.enum.includes(v))throw Error(`Invalid ${k}`);}}
let initialized=false;
function handle(m){if(m?.jsonrpc!=='2.0'||typeof m.method!=='string')throw Object.assign(Error('Invalid request'),{code:-32600});if(m.method==='initialize'){initialized=true;return {protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(m.params?.protocolVersion)?m.params.protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'agy-research-governance',version:'0.1.0'}};}if(m.method==='ping')return {};if(!initialized)throw Error('Initialize first');if(m.method==='tools/list')return {tools:tools.map(({run,...v})=>v)};if(m.method==='tools/call'){try{const t=tools.find(t=>t.name===m.params?.name);if(!t)throw Error('Unknown tool');const a=m.params.arguments??{};validate(t.inputSchema,a);return {content:[{type:'text',text:JSON.stringify(t.run(a),null,2)}]};}catch(e){return {isError:true,content:[{type:'text',text:e.message}]};}}throw Object.assign(Error('Method not found'),{code:-32601});}
const send=x=>process.stdout.write(JSON.stringify(x)+'\n');
readline.createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',line=>{let m;try{m=JSON.parse(line);}catch{send({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}});return;}if(m&&Object.hasOwn(m,'id')){try{send({jsonrpc:'2.0',id:m.id,result:handle(m)});}catch(e){send({jsonrpc:'2.0',id:m.id,error:{code:e.code??-32603,message:e.message}});}}});
