const { superviseRemoteRuntime } = require("../../dist-electron/remote-runtime-supervisor.js");
let worker;
superviseRemoteRuntime(process.env.AYA_HOME, pid => { worker = pid; process.send({ ready: true, workerPid: pid }); }).then(runtime => {
  process.on("message", action => {
    if (action === "crash") { process.kill(worker, "SIGKILL"); return; }
    const task = action === "shutdown" ? runtime.shutdown() : action === "stop" ? runtime.stop() : Promise.reject(Error("Unknown fixture action"));
    task.then(() => process.exit(0)).catch(error => { process.send({ error: String(error) }); process.exit(1); });
  });
}).catch(error => { process.stderr.write(error.stack + "\n"); process.exit(1); });
