// A full-screen program like agy: the alternate screen and no focus reporting. Every SIGWINCH appends a line to
// the log given as its second argument and redraws the whole screen, ending with "<name> DRAWN <count>".
const fs = require("fs");
const [, , name, log] = process.argv;
let redraws = 0;
const draw = () => {
  let screen = "\x1b[2J\x1b[H";
  for (let i = 0; i < (process.stdout.rows || 24) - 1; i++) screen += `${name} row ${i}\r\n`;
  process.stdout.write(`${screen}${name} DRAWN ${redraws}`);
};
process.stdout.write("\x1b[?1049h");
process.on("SIGWINCH", () => { redraws++; fs.appendFileSync(log, "winch\n"); draw(); });
draw();
setInterval(() => {}, 1000);
