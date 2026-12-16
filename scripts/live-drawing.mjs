// Opt in with LIGHTHOUSE_LIVE_DRAWING=1 and run playwright test -g "Live drawing".
// Requires a blank, editable Untitled Figma page in Edge or a blank Untitled Paint
// canvas. This test moves the real pointer and leaves the drawing on the canvas.
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { cursorTip } from '../dist/guide-geometry.js';
import { recordingFor } from './project-desktop.mjs';

// Alternate regions to avoid the size label under the most recent selection.
const robot = [
  [400, 30, 200, 50], [300, 180, 400, 95], [470, 100, 60, 60],
  [330, 300, 340, 210], [220, 300, 80, 170], [700, 300, 80, 170],
  [365, 535, 90, 70], [545, 535, 90, 70], [305, 625, 150, 55], [545, 625, 150, 55],
].map(([x, y, w, h]) => ({ tool: 'Rectangle', x, y, w, h }));
const house = [
  ['Triangle', 180, 50, 500, 225], ['Rectangle', 220, 280, 420, 340],
  ['Oval', 775, 40, 130, 130], ['Rectangle', 270, 350, 85, 80],
  ['Line', 30, 640, 940, 0], ['Rectangle', 515, 350, 85, 80],
  ['Oval', 740, 250, 190, 210], ['Rectangle', 810, 480, 50, 140],
  ['Line', 433, 465, 0, 140], ['Rectangle', 375, 450, 120, 165],
].map(([tool, x, y, w, h]) => ({ tool, x, y, w, h }));

function run(exe, ...args) {
  return execFileSync(exe, args.map(String), { windowsHide: true, encoding: 'utf8', timeout: 15000 }).trim();
}

