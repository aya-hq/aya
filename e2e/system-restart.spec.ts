import {appEnv} from './helpers/seed';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {test as base,expect,launchApp,launchE2eElectron,closeAndWait,hostPidsForHome,ciElectronFlags} from './fixtures';
import {waitForShellReady,visiblePane} from './helpers/terminal';

// A restart of the computer ends every process Aya had - the app, the terminal host, the native owner and every
// shell - and leaves its records in AYA_HOME. The next Aya must start the terminals again, not report a
// disconnected host whose Restart cannot work.
const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch{return false;}};
type OwnerRecord={pid:number;panes:Array<{id:string;pid:number}>};
const ownerRecord=(home:string):OwnerRecord=>JSON.parse(readFileSync(join(home,'pty-owner/record.json'),'utf8'));
const test=base.extend({app:async({seeded},use)=>{const app=await launchApp({...seeded,launchEnv:{...seeded.launchEnv,AYA_E2E_PTY_SHUTDOWN:'0'}}),pid=app.process().pid!;await use(app);if(alive(pid))await closeAndWait(app);}});

async function everythingDies(home:string,app?:{pid:number}){
 const record=existsSync(join(home,'pty-owner/record.json'))?ownerRecord(home):null;
 const pids=[...(app?[app.pid]:[]),...hostPidsForHome(home),...(record?[record.pid,...record.panes.map(p=>p.pid)]:[])];
 for(const pid of pids){try{process.kill(pid,'SIGKILL');}catch{/* already gone */}}
 await expect.poll(()=>pids.filter(alive)).toEqual([]);
 // The computer cannot reboot under a test: the record's processes started before this boot, as after a real restart.
 const file=join(home,'pty-owner/record.json'),saved=JSON.parse(readFileSync(file,'utf8'));
 writeFileSync(file,JSON.stringify({...saved,startTime:'Wed Jan  1 08:00:00 2020',jsStartTime:'Wed Jan  1 08:00:00 2020'}),{mode:0o600});
}

for(const how of ['after an ordinary quit','with Aya still running'] as const)test(`a computer restart ${how}: the next Aya starts working terminals`,async({app,window,seeded})=>{
 await waitForShellReady(window);await expect.poll(()=>ownerRecord(seeded.ayaHome).panes.length).toBe(2);
 if(how==='after an ordinary quit'){await closeAndWait(app);await everythingDies(seeded.ayaHome);}
 else await everythingDies(seeded.ayaHome,{pid:app.process().pid!});
 const root=join(__dirname,'..');
 const next=await launchE2eElectron({cwd:root,args:[join(root,'dist-electron/main.js'),`--user-data-dir=${seeded.userDataDir}`,...ciElectronFlags()],env:appEnv({...seeded,launchEnv:{...seeded.launchEnv,AYA_E2E_PTY_SHUTDOWN:'0'}})});
 try{
  const view=await next.firstWindow();
  await waitForShellReady(view);
  const terminal=visiblePane(view,'shell 1').getByTestId('xterm-host');
  await terminal.click();await view.keyboard.type("printf 'AFTER_RESTART_%s\\n' ok");await view.keyboard.press('Enter');
  await expect(terminal).toContainText('AFTER_RESTART_ok');
  await expect(view.getByTestId('terminal-history-notice')).toHaveCount(0);
 }finally{await closeAndWait(next);}
});
