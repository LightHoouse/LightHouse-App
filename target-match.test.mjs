import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inferActivatedTarget,
  matchStudentElement,
  findPrerequisiteTab,
  detectActiveTool,
  buildStepInstruction,
  isMeaninglessCoarseClick,
  normalizeStepFlow,
  friendlyAppName,
  buildLaunchGuidance,
  browserPageMismatch,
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

test('Paint text and shape tools take precedence over alignment and palette settings', () => {
  const tool = (name, role = 'Button') => ({ name, role, checkedValue: true });
  const drag = elements => ({
    event: 'dragDrop', window: { process: 'mspaint' }, target: { controlType: 'Window' },
    capture: { preState: { elements } },
  });
  assert.equal(detectActiveTool(drag([tool('Left align'), tool('Text')])), 'Text');
  assert.equal(detectActiveTool(drag([tool('Colour 1: Black', 'RadioButton'), tool('Oval')])), 'Oval');
  assert.equal(detectActiveTool(drag([tool('Left align')])), '');
});

test('a named Paint selection followed by a canvas drag is already a complete pair', () => {
  const window = { process: 'mspaint' };
  const select = { window, event: 'click', target: { name: 'Triangle', controlType: 'Button' } };
  const drag = {
    window, event: 'dragDrop', target: { name: 'Untitled - Paint', controlType: 'Window' },
    capture: { preState: { elements: [{ role: 'Button', name: 'Triangle', checkedValue: true }] } },
  };
  assert.deepEqual(normalizeStepFlow([select, drag]), [select, drag]);
});

test('the tip stays inside a narrow Figma dropdown on a small display', () => {
  const element = { role: 'Button', name: 'Shape tools', boundsNorm: [0.436, 0.938, 0.008, 0.031] };
  const match = matchStudentElement({ name: element.name, controlType: element.role }, [element],
    { x: 0, y: 0, width: 1280, height: 800 });
  assert.equal(Math.round(match.bounds.x + match.bounds.width / 2), Math.round(0.44 * 1280));
});

test('buildStepInstruction replaces coarse Paint Window wording with clear tool instructions', () => {
  assert.equal(
    buildStepInstruction(
      { event: 'click', target: { controlType: 'Window', name: 'Untitled - Paint' } },
      { automationId: '', name: 'Polygon', controlType: 'Button' },
      'Click Untitled - Paint.',
    ),
    'Select Polygon.',
  );
  assert.equal(
    buildStepInstruction(
      {
        event: 'dragDrop',
        window: { process: 'mspaint' },
        target: { controlType: 'Window', name: 'Untitled - Paint' },
        capture: { preState: { elements: [{ role: 'Button', name: 'Rectangle', selected: true }] } },
      },
      null,
      'Drag on Untitled - Paint.',
    ),
    'Drag on the canvas to draw Rectangle following the blue cursor.',
  );
  assert.equal(
    buildStepInstruction(
      { event: 'keypress', modifiers: ['Control'], key: 'Z', target: { controlType: 'Pane', name: '' } },
      null,
      'Use shortcut on scrollViewer.',
    ),
    'Press Control + Z.',
  );
  assert.equal(
    buildStepInstruction(
      { event: 'click', target: { controlType: 'Button', name: 'Save' } },
      null,
      '',
    ),
    'Click Save.',
  );
  assert.equal(
    buildStepInstruction(
      { event: 'scroll', direction: 'down', target: { controlType: 'Pane', name: '' } },
      null,
      '',
    ),
    'Scroll down following the blue cursor.',
  );
});

test('isMeaninglessCoarseClick flags stray Window clicks without pointNorm or activated tool', () => {
  const stray = { event: 'click', target: { controlType: 'Window', name: 'Untitled - Paint' } };
  assert.equal(isMeaninglessCoarseClick(stray, null), true);
  assert.equal(isMeaninglessCoarseClick(stray, { automationId: '', name: 'Rectangle', controlType: 'Button' }), false);
  assert.equal(isMeaninglessCoarseClick({ ...stray, pointNorm: [0.2, 0.3] }, null), false);
});

test('normalization keeps cross-app steps and deliberate Undo actions',()=>{
  const steps=[
    {event:'click',window:{process:'chrome'},target:{controlType:'Button',name:'Open'}},
    {event:'dragDrop',window:{process:'code'},target:{controlType:'Pane'},capture:{preState:{elements:[{role:'TabItem',name:'Editor',selected:true}]}}},
    {event:'click',window:{process:'code'},target:{controlType:'Button',name:'Save'}},
    {event:'keypress',key:'Z',modifiers:['Control'],window:{process:'code'},target:{controlType:'Edit'}},
  ];
  assert.deepEqual(normalizeStepFlow(steps,'chrome'),steps);
  assert.equal(buildStepInstruction(steps[1],null,''),'Drag on the workspace following the blue cursor.');
});

