import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inferActivatedTarget,
  matchStudentElement,
  buildStepInstruction,
  isMeaninglessCoarseClick,
} from './dist/target-match.js';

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

test('buildStepInstruction replaces coarse Paint Window wording with clear tool instructions', () => {
  assert.equal(
    buildStepInstruction(
      { event: 'click', target: { controlType: 'Window', name: 'Untitled - Paint' } },
      { automationId: '', name: 'Polygon', controlType: 'Button' },
      'Klik Untitled - Paint.',
    ),
    'Pilih Polygon.',
  );
  assert.equal(
    buildStepInstruction(
      {
        event: 'dragDrop',
        target: { controlType: 'Window', name: 'Untitled - Paint' },
        capture: { preState: { elements: [{ role: 'Button', name: 'Rectangle', selected: true }] } },
      },
      null,
      'Drag pada Untitled - Paint.',
    ),
    'Tarik di kanvas untuk menggambar Rectangle mengikuti arah kursor biru.',
  );
  assert.equal(
    buildStepInstruction(
      { event: 'keypress', modifiers: ['Control'], key: 'Z', target: { controlType: 'Pane', name: '' } },
      null,
      'Gunakan shortcut pada scrollViewer.',
    ),
    'Tekan Control + Z.',
  );
});

test('isMeaninglessCoarseClick flags stray Window clicks without pointNorm or activated tool', () => {
  const stray = { event: 'click', target: { controlType: 'Window', name: 'Untitled - Paint' } };
  assert.equal(isMeaninglessCoarseClick(stray, null), true);
  assert.equal(isMeaninglessCoarseClick(stray, { automationId: '', name: 'Rectangle', controlType: 'Button' }), false);
  assert.equal(isMeaninglessCoarseClick({ ...stray, pointNorm: [0.2, 0.3] }, null), false);
});

