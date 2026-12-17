// PowerShell: $env:LIGHTHOUSE_PROJECT_E2E='1'
// npx playwright test -g "Drawing projects"
import { test } from '@playwright/test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { localCrypto } from '../dist/local-crypto.js';
import { cursorTip } from '../dist/guide-geometry.js';
import { projects } from './drawing-projects.mjs';
import { installDesktop, recordingFor } from './project-desktop.mjs';
import { randomUUID } from 'node:crypto';
import { redactText } from '../dist/redact.js';

// This isolates guide sequencing, targeting and transport. Each checklist
// instruction is a labelled target, not an assertion about editor rendering.
function checklistRecording(p) {
  const window = p.app === 'Paint' ? { process: 'mspaint', title: 'Untitled - Paint' }
    : { process: 'chrome', title: 'Student – Figma - Google Chrome', url: 'https://www.figma.com' };
  const createdAt = Date.now() - 90000;
  const steps = p.steps.map((text, i) => ({
    eventId: randomUUID(), event: 'click', window, timestamp: createdAt + i * 700,
    target: { name: redactText(text), controlType: 'Button', automationId: '' }
  }));
  return { format: 'lighthouse-recording', version: 1, name: p.name, createdAt, steps };
}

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
  if (project.steps) await student.application.evaluate((_, labels) => {
    const controls = [...new Set(labels)].map((name, i) => ({
      name, role: 'Button', automationId: '', enabled: true, selected: null, checkedValue: null, expanded: null,
      boundsNorm: [.68 + (i % 3) * .1, .07 + Math.floor(i / 3) * .06, .08, .04],
    }));
    globalThis.drawingDesktop.controls = () => controls;
  }, lesson.steps.map(s => s.target.name));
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
  if (!project.steps) assert.deepEqual(actual.objects, project.objects.map(({ text, ...shape }) => text ? { ...shape, typed: true } : shape));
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
  const properties = process.env.LIGHTHOUSE_PROJECT_E2E === 'properties';
  const suite = properties ? JSON.parse(readFileSync('../demo/Lighthouse-201-300/skenario.json','utf8')).cases : projects;
  const lessonFor = properties ? checklistRecording : recordingFor;
  assert.equal(suite.length,100);
  if(properties)mkdirSync('../demo/class-qa',{recursive:true});
  assert.equal(new Set(suite.map(p => p.name)).size, 100);
  // Compare the actual gestures after removing text, IDs and timestamps.
  const sequences = suite.map(project => JSON.stringify(lessonFor(project).steps.map(
    ({ event, target, motion, key }) => [event, target.name, motion, key],
  )));
  assert.equal(new Set(sequences).size, suite.length, 'Duplicate project workflow');
  assert.equal(suite.filter(p => p.app === 'Figma').length, properties?80:50);
  assert.equal(suite.filter(p => p.app === 'Paint').length, properties?20:50);
  for (let start = 0; start < suite.length; start += 5) {
    const group = suite.slice(start, start + 5);
    const app = group[0].app;
    const title=properties ? 'Property checklist '+app+' '+group[0].id+'-'+group.at(-1).id
      : 'Drawing projects '+app+' '+(start+1)+'-'+(start+group.length);
    test(title, async ({}, testInfo) => {
      test.setTimeout(properties?240000:135000);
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
            const lesson = lessonFor(project);
            assert.ok(lesson.steps.length >= 20);
            await importLesson(owner, lesson);
            await replay(student, chat, project, lesson);
            await checkClassroom(owner, backendUrl, token, lesson);
            results.push({ id: project.id, app, name: project.name, steps: lesson.steps.length, objects: project.objects?.length, passed: true });
            if(properties)writeFileSync('../demo/class-qa/'+project.id+'.guide.json',JSON.stringify(results.at(-1)));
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