test('normalizeStepFlow reproduces exact 4 Paint shapes (Rectangle, Rounded rectangle, Triangle, Right triangle) and prunes undone Polygon', () => {
  const mkState = (tool) => ({ elements: [{ automationId: '', role: 'Button', name: tool, enabled: true, selected: true }] });
  const win = { process: 'mspaint', title: 'Untitled - Paint' };
  const target = { automationId: '', name: 'Untitled - Paint', controlType: 'Window' };
  const raw = [
    { seq: 1, event: 'type', window: { process: 'SearchHost' }, target: { automationId: 'SearchTextBox', name: '', controlType: 'Edit' } },
    { seq: 3, event: 'click', window: win, target, capture: { preState: mkState('Brushes'), postState: mkState('Rectangle') } },
    { seq: 4, event: 'dragDrop', window: win, target, motion: { start: [0.28, 0.39], end: [0.37, 0.54] }, capture: { preState: mkState('Rectangle'), postState: mkState('Rounded rectangle') } },
    { seq: 5, event: 'click', window: win, target, capture: { preState: mkState('Rounded rectangle'), postState: mkState('Polygon') } },
    { seq: 6, event: 'dragDrop', window: win, target, motion: { start: [0.42, 0.39], end: [0.50, 0.53] }, capture: { preState: mkState('Rounded rectangle'), postState: mkState('Rounded rectangle') } },
    { seq: 7, event: 'click', window: win, target, capture: { preState: mkState('Polygon'), postState: mkState('Polygon') } },
    { seq: 8, event: 'dragDrop', window: win, target, motion: { start: [0.56, 0.36], end: [0.67, 0.49] }, capture: { preState: mkState('Polygon'), postState: mkState('Polygon') } },
    { seq: 9, event: 'doubleClick', window: win, target, capture: { preState: mkState('Polygon'), postState: mkState('Polygon') } },
    { seq: 10, event: 'click', window: win, target, capture: { preState: mkState('Triangle'), postState: mkState('Triangle') } },
    { seq: 11, event: 'keypress', window: win, target: { automationId: 'scrollViewer', name: '', controlType: 'Pane' }, key: 'Z', modifiers: ['Control'], capture: { preState: mkState('Triangle'), postState: mkState('Triangle') } },
    { seq: 12, event: 'dragDrop', window: win, target, motion: { start: [0.56, 0.34], end: [0.66, 0.50] }, capture: { preState: mkState('Triangle'), postState: mkState('Right triangle') } },
    { seq: 13, event: 'click', window: win, target, capture: { preState: mkState('Triangle'), postState: mkState('Right triangle') } },
    { seq: 14, event: 'doubleClick', window: win, target, capture: { preState: mkState('Triangle'), postState: mkState('Right triangle') } },
    { seq: 15, event: 'dragDrop', window: win, target, motion: { start: [0.28, 0.58], end: [0.38, 0.70] }, capture: { preState: mkState('Right triangle'), postState: mkState('Right triangle') } },
  ];
  const plan = normalizeStepFlow(raw, 'mspaint');
  const summary = plan.map(s => s._forcedTool ? `select:${s._forcedTool}` : `${s.event}:${s.capture.preState.elements[0].name}`);
  assert.deepEqual(summary, [
    'select:Rectangle',
    'dragDrop:Rectangle',
    'select:Rounded rectangle',
    'dragDrop:Rounded rectangle',
    'select:Triangle',
    'dragDrop:Triangle',
    'select:Right triangle',
    'dragDrop:Right triangle',
  ]);
});

test('friendlyAppName, buildLaunchGuidance, and browserPageMismatch handle unopened apps and wrong tabs', () => {
  assert.equal(friendlyAppName('mspaint'), 'Paint');
  assert.equal(friendlyAppName('Code.exe'), 'VS Code');
  assert.match(buildLaunchGuidance({ process: 'mspaint', title: 'Untitled - Paint' }), /Paint is not open yet.*Alt\+L/);
  assert.match(buildLaunchGuidance({ process: 'chrome', title: 'Login - Google Chrome', url: 'http://localhost:3000/login' }), /localhost:3000\/login/);
  assert.equal(
    browserPageMismatch({ title: 'Login App - Google Chrome', url: 'http://localhost:3000/login' }, { title: 'New Tab - Brave' }).mismatch,
    true,
  );
  assert.equal(
    browserPageMismatch({ title: 'Login App - Google Chrome' }, { title: 'Login App - Microsoft Edge' }).mismatch,
    false,
  );
});

