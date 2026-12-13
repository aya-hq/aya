// node --import: no test in the run can write the account's real config.
import { delimiter, dirname } from "node:path";
import { guardChildren, installGuard, protectedRoots } from "./real-config-guard.mjs";

const roots = protectedRoots();
installGuard(roots);
guardChildren(roots);

// Children that run `node` (bin/aya, shell helpers) get the node running this suite. A version manager's shim
// first in PATH (mise, asdf) reads its trust and config from HOME, which the CLI tests point at a temp dir, so
// it refused to run there and those tests failed on the developer's machine only.
const nodeDir = dirname(process.execPath);
if ((process.env.PATH ?? "").split(delimiter)[0] !== nodeDir) process.env.PATH = `${nodeDir}${delimiter}${process.env.PATH ?? ""}`;
