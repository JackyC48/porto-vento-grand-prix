// Loads the game's plain browser scripts into Node.
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
export const root = fileURLToPath(new URL('..', import.meta.url));
for (const f of ['track', 'sim', 'quality']) vm.runInThisContext(fs.readFileSync(root + 'js/' + f + '.js', 'utf8'), { filename: f + '.js' });
export const GP = globalThis.GP;
export const S = GP.sim;
export const track = S.prepare(new GP.Track(GP.circuits.portoVento));
export const idle = { steer: 0, throttle: 0, brake: 0, boost: false };
