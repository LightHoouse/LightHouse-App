// PowerShell: $env:LIGHTHOUSE_PROJECT_E2E='1'
// npx playwright test -g "Drawing projects"
import { test } from '@playwright/test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { localCrypto } from '../dist/local-crypto.js';
import { cursorTip } from '../dist/guide-geometry.js';
import { projects } from './drawing-projects.mjs';
import { installDesktop, recordingFor } from './project-desktop.mjs';

async function importLesson(owner, lesson) {
  const file = path.join(owner.profile, 'project.lighthouse');
  writeFileSync(file, JSON.stringify(lesson));
  await owner.application.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, file);
  const result = await owner.panel.evaluate(async () => {
    const api = window.lighthouse;
    const preview = await api.chooseImport();
    const state = await api.confirmImport();
    await api.hidePanel();
    return { count: preview.actions, uploaded: state.uploaded, error: state.recordError };
  });
  assert.deepEqual(result, { count: lesson.steps.length, uploaded: lesson.steps.length, error: '' });
}

async function replay(student, chat, project, lesson) {
  await student.application.evaluate((_, app) => globalThis.drawingDesktop.reset(app), project.app);
  await student.panel.evaluate(() => window.lighthouse.openChat());
  const first = await chat.evaluate(name => window.lighthouse.guide({ question: 'Pilih ' + name }), lesson.steps[0].target.name);
  assert.equal(first.resolved, true, first.reason || first.message);
  assert.equal(first.seq, 1);
  assert.equal(first.total, lesson.steps.length);
  for (let i = 0; i < lesson.steps.length; i++) {
    const tip = await chat.evaluate(async offset => {
      const deadline = performance.now() + 5000;
      while (performance.now() < deadline) {
        const { guidePoint, guideStatus } = await window.lighthouse.state();
        if (guidePoint && guideStatus === 'watching') return { x: guidePoint.x + offset.x, y: guidePoint.y + offset.y };
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw Error('No active guide. ' + document.querySelector('#messages').lastElementChild?.innerText);
    }, cursorTip);
    await student.application.evaluate((_, tip) => globalThis.drawingDesktop.perform(tip), tip);
  }
  await chat.waitForFunction(() => document.querySelector('#messages').lastElementChild?.textContent.startsWith('Done!'),
    null, { timeout: 6000 });
  await chat.evaluate(() => window.lighthouse.hideChat());
  const actual = await student.application.evaluate(() => {
    const { actions, objects } = globalThis.drawingDesktop;
    return { actions, objects };
  });
  assert.deepEqual(actual.actions, lesson.steps.map(step => [step.event, step.target.name, step.key || '']));
  assert.deepEqual(actual.objects, project.objects.map(({ text, ...shape }) => text ? { ...shape, typed: true } : shape));
}

async function checkClassroom(owner, backendUrl, token, lesson) {
  const deadline = Date.now() + 8000;
  let raw, finished;
  do {
    const response = await fetch(backendUrl + '/v1/classroom', { headers: { authorization: 'Bearer ' + token } });
    assert.equal(response.status, 200);
    raw = await response.json();
    finished = new Set(raw.acks.filter(a => a.interaction).map(a => a.stepId));
    if (finished.size === lesson.steps.length) break;
    await wait(100);
  } while (Date.now() < deadline);
  assert.equal(raw.recording.name, lesson.name);
  assert.equal(finished.size, lesson.steps.length);
  assert.ok(raw.acks.every(a => a.resolved && !a.blockedBy));
  const result = await owner.panel.evaluate(() => window.lighthouse.management());
  assert.equal(result.offline, false);
  assert.equal(result.classroom.steps.length, lesson.steps.length);
  assert.ok(result.classroom.steps.every(s => finished.has(s.stepId)));
  assert.equal(result.classroom.students[0].status, 'done');
  assert.equal(result.classroom.students[0].completed, lesson.steps.length);
  assert.equal(result.classroom.students[0].progress, 1);
}

export function registerProjectTests({ launch, backendUrl, nativeBridge }) {
  assert.equal(projects.length, 100);
  assert.equal(new Set(projects.map(p => p.name)).size, 100);
  // Compare the actual gestures after removing text, IDs and timestamps.
  const sequences = projects.map(project => JSON.stringify(recordingFor(project).steps.map(
    ({ event, target, motion, key }) => [event, target.name, motion, key],
  )));
  assert.equal(new Set(sequences).size, projects.length, 'Duplicate project workflow');
  for (const app of ['Figma', 'Paint']) assert.equal(projects.filter(p => p.app === app).length, 50);
  for (let start = 0; start < projects.length; start += 5) {
    const group = projects.slice(start, start + 5);
    const app = group[0].app;
    test('Drawing projects ' + app + ' ' + (start + 1) + '-' + (start + group.length), async ({}, testInfo) => {
      test.setTimeout(135000);
      assert.ok(!process.env.LIGHTHOUSE_E2E_URL && !process.env.LAB_AI_URL, 'Local test backend required');
      const owner = await launch();
      const results = [];
      let student;
      try {
        student = await launch();
        await student.application.evaluate(installDesktop);
        const created = await owner.panel.evaluate(() => window.lighthouse.create({ name: 'Assistant', groupName: 'Studio' }));
        const storage = localCrypto(owner.profile, nativeBridge());
        const { token } = JSON.parse(storage.decrypt(readFileSync(path.join(owner.profile, 'membership.enc'))));
        await student.panel.evaluate(code => window.lighthouse.join({ name: 'Student', code }), created.session.group.code);
        const chat = student.application.windows().find(page => page.url().endsWith('/chat.html'));
        // Shorten only the pause between observed gestures. Keep the renderer's actual auto-advance.
        await chat.evaluate(() => {
          const timer = window.setTimeout.bind(window);
          window.setTimeout = (fn, ms, ...args) => timer(fn, ms === 180 ? 10 : ms, ...args);
        });
        for (const project of group) {
          await test.step(project.name, async () => {
            const lesson = recordingFor(project);
            assert.ok(lesson.steps.length >= 20);
            await importLesson(owner, lesson);
            await replay(student, chat, project, lesson);
            await checkClassroom(owner, backendUrl, token, lesson);
            results.push({ app, name: project.name, steps: lesson.steps.length, objects: project.objects.length, passed: true });
            console.log(app, results.length, project.name, lesson.steps.length, 'actions passed');
          });
        }
        assert.equal(results.length, group.length);
      } finally {
        writeFileSync(testInfo.outputPath('projects.json'), JSON.stringify(results, null, 2));
        await owner.panel.evaluate(() => window.lighthouse.close()).catch(() => {});
        for (const client of [student, owner]) {
          const child = client?.application.process();
          if (child && child.exitCode === null) execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
        }
      }
    });
  }
}