test('inferActivatedTarget rejects distant sidebar side-effects and normalizeStepFlow coalesces repeated scrolls', () => {
  const figmaClick = {
    event: 'click',
    pointNorm: [0.55, 0.50],
    target: { automationId: 'react-page', name: '', controlType: 'Group' },
    capture: {
      details: { bboxNorm: [0, 0, 1, 1] },
      preState: { elements: [] },
      postState: {
        elements: [
          { automationId: '', role: 'CheckBox', name: 'Toggle visibility', checkedValue: true, boundsNorm: [0.05, 0.25, 0.02, 0.02] },
          { automationId: '', role: 'ListItem', name: 'Hi', selected: true, boundsNorm: [0.05, 0.25, 0.1, 0.03] },
        ],
      },
    },
  };
  assert.equal(inferActivatedTarget(figmaClick), null);

  const scrolls = [
    { seq: 1, event: 'scroll', direction: 'down', window: { process: 'Figma' }, target: { automationId: 'RootWebArea', name: '', controlType: 'Document' } },
    { seq: 2, event: 'scroll', direction: 'down', window: { process: 'Figma' }, target: { automationId: 'RootWebArea', name: '', controlType: 'Document' } },
    { seq: 3, event: 'scroll', direction: 'up', window: { process: 'Figma' }, target: { automationId: 'RootWebArea', name: '', controlType: 'Document' } },
    { seq: 4, event: 'scroll', direction: 'up', window: { process: 'Figma' }, target: { automationId: 'RootWebArea', name: '', controlType: 'Document' } },
  ];
  const plan = normalizeStepFlow(scrolls, 'Figma');
  assert.deepEqual(plan.map(s => s.direction), ['down', 'up']);
});

test('matchStudentElement maps Figma sibling tool slot (Ellipse -> Rectangle) to exact button bounds', () => {
  const win = { x: 0, y: 0, width: 1920, height: 1080 };
  const elements = [
    { role: 'Button', name: 'Move', enabled: true, boundsNorm: [0.40, 0.91, 0.02, 0.03] },
    { role: 'Button', name: 'Frame', enabled: true, boundsNorm: [0.425, 0.91, 0.02, 0.03] },
    { role: 'Button', name: 'Rectangle', enabled: true, boundsNorm: [0.45, 0.91, 0.02, 0.03] },
  ];
  const matched = matchStudentElement({ automationId: '', name: 'Ellipse', controlType: 'Button' }, elements, win);
  assert.ok(matched);
  assert.equal(matched.strategy, 'snapshot-tool-group');
  assert.equal(Math.round(matched.bounds.x), Math.round(0.45 * 1920));
});

test('findPrerequisiteTab detects mismatched active tab generically (Figma Agents vs File, Word Home vs Insert) and coalesces consecutive type steps', () => {
  const win = { x: 0, y: 0, width: 1920, height: 1080 };
  // Assistant was on "File" tab and clicked a layer on the left panel
  const step = {
    event: 'click',
    target: { automationId: '', name: 'Frame 1', controlType: 'ListItem' },
    capture: {
      details: { bboxNorm: [0.06, 0.25, 0.12, 0.03] },
      preState: {
        elements: [
          { role: 'TabItem', name: 'File', selected: true, boundsNorm: [0.01, 0.08, 0.03, 0.05] },
          { role: 'TabItem', name: 'Agents', selected: false, boundsNorm: [0.01, 0.14, 0.03, 0.05] },
          { role: 'RadioButton', name: 'Align left', selected: true, boundsNorm: [0.85, 0.90, 0.02, 0.03] },
        ],
      },
    },
  };
  // Student is currently on "Agents" tab (Figma uses expanded=true/false on left sidebar Buttons!)
  const studentEls = [
    { role: 'Button', name: 'File', expanded: false, enabled: true, boundsNorm: [0.007, 0.182, 0.026, 0.053] },
    { role: 'Button', name: 'Agents', expanded: true, enabled: true, boundsNorm: [0.007, 0.234, 0.026, 0.053] },
  ];
  const stepExpanded = {
    ...step,
    capture: {
      ...step.capture,
      preState: {
        elements: [
          { role: 'Button', name: 'File', expanded: true, boundsNorm: [0.007, 0.182, 0.026, 0.053] },
          { role: 'Button', name: 'Agents', expanded: false, boundsNorm: [0.007, 0.234, 0.026, 0.053] },
        ],
      },
    },
  };
  const prereq = findPrerequisiteTab(stepExpanded, studentEls, win);
  assert.ok(prereq);
  assert.equal(prereq.name, 'File');

  // Consecutive type steps on same target coalesce into 1
  const types = [
    { seq: 12, event: 'type', window: { process: 'msedge' }, target: { automationId: '__document__', name: 'Canvas', controlType: 'Document' } },
    { seq: 13, event: 'type', window: { process: 'msedge' }, target: { automationId: '__document__', name: 'Canvas', controlType: 'Document' } },
    { seq: 14, event: 'type', window: { process: 'msedge' }, target: { automationId: '__document__', name: 'Canvas', controlType: 'Document' } },
  ];
  const plan = normalizeStepFlow(types, 'msedge');
  assert.equal(plan.length, 1);
});

