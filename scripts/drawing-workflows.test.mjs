import test from 'node:test';
import assert from 'node:assert/strict';
import { allProjects } from './extended-projects.mjs';
import { recordingFor } from './project-desktop.mjs';
import { normalizeStepFlow } from '../dist/target-match.js';

test('the 200 projects retain every action through normalization and keep labels local', () => {
  assert.equal(new Set(allProjects.map(p => p.name)).size, 200);
  for (let start = 0; start < 200; start += 50) {
    const batch = allProjects.slice(start, start + 50);
    assert.equal(batch.length, 50);
    assert(batch.every(p => p.app === (start % 100 ? 'Paint' : 'Figma')));
  }
  for (const project of allProjects) {
    const { steps } = recordingFor(project);
    const plan = normalizeStepFlow(steps, steps[0].window.process);
    assert.deepEqual(plan.map(s => s.eventId), steps.map(s => s.eventId), project.name);
    assert.equal(plan.filter(s => s.event === 'dragDrop').length, project.objects.length);
    assert.equal(plan.filter(s => s.event === 'type').length, project.objects.filter(o => o.text).length);
    assert(plan.every(s => !('typedText' in s) && !('text' in s)));
    for (const step of plan) {
      if (step.motion) assert(step.motion.points.flat().every(v => v >= 0 && v <= 1));
    }
  }
});
