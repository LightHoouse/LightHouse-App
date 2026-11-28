import test from 'node:test';
import assert from 'node:assert/strict';
import { inferActivatedTarget, matchStudentElement } from './dist/target-match.js';

test('inferActivatedTarget detects Rectangle activated from coarse Paint Window click', () => {
  const step = {
    event: 'click',
    target: { automationId: '', name: 'Untitled - Paint', controlType: 'Window' },
    capture: {
      details: { bboxNorm: [0, 0, 1, 1] },
      preState: {
        elements: [
          { automationId: 'Pencil', role: 'ListItem', name: 'Pencil', enabled: true, selected: true, checkedValue: null, expanded: null },
          { automationId: '', role: 'ListItem', name: 'Rectangle', enabled: true, selected: false, checkedValue: null, expanded: null },
        ],
      },
      postState: {
        elements: [
          { automationId: 'Pencil', role: 'ListItem', name: 'Pencil', enabled: true, selected: false, checkedValue: null, expanded: null },
          { automationId: '', role: 'ListItem', name: 'Rectangle', enabled: true, selected: true, checkedValue: null, expanded: null },
        ],
      },
    },
  };
  const inferred = inferActivatedTarget(step);
  assert.deepEqual(inferred, { automationId: '', name: 'Rectangle', controlType: 'ListItem' });
});

test('inferActivatedTarget ignores already-specific button clicks', () => {
  const step = {
    event: 'click',
    target: { automationId: 'SaveBtn', name: 'Save', controlType: 'Button' },
    capture: {
      details: { bboxNorm: [0.02, 0.02, 0.05, 0.04] },
      preState: { elements: [] },
      postState: { elements: [{ automationId: 'Other', role: 'Button', name: 'Other', selected: true }] },
    },
  };
  assert.equal(inferActivatedTarget(step), null);
});

test('matchStudentElement locates Rectangle on student live screen JSON regardless of window size', () => {
  const studentElements = [
    { automationId: '', role: 'Group', name: 'Shapes', enabled: true, boundsNorm: [0.3, 0.05, 0.2, 0.1] },
    { automationId: '', role: 'ListItem', name: 'Rectangle', enabled: true, selected: false, boundsNorm: [0.36, 0.07, 0.02, 0.03] },
  ];
  const matched = matchStudentElement(
    { automationId: '', name: 'Rectangle', controlType: 'ListItem' },
    studentElements,
    { x: 100, y: 50, width: 1000, height: 800 },
  );
  assert.ok(matched);
  assert.equal(matched.strategy, 'snapshot-role-name');
  assert.equal(Math.round(matched.bounds.x), 460);
  assert.equal(Math.round(matched.bounds.y), 106);
});
