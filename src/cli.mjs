import {Store} from './store.mjs';
const [cmd,cwd,...a]=process.argv.slice(2),s=new Store();
try {
 let result;
 switch(cmd){
 case 'status': result=s.status(cwd);break;
 case 'profile': result=s.profile(cwd,a[0],JSON.parse(a[1]));break;
 case 'bind': result=s.bind(cwd,a[0],a[1]);break;
 case 'revise': result=s.revise(cwd,Number(a[0]),Number(a[1]),JSON.parse(a[2]));break;
 case 'approve': result=s.approve(cwd,Number(a[0]),a[1]===undefined?undefined:Number(a[1]));break;
 case 'accept': result=s.accept(cwd,Number(a[0]),a[1]===undefined?undefined:Number(a[1]));break;
 case 'cancel': result=s.cancel(cwd,Number(a[0]),a.slice(1).join(' '));break;
 case 'archive': result=s.archive(cwd,Number(a[0]),a.slice(1).join(' '));break;
 default: throw new Error('Usage: node src/cli.mjs status|profile|bind|revise|approve|accept|cancel|archive ABSOLUTE_CWD ... (revise ID EXPECTED_REVISION JSON; approve/accept ID REVISION)');
 } console.log(JSON.stringify(result,null,2));
} catch(e){console.error(e.message);process.exitCode=1;}