export function registerLiveTests({ launch, nativeBridge, fixture }) {
  for (const project of [
    { app: 'Figma', name: 'Robot', objects: robot, process: 'msedge', title: /^Untitled.*Figma/i },
    { app: 'Paint', name: 'Rumah', objects: house, process: 'mspaint', title: /^Untitled - Paint$/i },
  ]) {
    test('Live drawing ' + project.app + ' ' + project.name, async ({}, testInfo) => {
      test.setTimeout(240000);
      if (process.env.LIGHTHOUSE_E2E_URL || process.env.LAB_AI_URL) throw Error('Use local E2E services');
      const bridge = (...args) => JSON.parse(run(nativeBridge(), ...args));
      const requestedHandle = process.env.LIGHTHOUSE_DRAWING_HANDLE;
      const windows = bridge('windows').filter(w => w.process === project.process && project.title.test(w.title)
        && (!requestedHandle || String(w.handle) === requestedHandle));
      expect(windows).toHaveLength(1);
      const { handle } = windows[0];
      const drive = (...args) => run(fixture(), args[0], handle, ...args.slice(1));
      const lesson = recordingFor(project);
      expect(lesson.steps.length).toBeGreaterThanOrEqual(20);
      const canvas = lesson.steps.find(s => s.motion).target;
      drive('focus');
      const resolution = bridge('resolve', handle, Buffer.from(JSON.stringify(canvas)).toString('base64'));
      expect(resolution.resolved).toBe(true);
      const { bounds } = resolution;
      expect(bounds.width).toBeGreaterThan(1000);
      expect(bounds.height).toBeGreaterThan(600);
      // Fit the lesson inside the drawing area between the side panels and toolbar.
      for (const step of lesson.steps.filter(s => s.motion)) {
        const fit = ([x, y]) => [0.27 + x * 0.39, 0.30 + y * 0.48];
        const start = fit(step.motion.start), end = fit(step.motion.end);
        step.motion = { start, end, points: [start, end] };
      }
      const location = ([x, y]) => [Math.round(bounds.x + x * bounds.width), Math.round(bounds.y + y * bounds.height)];
      const [left, top] = location([0.26, 0.29]);
      const [right, bottom] = location([0.67, 0.79]);
      const width = right - left;
      const capture = () => execFileSync(fixture(), ['canvas', handle, left, top, width, bottom - top].map(String),
        { windowsHide: true, timeout: 15000 });
      const before = capture();
      expect(before.length).toBe(width * (bottom - top));
      expect(before.every(value => Math.abs(value - before[0]) <= 4), 'Expected a blank drawing area').toBe(true);
      const owner = await launch();
      let student;
      try {
        student = await launch();
        const created = await owner.panel.evaluate(() => window.lighthouse.create({ name: 'Instructor', groupName: 'Live drawing' }));
        const file = path.join(owner.profile, 'drawing.lighthouse');
        writeFileSync(file, JSON.stringify(lesson));
        await owner.application.evaluate(({ dialog }, filename) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
        }, file);
        await owner.panel.evaluate(() => window.lighthouse.importRecording());
        await owner.panel.evaluate(() => window.lighthouse.hidePanel());
        // Both clients share this monitor. Keep the instructor toolbar off the student's canvas.
        await owner.application.evaluate(({ BrowserWindow }) => {
          const toolbar = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/toolbar.html'));
          toolbar.hide();
        });
        await student.panel.evaluate(code => window.lighthouse.join({ name: 'Student', code }), created.session.group.code);
        const chat = student.application.windows().find(w => w.url().endsWith('/chat.html'));
        drive('focus');
        await student.panel.evaluate(() => window.lighthouse.openChat());
        await expect(chat.locator('#context')).toHaveText(project.process);
        await chat.locator('#question').fill('Pilih ' + lesson.steps[0].target.name);
        await chat.locator('#question').press('Enter');
        for (const [i, step] of lesson.steps.entries()) {
          const hint = chat.locator('.target-found').nth(i);
          await expect(hint).toContainText(step.motion ? 'drag' : 'Click the target', { timeout: 15000 });
          const state = await student.panel.evaluate(() => window.lighthouse.state());
          expect(state.guideStatus).toBe('watching');
          const snapshot = bridge('snapshot', handle);
          expect(snapshot.windowTitle).toMatch(project.title);
          if (step.motion) {
            const tool = lesson.steps[i - 1].target.name;
            expect(snapshot.elements.some(e => e.name === tool && (e.checkedValue || e.selected)), tool).toBe(true);
            try {
              drive('draw-stroke', ...location(step.motion.start), ...location(step.motion.end));
            } catch (error) {
              for (const client of [student, owner]) {
                console.log(await client.application.evaluate(({ BrowserWindow }) =>
                  BrowserWindow.getAllWindows().filter(w => w.isVisible()).map(w =>
                    [w.getNativeWindowHandle().readUInt32LE(), w.webContents.getURL().split('/').pop(), w.getBounds()])));
              }
              throw error;
            }
          } else {
            const point = await student.application.evaluate(({ screen }, tip) => screen.dipToScreenPoint(tip),
              { x: state.guidePoint.x + cursorTip.x, y: state.guidePoint.y + cursorTip.y });
            drive('click-control', point.x, point.y, step.target.name);
          }
          await expect(hint).toHaveText(step.motion ? 'Gesture observed' : 'Target clicked');
          console.log(project.app, i + 1, step.motion ? 'drag' : step.target.name);
        }
        await expect(chat.locator('.message.assistant').last()).toContainText('Done!');
        await expect.poll(() => owner.panel.evaluate(async () => {
          const { completed, progress, status } = (await window.lighthouse.management()).classroom.students[0];
          return { completed, progress, status };
        })).toEqual({ completed: lesson.steps.length, progress: 1, status: 'done' });
      } finally {
        await owner.panel.evaluate(() => window.lighthouse.close()).catch(() => {});
        for (const client of [student, owner]) {
          const child = client?.application.process();
          if (child && child.exitCode === null) run('taskkill', '/pid', child.pid, '/t', '/f');
        }
      }
      drive('focus');
      await wait(700);
      const after = capture();
      expect(after.length).toBe(before.length);
      const changedPixels = [];
      // A recorded mouse-up alone cannot prove the editor actually drew the shape.
      for (const [i, { motion }] of lesson.steps.filter(s => s.motion).entries()) {
        const [x, y] = location(motion.start), [endX, endY] = location(motion.end);
        let changed = 0;
        for (let row = y - 3; row <= endY + 3; row++) {
          for (let col = x - 3; col <= endX + 3; col++) {
            const offset = (row - top) * width + col - left;
            if (Math.abs(before[offset] - after[offset]) > 12) changed++;
          }
        }
        console.log(project.app, 'shape', i + 1, changed, 'changed pixels');
        expect(changed, 'No visible mark for shape ' + (i + 1)).toBeGreaterThan(30);
        changedPixels.push(changed);
      }
      writeFileSync(testInfo.outputPath('drawing.json'), JSON.stringify({
        app: project.app, name: project.name, completed: lesson.steps.length, changedPixels,
      }, null, 2));
    });
  }
}
