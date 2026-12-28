/**
 * Plays the production build in real (headless) Chrome and checks that the
 * controls work. Run `npm run build` first. Scenarios are independent and run
 * side by side; frame rate is measured afterwards, alone, so it stays accurate.
 * Screenshots go to the folder given as the first argument, if any.
 */
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const shots = process.argv[2];
const URL = 'http://localhost:4199/?debug';
const server = await preview({ preview: { port: 4199, strictPort: true }, logLevel: 'warn' });
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu'] });
let failed = 0;

async function scenario(name, run) {
  // A new context has its own saved settings, so scenarios cannot affect each other.
  const context = await browser.newContext({ viewport: { width: 1440, height: 810 } });
  const page = await context.newPage();
  const lines = [];
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  const check = (label, ok, detail = '') => {
    if (!ok) failed++;
    lines.push(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${label}${detail === '' ? '' : `  (${detail})`}`);
  };
  const t = {
    page, check,
    note: (text) => lines.push(`info ${name}: ${text}`),
    wait: (ms) => page.waitForTimeout(ms),
    click: (label) => page.getByRole('button', { name: label }).click(),
    shot: (file) => shots && page.screenshot({ path: `${shots}/${file}.png` }),
    state: () => page.evaluate(() => {
      const g = window.quidditch;
      const me = g.world.riders[g.me];
      const f = structuredClone(me.flight);
      return { ...f, id: me.id, role: me.role, team: me.team, act: { ...me.act }, holder: g.world.quaffle.holder, thrown: g.world.quaffle.flight,
        phase: g.world.phase, score: [...g.world.score], locked: g.locked, stunLeft: me.stunLeft, speed: Math.hypot(f.vel.x, f.vel.y, f.vel.z), mode: g.mode, aim: g.controls.aimYaw, aimPitch: g.controls.aimPitch };
    }),
    place: (x, y, z, yaw) => page.evaluate(([x, y, z, yaw]) => {
      const g = window.quidditch;
      Object.assign(g.world.riders[g.me].flight, { pos: { x, y, z }, vel: { x: 0, y: 0, z: 0 }, yaw, pitch: 0 });
      g.controls.aimAt(yaw, 0);
    }, [x, y, z, yaw]),
    /** Hold a key, and return the state just before letting go. */
    async hold(key, ms, during) {
      await page.keyboard.down(key);
      await page.waitForTimeout(ms);
      const s = await t.state();
      await during?.();
      await page.keyboard.up(key);
      return s;
    },
    async start() {
      await t.click('Start match');
      await page.waitForFunction(() => window.quidditch.mode === 'playing', null, { timeout: 8000 });
    },
    /** Start with the pitch to ourselves: other riders sit out so timing checks are dependable. */
    async takeOff() {
      await t.start();
      await page.evaluate(() => {
        const g = window.quidditch;
        g.brain.commands = () => new Map();
        g.world.phase = 'play';
        for (const r of g.world.riders) if (r.id !== g.me) r.flight.pos = { x: -60 + r.id * 6, y: 3, z: 45 };
        g.world.quaffle.pos = { x: 0, y: 60, z: -30 };
        g.world.snitch.left = 1e9;
        for (const b of g.world.bludgers) Object.assign(b, { pos: { x: -130, y: 3, z: 0 }, restLeft: 1e9 });
      });
    },
    /** Put the Quaffle in the player's hands. */
    give: () => page.evaluate(() => {
      const g = window.quidditch;
      Object.assign(g.world.quaffle, { holder: g.me, heldFor: 1, flight: null, reserved: null, lastTeam: g.world.riders[g.me].team });
    }),
  };
  try {
    await page.goto(URL);
    await page.waitForFunction(() => window.quidditch);
    await run(t);
  } catch (e) {
    check('finished', false, e.message.split('\n')[0]);
  }
  check('no console errors or warnings', problems.length === 0, problems.join(' | '));
  await context.close();
  console.log(lines.join('\n'));
}

const flight = async ({ page, check, hold, state, shot, takeOff, wait }) => {
  await takeOff();
  await shot('hover');
  // Wait for the speed itself, not a fixed time, so a busy machine cannot fail this.
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => {
    const v = window.quidditch.world.riders[window.quidditch.me].flight.vel;
    return Math.hypot(v.x, v.y, v.z) > 22;
  }, null, { timeout: 5000 }).catch(() => {});
  const cruise = await state();
  await page.keyboard.up('KeyW');
  check('W accelerates', cruise.speed > 20, cruise.speed.toFixed(1));
  const boost = await hold('Shift', 1200, () => shot('boost'));
  check('Shift boosts and drains stamina', boost.speed > 30 && boost.stamina < 0.9);
  await hold('KeyS', 1800);
  check('S brakes to a hover', (await state()).speed < 1);
  check('Space climbs', (await hold('Space', 500)).vel.y > 4);
  await wait(900);
  check('C descends', (await hold('KeyC', 500)).vel.y < -4);
};

const steering = async ({ page, check, hold, state, shot, takeOff, wait }) => {
  await takeOff();
  await page.mouse.move(720, 400);
  const a = await state();
  await page.mouse.move(900, 340, { steps: 12 });
  await wait(700);
  const b = await state();
  check('mouse right and up steers right and up', b.aim > a.aim && b.aimPitch > a.aimPitch);
  check('the broom follows the aim', Math.abs(b.yaw - b.aim) < 0.05);
  const right = (s) => -Math.sin(s.yaw) * s.vel.x + Math.cos(s.yaw) * s.vel.z;
  check('D strafes right', right(await hold('KeyD', 500)) > 4);
  await wait(900);
  check('A strafes left', right(await hold('KeyA', 500)) < -4);
};

const moves = async ({ page, check, hold, state, shot, takeOff, wait }) => {
  await takeOff();
  await page.keyboard.press('KeyE');
  await wait(200);
  check('E rolls right', (await state()).dodgeDir === 1);
  await shot('roll');
  await wait(1700);
  await page.keyboard.press('KeyQ');
  await wait(150);
  check('Q rolls left', (await state()).dodgeDir === -1);
  check('R hangs under the broom', (await hold('KeyR', 700, () => shot('sloth'))).sloth === 1);
  await hold('KeyV', 200, async () => {
    const facing = await page.evaluate(() => {
      const g = window.quidditch;
      const e = g.camera.camera.matrixWorld.elements;
      return -e[8] * Math.cos(g.controls.aimYaw) - e[10] * Math.sin(g.controls.aimYaw);
    });
    check('V looks behind', facing < -0.9, facing.toFixed(2));
    await shot('behind');
  });
};

const pausing = async ({ page, check, click, state, shot, takeOff, wait, hold }) => {
  await takeOff();
  await page.keyboard.down('KeyW');
  await wait(600);
  await page.evaluate(() => document.exitPointerLock());
  await wait(200);
  const paused = await state();
  check('losing the mouse pauses', paused.mode === 'paused');
  await wait(400);
  check('nothing moves while paused', JSON.stringify((await state()).pos) === JSON.stringify(paused.pos));
  await page.keyboard.up('KeyW');
  await shot('pause');
  await click('Resume');
  await page.waitForFunction(() => window.quidditch.mode === 'playing', null, { timeout: 8000 });
  await wait(300);
  check('resume continues without stuck keys', (await state()).speed < paused.speed);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await wait(200);
  check('losing window focus pauses', (await state()).mode === 'paused');
  await click('Restart match');
  await page.waitForFunction(() => window.quidditch.mode === 'playing', null, { timeout: 8000 });
  check('restart begins a new kickoff', (await state()).phase === 'kickoff');
  check('restart returns to the centre', Math.abs((await state()).pos.x) < 35);
  await hold('KeyW', 300);
  await page.evaluate(() => document.exitPointerLock());
  await wait(200);
  await click('Quit to start menu');
  check('quit returns to the menu', (await state()).mode === 'menu');
};

const settings = async ({ page, check, click, state, shot, takeOff, wait, hold }) => {
  await wait(300);
  await shot('menu');
  await click('Controls and settings');
  await page.locator('[data-action=climb]').click();
  await page.keyboard.press('KeyT');
  check('rebinding shows the new key', (await page.locator('[data-action=climb]').textContent()) === 'T');
  await page.locator('#invert').check();
  await page.locator('#sensitivity').fill('2');
  await shot('settings');
  await click('Back');
  await page.locator('.panel').getByText('Cinderwick Foxes').click();
  await page.getByText('3×').click();
  await page.getByText('Keeper', { exact: true }).click();
  await page.getByText('Hard', { exact: true }).click();
  const saved = () => page.evaluate(() => {
    const { world: w, settings: s } = window.quidditch;
    return w.pitch.scale === 3 && s.team === 1 && s.role === 'keeper' && s.difficulty === 'hard' && s.bindings.climb === 'KeyT' && s.invertY && s.sensitivity === 2;
  });
  check('team, pitch size and settings apply', await saved());
  await page.reload();
  await page.waitForFunction(() => window.quidditch);
  check('settings persist after reload', await saved());
  await takeOff();
  const chosen = await state();
  check('match starts in the chosen team and position', chosen.team === 1 && chosen.role === 'keeper');
  await page.mouse.move(720, 400);
  const a = await state();
  await page.mouse.move(720, 340, { steps: 6 });
  await wait(100);
  check('invert-Y flips vertical aim', (await state()).aimPitch < a.aimPitch);
  check('rebound climb key works', (await hold('KeyT', 500)).vel.y > 4);
};

const stadium = async ({ page, check, hold, place, shot, takeOff, wait }) => {
  await takeOff();
  await place(100, 27, 4, 0.05);
  await wait(500);
  await shot('hoops');
  await place(20, 14, 50, 1.2);
  await wait(500);
  await shot('boundary');
  await hold('KeyW', 1500);
  check('leaving the pitch shows a warning', (await page.locator('.warning').textContent()) === 'You are out of bounds');
};

const chaser = async ({ page, check, state, shot, takeOff, place, give, wait }) => {
  await takeOff();
  await place(95, 30.5, 0, 0);
  await give();
  await wait(200);
  await page.mouse.down();
  await wait(700);
  check('holding the left button charges a shot', (await state()).act.charge > 0.6);
  check('the power meter shows', await page.locator('.power').isVisible());
  await shot('charge');
  await page.mouse.down({ button: 'right' });
  await wait(80);
  await page.mouse.up({ button: 'right' });
  await page.mouse.up();
  await wait(80);
  const faked = await state();
  check('right button fakes the shot', faked.holder === faked.id && !faked.act.charging);
  await wait(600);
  // Aim at the middle hoop, then shoot for real.
  await page.evaluate(() => {
    const g = window.quidditch;
    const p = g.world.riders[g.me].flight.pos;
    const h = g.world.pitch.hoops[4].centre;
    g.controls.aimAt(Math.atan2(h.z - p.z, h.x - p.x), Math.atan2(h.y - p.y - 1.75, h.x - p.x));
  });
  await page.mouse.down();
  await wait(600);
  await page.mouse.up();
  await page.waitForFunction(() => window.quidditch.world.score[0] === 10, null, { timeout: 4000 }).catch(() => {});
  check('a shot at the reticle scores 10', (await state()).score[0] === 10);
  check('the scoreboard and banner update', (await page.locator('.side0 b').textContent()) === '10' && /Goal!/.test(await page.locator('.banner').textContent()));
  await shot('goal');
};

const passing = async ({ page, check, state, shot, takeOff, place, give, wait }) => {
  await takeOff();
  await place(0, 28, 0, 0);
  await give();
  const mate = await page.evaluate(() => {
    const g = window.quidditch;
    const m = g.world.riders.find((r) => r.team === 0 && r.role === 'chaser' && r.id !== g.me);
    m.flight.pos = { x: 25, y: 29, z: 5 };
    return m.id;
  });
  await wait(200);
  check('the pass target is marked', await page.locator('.mate').isVisible());
  await shot('pass');
  await page.mouse.click(720, 400, { button: 'right', delay: 60 });
  await page.waitForFunction((id) => window.quidditch.world.quaffle.holder === id, mate, { timeout: 3000 }).catch(() => {});
  check('right button passes to a teammate', (await state()).holder === mate);

  // Lock on, look away, and the view should come back to the Quaffle.
  await page.keyboard.press('KeyF');
  await page.mouse.move(1000, 400, { steps: 5 });
  await wait(2500);
  const s = await state();
  const bearing = await page.evaluate(() => {
    const g = window.quidditch;
    const p = g.world.riders[g.me].flight.pos;
    const q = g.world.quaffle.pos;
    return Math.atan2(q.z - p.z, q.x - p.x);
  });
  check('F locks the view on the Quaffle', s.locked && Math.abs(s.aim - bearing) < 0.1, `${s.aim.toFixed(2)} v ${bearing.toFixed(2)}`);
  await page.keyboard.press('KeyF');
  await wait(100);
  check('F again unlocks it', !(await state()).locked);
  await page.evaluate(() => window.quidditch.controls.aimAt(Math.PI, 0));
  await wait(200);
  check('an arrow points to the Quaffle off screen', await page.evaluate(() => !document.querySelector('.arrow').hidden));
  await shot('arrow');
};

const switching = async ({ page, check, state, takeOff, wait }) => {
  await takeOff();

  await page.keyboard.press('Digit3');
  await wait(100);
  check('3 switches to Keeper', (await state()).role === 'keeper');
  await page.keyboard.press('Digit1');
  await wait(100);
  const one = await state();
  await page.keyboard.press('Digit1');
  await wait(100);
  const two = await state();
  check('1 switches to Chaser, and again to the next one', one.role === 'chaser' && two.role === 'chaser' && one.id !== two.id);
};

const keeper = async ({ page, check, state, shot, takeOff, wait, give }) => {
  await page.getByText('Keeper', { exact: true }).click();
  await takeOff();
  await page.mouse.click(720, 400, { delay: 60 });
  await wait(80);
  check('left button dives', (await state()).act.diveLeft > 0);
  await wait(900);
  await page.mouse.down({ button: 'right' });
  await wait(450);
  check('right button holds Starfish and Stick', (await state()).act.starfishLeft > 0);
  await shot('starfish');
  await page.mouse.up({ button: 'right' });
  await wait(300);
  await give();
  await page.mouse.down();
  await wait(900);
  await page.mouse.up();
  await wait(80);
  const s = await state();
  check('holding left makes a long throw', s.holder === null && s.thrown === 'shot');
};

const beater = async ({ page, check, state, shot, takeOff, place, wait }) => {
  await page.getByText('Beater', { exact: true }).click();
  await takeOff();
  await place(0, 30, 0, 0);
  await page.evaluate(() => {
    const { world } = window.quidditch;
    const o = world.riders.find((r) => r.team === 1 && r.role === 'chaser');
    o.flight.pos = { x: 40, y: 31, z: 0 };
    o.flight.vel = { x: 0, y: 0, z: 0 };
    // Someone within reach to defend, in view.
    world.riders.find((r) => r.team === 0 && r.role === 'chaser').flight.pos = { x: 25, y: 31, z: 10 };
  });
  await wait(200);
  check('starts as a Beater', (await state()).role === 'beater');
  check('the teammate to defend is marked', await page.locator('.mate').isVisible() && (await page.locator('.mate').textContent()) === 'Defend');
  await page.mouse.down();
  await wait(400);
  await page.evaluate(() => {
    const b = window.quidditch.world.bludgers[0];
    Object.assign(b, { pos: { x: 22, y: 31, z: 2 }, vel: { x: -20, y: 0, z: 0 }, restLeft: 0, target: window.quidditch.me, retarget: 9 });
  });
  await wait(250);
  await shot('beater');
  check('the target of the swing is marked', (await page.locator('.mate').textContent()) === 'Target');
  await page.waitForFunction(() => {
    const { world, me } = window.quidditch;
    const p = world.riders[me].flight.pos;
    const b = world.bludgers[0].pos;
    return Math.hypot(b.x - p.x, b.y - p.y, b.z - p.z) < 6;
  }, null, { timeout: 4000 });
  await page.mouse.up();
  await page.waitForFunction(() => window.quidditch.world.riders.some((r) => r.team === 1 && r.stunLeft > 0), null, { timeout: 3000 }).catch(() => {});
  check('a timed hit knocks an opponent', await page.evaluate(() => window.quidditch.world.riders.some((r) => r.team === 1 && r.stunLeft > 0)));
  await shot('knock');
  await page.keyboard.press('Digit1');
  await wait(100);
  await page.keyboard.press('Digit2');
  await wait(100);
  check('2 switches to Beater', (await state()).role === 'beater');
};

const bludger = async ({ page, check, state, shot, takeOff, place, give, wait }) => {
  await takeOff();
  await place(0, 30, 0, 0);
  await give();
  const send = () => page.evaluate(() => {
    const g = window.quidditch;
    const p = g.world.riders[g.me].flight.pos;
    Object.assign(g.world.bludgers[0], { pos: { x: p.x + 28, y: p.y + 0.5, z: p.z + 3 }, vel: { x: -10, y: 0, z: 0 }, restLeft: 0, target: g.me, retarget: 9 });
  });
  await send();
  await wait(300);
  check('a warning shows when a Bludger is coming', /Bludger!/.test(await page.locator('.warning').textContent()));
  await shot('warning');
  await page.waitForFunction(() => window.quidditch.world.riders[window.quidditch.me].stunLeft > 0, null, { timeout: 4000 }).catch(() => {});
  await wait(120);
  await shot('stunned');
  const hit = await state();
  check('being hit drops the Quaffle and stuns', hit.stunLeft > 0 && hit.holder === null);
  await wait(1500);
  check('control comes back', (await state()).stunLeft === 0);
};

const seeker = async ({ page, check, state, shot, takeOff, place, wait, click }) => {
  await page.getByText('Seeker', { exact: true }).click();
  await takeOff();
  await place(0, 30, 0, 0);
  check('starts as a Seeker', (await state()).role === 'seeker');
  await page.keyboard.press('KeyX');
  await wait(80);
  check('X on a trackpad works as the right button (feint)', (await state()).act.feintLeft > 0);
  // Behind on points, so the catch must not win the match.
  await page.evaluate(() => {
    const { world: w } = window.quidditch;
    w.score = [0, 200];
    w.time = 400;
    Object.assign(w.snitch, { pos: { x: 14, y: 32, z: 2 }, vel: { x: 0, y: 0, z: 0 }, show: 'sighting', left: 99, shownAt: 400 });
    w.snitchPace = 0;
  });
  await wait(300);
  check('the Snitch cue and marker show', /Snitch is out/.test(await page.locator('.cue').textContent())
    && await page.evaluate(() => !document.querySelector('.ball.snitch').hidden));
  await shot('snitch');
  await page.evaluate(() => {
    const { world: w, me } = window.quidditch;
    const p = w.riders[me].flight.pos;
    w.snitch.pos = { x: p.x + 1.2, y: p.y, z: p.z };
  });
  await page.keyboard.press('KeyZ');
  await wait(100);
  check('Z on a trackpad works as the left button (catch)', await page.evaluate(() => window.quidditch.world.phase === 'over'));
  await page.getByRole('button', { name: 'Rematch' }).waitFor({ timeout: 6000 });
  const text = await page.locator('.panel').textContent();
  check('results show the losing catch', /You lose/.test(text) && /You caught the Snitch/.test(text) && /not enough to win/.test(text));
  check('the mouse is free on the results screen', await page.evaluate(() => document.pointerLockElement === null));
  await shot('results');
  await click('Rematch');
  await page.waitForFunction(() => window.quidditch.mode === 'playing', null, { timeout: 8000 });
  check('rematch starts a fresh match', await page.evaluate(() => {
    const { world: w } = window.quidditch;
    return w.phase === 'kickoff' && w.score[0] === 0 && w.score[1] === 0 && !w.result;
  }));
};

const guide = async ({ page, check, click, start, shot, wait }) => {
  await click('How to play: the four positions');
  const names = await page.locator('.roles h2').allTextContents();
  check('the start menu guide covers all four positions', ['Chaser', 'Beater', 'Keeper', 'Seeker'].every((n, i) => names[i].startsWith(n)));
  await shot('guide');
  await click('Back');
  await start();
  await page.evaluate(() => document.exitPointerLock());
  await wait(200);
  await click('How to play: the four positions');
  check('the pause menu has the guide too', await page.locator('.roles').isVisible());
  await click('Back');
  check('back returns to the pause menu', await page.getByRole('button', { name: 'Resume' }).isVisible());
};

const fouls = async ({ page, check, state, shot, takeOff, wait }) => {
  await page.locator('.panel').getByText('Full', { exact: true }).click();
  await takeOff();
  check('the foul setting reaches the match', await page.evaluate(() => window.quidditch.world.fouls === 'full'));
  // Leave two of our Chasers in the scoring area while a teammate has the Quaffle.
  await page.evaluate(() => {
    const g = window.quidditch;
    const w = g.world;
    const [a] = w.riders.filter((r) => r.team === 0 && r.role === 'chaser' && r.id !== g.me);
    a.flight.pos = { x: 115, y: 30, z: -12 };
    w.riders[g.me].flight.pos = { x: 112, y: 30, z: 12 };
    Object.assign(w.quaffle, { holder: a.id, lastTeam: 0, heldFor: 1 });
  });
  await wait(500);
  check('a warning comes before Stooging is called', /leave it/.test(await page.locator('.warning').textContent()));
  await page.waitForFunction(() => window.quidditch.world.phase === 'foul', null, { timeout: 4000 }).catch(() => {});
  await wait(100);
  check('the foul is named and explained', /Stooging!/.test(await page.locator('.banner').textContent())
    && /more than one attacking Chaser/.test(await page.locator('.warning').textContent()));
  await shot('foul');
  await page.waitForFunction(() => window.quidditch.world.phase === 'penalty', null, { timeout: 6000 }).catch(() => {});
  await wait(400);
  check('the other team gets the penalty', await page.evaluate(() => window.quidditch.world.penalty?.team === 1));
  await shot('penalty');
  check('sound is running, crowd included', await page.evaluate(() => {
    const { sound } = window.quidditch;
    return sound.running && sound.crowd.playing.size === 3 && sound.crowd.loops.murmur.gain.value > 0.1;
  }));
};

const practice = async ({ page, check, click, shot, wait }) => {
  for (const [role, goal] of [['Keeper', 5], ['Beater', 5], ['Seeker', 3], ['Chaser', 5]]) {
    await page.locator('.panel').getByText(role, { exact: true }).click();
    await click(`Practise as ${role}`);
    await page.waitForFunction(() => window.quidditch.mode === 'playing', null, { timeout: 8000 });
    await wait(500);
    const text = await page.locator('.objective').textContent();
    check(`${role} practice starts with its goal`, text.endsWith(`0 of ${goal}`), text);
    await shot(`practice-${role.toLowerCase()}`);
    if (role === 'Chaser') break;
    await page.evaluate(() => document.exitPointerLock());
    await wait(150);
    await click('Quit to start menu');
  }
  // Finish the Chaser drill to see the end screen.
  await page.evaluate(() => {
    const { world: w } = window.quidditch;
    w.practice.done = w.practice.goal - 1;
    const { centre } = w.pitch.hoops[4];
    Object.assign(w.quaffle, { holder: null, flight: 'shot', lastTeam: 0, pos: { x: centre.x - 2, y: centre.y, z: centre.z }, vel: { x: 45, y: 0, z: 0 } });
    w.riders.find((r) => r.team === 1 && r.role === 'keeper').flight.pos = { x: 60, y: 10, z: 30 };
  });
  await page.getByRole('button', { name: 'Practise again' }).waitFor({ timeout: 5000 });
  check('finishing a drill shows its result', /5 goals/.test(await page.locator('.panel').textContent()));
  await click('Back to start menu');
  check('and leads back to the menu', await page.getByRole('button', { name: 'Start match' }).isVisible());
};

/** A real match against live AI, left alone, to see that play flows. */
const match = async ({ page, check, note, start, shot, wait }) => {
  await start();
  await wait(800);
  await shot('kickoff');
  await wait(4200);
  await shot('play');
  // One Chaser may fairly carry the Quaffle for a while, so judge by whether riders and ball travel.
  const places = () => page.evaluate(() => window.quidditch.world.riders.map((r) => r.flight.pos).concat(window.quidditch.world.quaffle.pos));
  const before = await places();
  await wait(4000);
  const w = await page.evaluate(() => {
    const { world } = window.quidditch;
    return { phase: world.phase, changedAt: world.quaffle.changedAt, moving: world.riders.filter((r) => Math.hypot(r.flight.vel.x, r.flight.vel.z) > 3).length };
  });
  const after = await places();
  const travelled = after.map((p, i) => Math.hypot(p.x - before[i].x, p.y - before[i].y, p.z - before[i].z));
  check('AI riders play on around the player', travelled.at(-1) > 2 && travelled.filter((d) => d > 5).length >= 6 && w.moving >= 3, `${w.moving} moving`);
};

const frameRate = async ({ page, check, note, start }) => {
  await start();
  await page.keyboard.down('KeyW');
  const r = await page.evaluate(() => new Promise((done) => {
    const times = [];
    const tick = (t) => {
      times.push(t);
      if (t - times[0] < 4000) return requestAnimationFrame(tick);
      const gaps = times.slice(1).map((x, i) => x - times[i]).sort((a, b) => a - b);
      const renderer = window.quidditch.stage.renderer;
      done({
        fps: (gaps.length * 1000) / (times.at(-1) - times[0]), p99: gaps[Math.floor(gaps.length * 0.99)],
        calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, ratio: renderer.getPixelRatio(),
      });
    };
    requestAnimationFrame(tick);
  }));
  check('about 60 FPS or better', r.fps > 57, r.fps.toFixed(1));
  note(`99th percentile frame ${r.p99.toFixed(1)} ms, ${r.calls} draw calls, ${r.triangles} triangles, pixel ratio ${r.ratio}`);
};

try {
  // A few at a time: enough to be quick without starving the pages of frames.
  const queue = Object.entries({ flight, steering, moves, switching, pausing, settings, stadium, chaser, passing, keeper, beater, bludger, seeker, guide, fouls, practice, match });
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await scenario(...next);
  }));
  await scenario('frame rate', frameRate);
} finally {
  await browser.close();
  await new Promise((done) => server.httpServer.close(done));
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll browser checks passed');
process.exit(failed ? 1 : 0);