test('inferActivatedTarget returns null when preState is empty (no phantom Design tab) and matches Solid color hex prefix', () => {
  const stepNoPre = {
    event: 'click',
    pointNorm: [0.398, 0.963],
    target: { automationId: 'RootWebArea', name: '', controlType: 'Document' },
    capture: {
      details: { bboxNorm: [0.007, 0.094, 0.986, 0.895] },
      preState: { elements: [] },
      postState: {
        elements: [
          { role: 'RadioButton', name: 'Design', selected: true, boundsNorm: [0.42, 0.93, 0.02, 0.03] },
          { role: 'Button', name: 'Move', checkedValue: true, boundsNorm: [0.35, 0.93, 0.02, 0.03] },
        ],
      },
    },
  };
  assert.equal(inferActivatedTarget(stepNoPre), null);

  const win = { x: 0, y: 0, width: 1920, height: 1080 };
  const swatch = matchStudentElement(
    { automationId: '', name: 'Solid color hex: B41F1F', controlType: 'Button' },
    [
      { role: 'Button', name: 'Solid color hex: 1E1E1E', enabled: true, boundsNorm: [0.77, 0.25, 0.01, 0.02] },
      { role: 'Button', name: 'Solid color hex: D9D9D9', enabled: true, boundsNorm: [0.85, 0.72, 0.01, 0.02] },
      { role: 'ComboBox', name: 'Color', enabled: true, boundsNorm: [0.86, 0.71, 0.05, 0.03] },
    ],
    win,
  );
  assert.ok(swatch);
  assert.equal(swatch.strategy, 'snapshot-color-swatch');
  assert.equal(swatch.matchedName, 'Solid color hex: D9D9D9');
  assert.equal(
    matchStudentElement(
      { automationId: '', name: 'Solid color hex: B41F1F', controlType: 'Button' },
      [{ role: 'ComboBox', name: 'Color', enabled: true, boundsNorm: [0.86, 0.71, 0.05, 0.03] }],
      win,
    ),
    null,
  );
});

test('Figma Polygon/Triangle slot exposes matchedName and detectActiveTool ignores Design tab outside Paint', () => {
  const win = { x: 0, y: 0, width: 1920, height: 1080 };
  const elements = [{ role: 'Button', name: 'Rectangle', enabled: true, boundsNorm: [0.45, 0.91, 0.02, 0.03] }];
  const poly = matchStudentElement({ automationId: '', name: 'Polygon', controlType: 'MenuItem' }, elements, win);
  assert.equal(poly?.strategy, 'snapshot-tool-group');
  assert.equal(poly?.matchedName, 'Rectangle');
  const tri = matchStudentElement({ automationId: '', name: 'Triangle', controlType: 'Button' }, elements, win);
  assert.equal(tri?.strategy, 'snapshot-tool-group');
  assert.equal(
    detectActiveTool({
      window: { process: 'chrome' },
      capture: { preState: { elements: [{ role: 'TabItem', name: 'Design', selected: true }, { role: 'Button', name: 'Polygon', checkedValue: true }] } },
    }),
    'Polygon',
  );
  assert.equal(
    detectActiveTool({
      window: { process: 'chrome' },
      capture: { preState: { elements: [{ role: 'TabItem', name: 'Design', selected: true }, { role: 'Button', name: 'Move', checkedValue: true }] } },
    }),
    '',
  );
});



test('duplicate Figma controls require a unique recorded position in either UIA order', () => {
  const target = { name: 'Color', controlType: 'ComboBox', automationId: '' };
  const win = { x: 13, y: 60, width: 1734, height: 869 };
  const rows = [0.734, 0.889, 0.918].map(y => ({
    role: 'ComboBox', name: 'Color', enabled: true, boundsNorm: [0.78, y, 0.155, 0.023],
  }));
  for (const elements of [rows, [...rows].reverse()]) {
    for (const row of rows) {
      assert.deepEqual(matchStudentElement(target, elements, win, row.boundsNorm)?.bboxNorm, row.boundsNorm);
    }
    assert.equal(matchStudentElement(target, elements, win), null);
    assert.equal(matchStudentElement(target, elements, win, [0.78, 0.5, 0.155, 0.023]), null);
    assert.equal(matchStudentElement(target, [...elements, rows[0]], win, rows[0].boundsNorm), null);
  }
});
