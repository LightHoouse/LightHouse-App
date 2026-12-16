import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  inferActivatedTarget,
  matchStudentElement,
  findPrerequisiteTab,
  buildStepInstruction,
  isMeaninglessCoarseClick,
  normalizeStepFlow,
  friendlyAppName,
  buildLaunchGuidance,
  browserPageMismatch,
} from '../dist/target-match.js';
import { placeChat, dockChatAway } from '../dist/chat-placement.js';
import { redactText, redactDeep } from '../dist/redact.js';
import { shouldCaptureStep, DEFAULT_CAPTURE_RULES } from '../dist/sync-store.js';

const results = [];
async function scenario(group, name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ id: results.length + 1, group, name, ok: true, ms: Date.now() - t0 });
  } catch (err) {
    results.push({ id: results.length + 1, group, name, ok: false, ms: Date.now() - t0, error: err?.message || String(err) });
  }
}

const figmaBaseElements = [
  { automationId: '', role: 'Button', name: 'File', enabled: true, selected: null, checkedValue: null, expanded: true, boundsNorm: [0.007, 0.182, 0.026, 0.053] },
  { automationId: '', role: 'Button', name: 'Agents', enabled: true, selected: null, checkedValue: null, expanded: false, boundsNorm: [0.007, 0.234, 0.026, 0.053] },
  { automationId: '', role: 'Button', name: 'Assets', enabled: true, selected: null, checkedValue: null, expanded: false, boundsNorm: [0.007, 0.285, 0.026, 0.053] },
  { automationId: '', role: 'Button', name: 'Tools', enabled: true, selected: null, checkedValue: null, expanded: false, boundsNorm: [0.007, 0.337, 0.026, 0.052] },
  { automationId: '', role: 'Button', name: 'Variables', enabled: true, selected: null, checkedValue: null, expanded: false, boundsNorm: [0.007, 0.403, 0.026, 0.053] },
  { automationId: 'tab:r1fh:-0-trigger', role: 'TabItem', name: 'Design', enabled: true, selected: true, checkedValue: null, expanded: null, boundsNorm: [0.766, 0.175, 0.025, 0.023] },
  { automationId: 'tab:r1fh:-1-trigger', role: 'TabItem', name: 'Prototype', enabled: true, selected: false, checkedValue: null, expanded: null, boundsNorm: [0.792, 0.175, 0.032, 0.023] },
  { automationId: '', role: 'Button', name: 'Solid color hex: 1E1E1E', enabled: true, selected: null, checkedValue: null, expanded: null, boundsNorm: [0.772, 0.251, 0.007, 0.014] },
  { automationId: '', role: 'Button', name: 'Solid color hex: D9D9D9', enabled: true, selected: null, checkedValue: null, expanded: null, boundsNorm: [0.852, 0.721, 0.009, 0.015] },
  { automationId: '', role: 'Button', name: 'Move', enabled: true, selected: null, checkedValue: true, expanded: null, boundsNorm: [0.369, 0.938, 0.015, 0.031] },
  { automationId: '', role: 'Button', name: 'Frame', enabled: true, selected: null, checkedValue: false, expanded: null, boundsNorm: [0.394, 0.938, 0.016, 0.031] },
  { automationId: '', role: 'Button', name: 'Ellipse', enabled: true, selected: null, checkedValue: false, expanded: null, boundsNorm: [0.421, 0.938, 0.015, 0.031] },
  { automationId: ':r2t:', role: 'Button', name: 'Shape tools', enabled: true, selected: null, checkedValue: null, expanded: false, boundsNorm: [0.436, 0.938, 0.008, 0.031] },
  { automationId: '', role: 'Button', name: 'Pen', enabled: true, selected: null, checkedValue: false, expanded: null, boundsNorm: [0.447, 0.938, 0.016, 0.031] },
  { automationId: '', role: 'Button', name: 'Text', enabled: true, selected: null, checkedValue: false, expanded: null, boundsNorm: [0.473, 0.938, 0.015, 0.031] },
  { automationId: ':r25:-illustration', role: 'RadioButton', name: 'Draw', enabled: true, selected: false, checkedValue: null, expanded: null, boundsNorm: [0.576, 0.940, 0.014, 0.026] },
  { automationId: ':r25:-design', role: 'RadioButton', name: 'Design', enabled: true, selected: true, checkedValue: null, expanded: null, boundsNorm: [0.590, 0.941, 0.013, 0.024] },
  { automationId: ':r25:-handoff', role: 'RadioButton', name: 'Dev Mode', enabled: true, selected: false, checkedValue: null, expanded: null, boundsNorm: [0.617, 0.940, 0.014, 0.026] },
];

// ===================== GROUP 1: 20 FIGMA RESOLUTION & SIBLING TOOL SCENARIOS =====================
const resolutions = [
  ['MacBook VM 1280x800', { x: 0, y: 0, width: 1280, height: 800 }],
  ['Laptop 1366x768', { x: 0, y: 0, width: 1366, height: 768 }],
  ['FHD 1920x1080', { x: 0, y: 0, width: 1920, height: 1080 }],
  ['2K 2560x1440', { x: 0, y: 0, width: 2560, height: 1440 }],
  ['Ultrawide 3440x1440', { x: 0, y: 0, width: 3440, height: 1440 }],
];
for (const [label, wb] of resolutions) {
  await scenario('Figma', `Shape tools resolves with foreign React ID on ${label}`, () => {
    const m = matchStudentElement({ automationId: ':r999:', name: 'Shape tools', controlType: 'Button' }, figmaBaseElements, wb);
    assert.ok(m && Math.round(m.bounds.x) === Math.round(0.436 * wb.width));
  });
}
for (const shape of ['Rectangle', 'Line', 'Arrow', 'Polygon', 'Star', 'Image/video']) {
  await scenario('Figma', `Sibling tool "${shape}" locks onto Shape slot when student shows Ellipse`, () => {
    const m = matchStudentElement({ automationId: '', name: shape, controlType: 'Button' }, figmaBaseElements, { x: 0, y: 0, width: 1920, height: 1080 });
    assert.ok(m && m.strategy === 'snapshot-tool-group');
  });
}
for (const [want, slot] of [['Hand tool', 'Move'], ['Scale', 'Move'], ['Section', 'Frame'], ['Slice', 'Frame'], ['Pencil', 'Pen']]) {
  await scenario('Figma', `Sibling tool "${want}" maps to "${slot}" toolbar slot`, () => {
    const m = matchStudentElement({ automationId: '', name: want, controlType: 'Button' }, figmaBaseElements, { x: 0, y: 0, width: 1920, height: 1080 });
    assert.ok(m && (m.strategy === 'snapshot-tool-group' || m.strategy === 'snapshot-name-partial'));
  });
}
for (const hex of ['17EB25', 'FF0000', '3380FF', 'FFFFFF']) {
  await scenario('Figma', `Color swatch "Solid color hex: ${hex}" picks Shape Fill (y=0.721) over Page Bg (y=0.251)`, () => {
    const m = matchStudentElement({ automationId: '', name: `Solid color hex: ${hex}`, controlType: 'Button' }, figmaBaseElements, { x: 0, y: 0, width: 1920, height: 1080 });
    assert.ok(m && m.strategy === 'snapshot-color-swatch' && Math.round(m.bounds.y) === Math.round(0.721 * 1080));
  });
}

// ===================== GROUP 2: 20 GENERIC PREREQUISITE TAB / PANEL MISMATCHES =====================
const wb1080 = { x: 0, y: 0, width: 1920, height: 1080 };
for (const wrongTab of ['Agents', 'Assets', 'Tools', 'Variables']) {
  await scenario('PrereqTab', `Figma student on "${wrongTab}" vs assistant on "File" -> detects File`, () => {
    const stu = figmaBaseElements.map((e) => e.name === 'File' ? { ...e, expanded: false } : e.name === wrongTab ? { ...e, expanded: true } : e);
    const p = findPrerequisiteTab({ event: 'click', target: { automationId: '', name: 'Layer 1', controlType: 'ListItem' }, capture: { details: { bboxNorm: [0.06, 0.25, 0.12, 0.03] }, preState: { elements: figmaBaseElements } } }, stu, wb1080);
    assert.ok(p && p.name === 'File');
  });
}
for (const asstTab of ['Agents', 'Assets', 'Tools', 'Variables']) {
  await scenario('PrereqTab', `Figma student on "File" vs assistant on "${asstTab}" -> detects ${asstTab}`, () => {
    const asst = figmaBaseElements.map((e) => e.name === 'File' ? { ...e, expanded: false } : e.name === asstTab ? { ...e, expanded: true } : e);
    const p = findPrerequisiteTab({ event: 'click', target: { automationId: '', name: 'MissingItem', controlType: 'Button' }, capture: { details: { bboxNorm: [0.06, 0.25, 0.12, 0.03] }, preState: { elements: asst } } }, figmaBaseElements, wb1080);
    assert.ok(p && p.name === asstTab);
  });
}
await scenario('PrereqTab', 'Figma student on Prototype tab vs assistant on Design tab -> detects Design', () => {
  const stu = figmaBaseElements.map((e) => e.role === 'TabItem' && e.name === 'Design' ? { ...e, selected: false } : e.role === 'TabItem' && e.name === 'Prototype' ? { ...e, selected: true } : e);
  const p = findPrerequisiteTab({ event: 'click', target: { automationId: '', name: 'Stroke', controlType: 'Button' }, capture: { details: { bboxNorm: [0.85, 0.55, 0.05, 0.03] }, preState: { elements: figmaBaseElements } } }, stu, wb1080);
  assert.ok(p && p.name === 'Design');
});
await scenario('PrereqTab', 'Figma student on Dev Mode vs assistant on Design mode -> detects Design', () => {
  const stu = figmaBaseElements.map((e) => e.role === 'RadioButton' && e.name === 'Design' ? { ...e, selected: false } : e.role === 'RadioButton' && e.name === 'Dev Mode' ? { ...e, selected: true } : e);
  const p = findPrerequisiteTab({ event: 'click', target: { automationId: '', name: 'Auto layout', controlType: 'Button' }, capture: { details: { bboxNorm: [0.85, 0.45, 0.05, 0.03] }, preState: { elements: figmaBaseElements } } }, stu, wb1080);
  assert.ok(p && p.name === 'Design');
});
for (const [appName, asstTab, stuTab, role, b1, b2, targetBbox] of [
  ['Word', 'Insert', 'Home', 'TabItem', [0.08, 0.04, 0.04, 0.03], [0.03, 0.04, 0.04, 0.03], [0.15, 0.09, 0.04, 0.04]],
  ['Word', 'Layout', 'Home', 'TabItem', [0.13, 0.04, 0.04, 0.03], [0.03, 0.04, 0.04, 0.03], [0.10, 0.09, 0.04, 0.04]],
  ['Excel', 'Data', 'Home', 'TabItem', [0.22, 0.04, 0.04, 0.03], [0.03, 0.04, 0.04, 0.03], [0.25, 0.09, 0.04, 0.04]],
  ['Excel', 'Formulas', 'Insert', 'TabItem', [0.18, 0.04, 0.05, 0.03], [0.08, 0.04, 0.04, 0.03], [0.20, 0.09, 0.04, 0.04]],
  ['PowerPoint', 'Transitions', 'Home', 'TabItem', [0.20, 0.04, 0.06, 0.03], [0.03, 0.04, 0.04, 0.03], [0.30, 0.09, 0.05, 0.04]],
  ['VS Code', 'Explorer', 'Search', 'TabItem', [0.01, 0.08, 0.025, 0.04], [0.01, 0.13, 0.025, 0.04], [0.08, 0.25, 0.10, 0.03]],
  ['VS Code', 'Source Control', 'Explorer', 'TabItem', [0.01, 0.18, 0.025, 0.04], [0.01, 0.08, 0.025, 0.04], [0.08, 0.25, 0.10, 0.03]],
  ['VS Code', 'Extensions', 'Explorer', 'TabItem', [0.01, 0.28, 0.025, 0.04], [0.01, 0.08, 0.025, 0.04], [0.08, 0.25, 0.10, 0.03]],
]) {
  await scenario('PrereqTab', `${appName}: student on "${stuTab}" vs assistant on "${asstTab}" -> detects ${asstTab}`, () => {
    const preEls = [
      { role, name: asstTab, selected: true, enabled: true, boundsNorm: b1 },
      { role, name: stuTab, selected: false, enabled: true, boundsNorm: b2 },
    ];
    const stuEls = [
      { role, name: asstTab, selected: false, enabled: true, boundsNorm: b1 },
      { role, name: stuTab, selected: true, enabled: true, boundsNorm: b2 },
    ];
    const p = findPrerequisiteTab({ event: 'click', target: { automationId: '', name: 'HiddenControl', controlType: 'Button' }, capture: { details: { bboxNorm: targetBbox }, preState: { elements: preEls } } }, stuEls, wb1080);
    assert.ok(p && p.name === asstTab);
  });
}
for (const ignored of ['Align left', 'Bold']) {
  await scenario('PrereqTab', `Ignores formatting toggle "${ignored}" (never false prerequisite)`, () => {
    const preEls = [{ role: 'RadioButton', name: ignored, selected: true, enabled: true, boundsNorm: [0.85, 0.90, 0.02, 0.03] }];
    const stuEls = [{ role: 'RadioButton', name: ignored, selected: false, enabled: true, boundsNorm: [0.85, 0.90, 0.02, 0.03] }];
    const p = findPrerequisiteTab({ event: 'click', target: { automationId: '', name: 'X', controlType: 'Button' }, capture: { details: { bboxNorm: [0.5, 0.5, 0.1, 0.1] }, preState: { elements: preEls } } }, stuEls, wb1080);
    assert.equal(p, null);
  });
}

// ===================== GROUP 3: 20 MS PAINT & FLOW NORMALIZATION SCENARIOS =====================
for (const tool of ['Rectangle', 'Rounded rectangle', 'Oval', 'Triangle', 'Right triangle', 'Polygon', 'Pencil', 'Fill with color', 'Text', 'Eraser']) {
  await scenario('Paint', `Coarse Paint click infers activated tool "${tool}"`, () => {
    const step = {
      event: 'click',
      pointNorm: [0.30, 0.10],
      window: { process: 'mspaint', title: 'Untitled - Paint' },
      target: { automationId: '', name: 'Untitled - Paint', controlType: 'Window' },
      capture: {
        details: { bboxNorm: [0, 0, 1, 1] },
        preState: { elements: [{ role: 'ListItem', name: tool, selected: false, boundsNorm: [0.28, 0.08, 0.04, 0.04] }] },
        postState: { elements: [{ role: 'ListItem', name: tool, selected: true, boundsNorm: [0.28, 0.08, 0.04, 0.04] }] },
      },
    };
    const inf = inferActivatedTarget(step);
    assert.ok(inf && inf.name === tool);
  });
}
await scenario('Paint', 'Empty preState returns null (no phantom Design/Move)', () => {
  const inf = inferActivatedTarget({
    event: 'click', pointNorm: [0.40, 0.95], target: { automationId: 'RootWebArea', name: '', controlType: 'Document' },
    capture: { details: { bboxNorm: [0, 0, 1, 1] }, preState: { elements: [] }, postState: { elements: figmaBaseElements } },
  });
  assert.equal(inf, null);
});
await scenario('Paint', 'Distant activated element (>0.08 from clickPt) rejected', () => {
  const inf = inferActivatedTarget({
    event: 'click', pointNorm: [0.50, 0.50], target: { automationId: '', name: 'Paint', controlType: 'Window' },
    capture: {
      details: { bboxNorm: [0, 0, 1, 1] },
      preState: { elements: [{ role: 'Button', name: 'Layers', selected: false, boundsNorm: [0.05, 0.20, 0.04, 0.04] }] },
      postState: { elements: [{ role: 'Button', name: 'Layers', selected: true, boundsNorm: [0.05, 0.20, 0.04, 0.04] }] },
    },
  });
  assert.equal(inf, null);
});
await scenario('Paint', 'Specific button click is not overridden by inferActivatedTarget', () => {
  const inf = inferActivatedTarget({
    event: 'click', target: { automationId: 'btn1', name: 'Save', controlType: 'Button' },
    capture: { details: { bboxNorm: [0.01, 0.01, 0.03, 0.03] }, preState: { elements: [] }, postState: { elements: [] } },
  });
  assert.equal(inf, null);
});
await scenario('Paint', 'buildStepInstruction produces clean English for dragDrop with Paint active tool', () => {
  const txt = buildStepInstruction({ event: 'dragDrop', window: { process: 'mspaint' }, target: { name: 'Untitled - Paint', controlType: 'Window' }, capture: { preState: { elements: [{ role: 'ListItem', name: 'Triangle', selected: true }] } } }, null, '');
  assert.match(txt, /Triangle/);
});
await scenario('Paint', 'buildStepInstruction ignores Design tab outside Paint', () => {
  const txt = buildStepInstruction({ event: 'dragDrop', window: { process: 'msedge' }, target: { name: '', controlType: 'Group' }, capture: { preState: { elements: [{ role: 'TabItem', name: 'Design', selected: true }] } } }, null, '');
  assert.doesNotMatch(txt, /Design/);
});
await scenario('Paint', 'isMeaninglessCoarseClick flags stray Window click without pointNorm', () => {
  assert.equal(isMeaninglessCoarseClick({ event: 'click', target: { name: 'Untitled - Paint', controlType: 'Window' } }, null), true);
  assert.equal(isMeaninglessCoarseClick({ event: 'click', pointNorm: [0.5, 0.5], target: { name: 'Untitled - Paint', controlType: 'Window' } }, null), false);
});
await scenario('Paint', 'normalizeStepFlow prunes undone Paint dragDrop (Ctrl+Z)', () => {
  const steps = [
    { seq: 1, event: 'dragDrop', window: { process: 'mspaint' }, target: { name: 'Canvas', controlType: 'Window' }, capture: { preState: { elements: [{ role: 'ListItem', name: 'Oval', selected: true }] } } },
    { seq: 2, event: 'keypress', key: 'Z', modifiers: ['Control'], window: { process: 'mspaint' }, target: { name: 'Paint', controlType: 'Window' } },
  ];
  const out = normalizeStepFlow(steps, 'mspaint');
  assert.equal(out.length, 0);
});
await scenario('Paint', 'normalizeStepFlow skips leading Windows Search launcher when already in Paint', () => {
  const steps = [
    { seq: 1, event: 'click', window: { process: 'SearchHost' }, target: { name: 'Paint', controlType: 'ListItem' } },
    { seq: 2, event: 'click', window: { process: 'mspaint' }, target: { name: 'Brush', controlType: 'Button' } },
  ];
  const out = normalizeStepFlow(steps, 'mspaint');
  assert.equal(out.length, 1);
  assert.equal(out[0].target.name, 'Brush');
});
await scenario('Paint', 'normalizeStepFlow coalesces 5 consecutive scrolls into 1', () => {
  const steps = Array.from({ length: 5 }, (_, i) => ({ seq: i + 1, event: 'scroll', direction: 'down', window: { process: 'msedge' }, target: { automationId: 'RootWebArea', name: '', controlType: 'Document' } }));
  assert.equal(normalizeStepFlow(steps, 'msedge').length, 1);
});
await scenario('Paint', 'normalizeStepFlow coalesces 4 consecutive type steps on Canvas into 1', () => {
  const steps = Array.from({ length: 4 }, (_, i) => ({ seq: i + 1, event: 'type', window: { process: 'msedge' }, target: { automationId: '__document__', name: 'Canvas', controlType: 'Document' } }));
  assert.equal(normalizeStepFlow(steps, 'msedge').length, 1);
});

// ===================== GROUP 4: 15 CHAT PLACEMENT & STICKY DOCKING SCENARIOS =====================
const area1080 = { x: 0, y: 0, width: 1920, height: 1040 };
const cardSize = { width: 350, height: 240 };
await scenario('Placement', 'Default dock stays bottom-right when helper is top-left', () => {
  const d = dockChatAway(area1080, cardSize, { x: 200, y: 200, width: 100, height: 100 }, 'bottom-right');
  assert.equal(d.corner, 'bottom-right');
  assert.ok(d.bounds.x > 1500 && d.bounds.y > 750);
});
await scenario('Placement', 'Default dock stays bottom-right when helper is center', () => {
  const d = dockChatAway(area1080, cardSize, { x: 800, y: 400, width: 150, height: 150 }, 'bottom-right');
  assert.equal(d.corner, 'bottom-right');
});
await scenario('Placement', 'Dock flips bottom-right -> bottom-left when helper enters bottom-right', () => {
  const d = dockChatAway(area1080, cardSize, { x: 1600, y: 800, width: 120, height: 120 }, 'bottom-right');
  assert.equal(d.corner, 'bottom-left');
  assert.ok(d.bounds.x < 50 && d.bounds.y > 750);
});
await scenario('Placement', 'Sticky bottom-left stays bottom-left when helper moves to center', () => {
  const d = dockChatAway(area1080, cardSize, { x: 800, y: 400, width: 150, height: 150 }, 'bottom-left');
  assert.equal(d.corner, 'bottom-left');
});
await scenario('Placement', 'Sticky bottom-left stays bottom-left when helper moves to top-right', () => {
  const d = dockChatAway(area1080, cardSize, { x: 1600, y: 100, width: 150, height: 150 }, 'bottom-left');
  assert.equal(d.corner, 'bottom-left');
});
await scenario('Placement', 'Sticky bottom-left flips back to bottom-right when helper enters bottom-left', () => {
  const d = dockChatAway(area1080, cardSize, { x: 60, y: 820, width: 140, height: 120 }, 'bottom-left');
  assert.equal(d.corner, 'bottom-right');
});
await scenario('Placement', 'Dock with undefined avoid stays in preferred corner (bottom-right)', () => {
  assert.equal(dockChatAway(area1080, cardSize, undefined, 'bottom-right').corner, 'bottom-right');
});
await scenario('Placement', 'Dock with undefined avoid stays in preferred corner (bottom-left)', () => {
  assert.equal(dockChatAway(area1080, cardSize, undefined, 'bottom-left').corner, 'bottom-left');
});
for (const [label, area] of [
  ['Negative left monitor', { x: -1920, y: 0, width: 1920, height: 1080 }],
  ['Negative top monitor', { x: 0, y: -1080, width: 1920, height: 1080 }],
  ['Small 800x600 screen', { x: 0, y: 0, width: 800, height: 600 }],
  ['Ultrawide 3440x1440', { x: 0, y: 0, width: 3440, height: 1440 }],
]) {
  await scenario('Placement', `dockChatAway stays inside bounds on ${label}`, () => {
    const d = dockChatAway(area, cardSize, { x: area.x + 100, y: area.y + 100, width: 80, height: 80 }, 'bottom-right');
    assert.ok(d.bounds.x >= area.x && d.bounds.y >= area.y);
    assert.ok(d.bounds.x + d.bounds.width <= area.x + area.width);
    assert.ok(d.bounds.y + d.bounds.height <= area.y + area.height);
  });
}
for (const [label, pt] of [
  ['Top-left corner', { x: 5, y: 5 }],
  ['Bottom-right corner', { x: 1915, y: 1035 }],
  ['Center pointer', { x: 960, y: 520 }],
]) {
  await scenario('Placement', `placeChat clamps cleanly for ${label}`, () => {
    const p = placeChat(pt, area1080, cardSize);
    assert.ok(p.bounds.x >= area1080.x && p.bounds.y >= area1080.y);
    assert.ok(p.bounds.x + p.bounds.width <= area1080.width && p.bounds.y + p.bounds.height <= area1080.height);
  });
}

// ===================== GROUP 5: 15 GUARDS, REDACTION & CAPTURE RULES SCENARIOS =====================
for (const [recTitle, recUrl, curTitle, expectMismatch] of [
  ['Untitled – Figma - Edge', 'https://www.figma.com', 'YouTube - Edge', true],
  ['Untitled – Figma - Edge', 'https://www.figma.com', 'Untitled – Figma - Chrome', false],
  ['Login App - Chrome', 'http://localhost:3000/login', 'New Tab - Brave', true],
  ['Login App - Chrome', 'http://localhost:3000/login', 'Login App - Microsoft Edge', false],
  ['Canva Design - Chrome', 'https://www.canva.com', 'Google Search - Edge', true],
]) {
  await scenario('Guards', `browserPageMismatch("${recTitle}" vs "${curTitle}") === ${expectMismatch}`, () => {
    assert.equal(browserPageMismatch({ title: recTitle, url: recUrl }, { title: curTitle }).mismatch, expectMismatch);
  });
}
for (const [proc, expected] of [
  ['mspaint', 'Paint'], ['code', 'VS Code'], ['msedge', 'Microsoft Edge'],
  ['chrome', 'Google Chrome'], ['notepad', 'Notepad'], ['figma', 'Figma'],
]) {
  await scenario('Guards', `friendlyAppName("${proc}") === "${expected}" & launch guidance mentions it`, () => {
    assert.equal(friendlyAppName(proc), expected);
    assert.ok(buildLaunchGuidance({ process: proc, title: expected }).includes(expected));
  });
}
await scenario('Privacy', 'redactText scrubs email addresses', () => {
  assert.doesNotMatch(redactText('Contact user@example.com now'), /user@example\.com/);
});
await scenario('Privacy', 'redactText scrubs Bearer tokens / JWTs', () => {
  assert.doesNotMatch(redactText('Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'), /eyJhbGci/);
});
await scenario('Privacy', 'redactDeep preserves UI labels while scrubbing nested secrets', () => {
  const out = redactDeep({ name: 'Shape tools', title: 'api_key=sk-1234567890abcdef1234567890' });
  assert.equal(out.name, 'Shape tools');
  assert.doesNotMatch(out.title, /sk-1234567890/);
});
await scenario('CaptureRules', 'shouldCaptureStep blocks distraction apps (Discord/WhatsApp) and allows Figma', () => {
  assert.equal(shouldCaptureStep({ window: { process: 'discord', title: 'Discord' } }, DEFAULT_CAPTURE_RULES), false);
  assert.equal(shouldCaptureStep({ window: { process: 'msedge', title: 'Untitled - Figma', url: 'https://www.figma.com' } }, DEFAULT_CAPTURE_RULES), true);
});

// ===================== GROUP 6: 10 LIVE PRODUCTION BACKEND + AI + MQTT SCENARIOS =====================
const BASE = 'https://lighthouse-be.yanzz.dev';
const apiCall = async (path, body, token) => {
  const res = await fetch(BASE + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};

await scenario('LiveProd', 'GET /health returns 200 with mongo=true & mqtt=true', async () => {
  const r = await apiCall('/health');
  assert.equal(r.status, 200);
  assert.equal(r.json.mongo, true);
  assert.equal(r.json.mqtt, true);
});

const grp = await apiCall('/v1/groups', { name: '100-E2E Asst', groupName: '100 Scenarios Prod', promptLimit: 2 });
assert.equal(grp.status, 201);
const aToken = grp.json.token, code = grp.json.group.code;
let sToken = '', memberId = '', recId = '';
try {
  await scenario('LiveProd', 'Upload Figma multi-step recording & reject typedText with 400', async () => {
    const rec = await apiCall('/v1/recordings', { name: '100-E2E Figma', process: 'msedge' }, aToken);
    assert.equal(rec.status, 201);
    recId = rec.json.recordingId;
    const baseStep = {
      window: { process: 'msedge', title: 'Untitled – Figma - Edge', url: 'https://www.figma.com' },
      timestamp: Date.now(),
      capture: {
        surface: 'uia',
        preState: { windowTitle: 'Untitled – Figma', visibleNames: figmaBaseElements.map((e) => e.name), elements: figmaBaseElements, observedAt: Date.now() },
        postState: { windowTitle: 'Untitled – Figma', visibleNames: figmaBaseElements.map((e) => e.name), elements: figmaBaseElements, observedAt: Date.now() },
        details: { className: 'Button', ancestors: [], supportedPatterns: [], enabled: true, bboxNorm: [0.436, 0.938, 0.008, 0.031], appVersion: '' },
        env: { os: 'Windows', dpi: 1, resolution: [1920, 1080], monitorCount: 1, locale: 'en-US' },
      },
    };
    for (const s of [
      { event: 'click', target: { automationId: '', name: 'Frame', controlType: 'Button' } },
      { event: 'click', target: { automationId: ':r2t:', name: 'Shape tools', controlType: 'Button' } },
      { event: 'click', target: { automationId: '', name: 'Polygon', controlType: 'RadioButton' } },
      { event: 'dragDrop', target: { automationId: 'react-page', name: '', controlType: 'Group' }, motion: { start: [0.3, 0.3], end: [0.5, 0.5], points: [[0.3, 0.3], [0.5, 0.5]] } },
      { event: 'click', target: { automationId: '', name: 'Text', controlType: 'Button' } },
    ]) {
      assert.equal((await apiCall(`/v1/recordings/${recId}/steps`, { eventId: crypto.randomUUID(), ...s, ...baseStep }, aToken)).status, 201);
    }
    // Privacy invariant: typedText MUST be rejected with 400
    const bad = await apiCall(`/v1/recordings/${recId}/steps`, { eventId: crypto.randomUUID(), event: 'type', typedText: 'secret123', target: { automationId: '', name: 'Canvas', controlType: 'Document' }, ...baseStep }, aToken);
    assert.equal(bad.status, 400);
    await apiCall(`/v1/recordings/${recId}/stop`, {}, aToken);
  });

  await scenario('LiveProd', 'Student join issues valid MQTT HS256 JWT grant', async () => {
    const devId = crypto.randomUUID();
    const stu = await apiCall('/v1/join', { name: 'Stu 100', code, device: { deviceId: devId, localIps: ['127.0.0.1'] } });
    assert.equal(stu.status, 201);
    assert.ok(stu.json.mqtt?.url && stu.json.mqtt?.token && stu.json.mqtt.token.split('.').length === 3);
    sToken = stu.json.token;
    memberId = stu.json.memberId;
    // Seamless rejoin with same deviceId
    const rejoin = await apiCall('/v1/join', { name: 'Stu 100', code, device: { deviceId: devId, localIps: ['127.0.0.1'] } });
    assert.equal(rejoin.status, 201);
    sToken = rejoin.json.token;
  });

  await scenario('LiveProd', 'Exam Lock blocks student with 423 and unlocks cleanly', async () => {
    assert.equal((await apiCall('/v1/group/settings', { askEnabled: false }, aToken)).status, 200);
    assert.equal((await apiCall('/v1/guide', { question: 'bantu aku', activeProcess: 'msedge' }, sToken)).status, 423);
    assert.equal((await apiCall('/v1/group/settings', { askEnabled: true }, aToken)).status, 200);
  });

  await scenario('LiveProd', 'AI Guide Q1: "dari awal asisten bikin apa?" selects Frame', async () => {
    const g = await apiCall('/v1/guide', { question: 'dari awal asisten bikin apa di figma?', activeProcess: 'msedge', visibleNames: figmaBaseElements.map((e) => e.name), visibleElements: figmaBaseElements }, sToken);
    assert.equal(g.status, 200);
    assert.equal(g.json.mode, 'guide');
    assert.equal(g.json.step?.target?.name, 'Frame');
  });

  await scenario('LiveProd', 'AI Guide Q2: "gimana bikin segitiga/polygon?" selects Shape tools or Polygon', async () => {
    const g = await apiCall('/v1/guide', { question: 'gimana cara pilih polygon atau segitiga di figma?', activeProcess: 'msedge', visibleNames: figmaBaseElements.map((e) => e.name), visibleElements: figmaBaseElements }, sToken);
    assert.equal(g.status, 200);
    assert.equal(g.json.mode, 'guide');
    assert.ok(['Shape tools', 'Polygon'].includes(g.json.step?.target?.name), `Got ${g.json.step?.target?.name}`);
  });

  await scenario('LiveProd', 'Prompt limit (2) enforces 429 on 3rd question, then override unlocks', async () => {
    const blocked = await apiCall('/v1/guide', { question: 'pertanyaan ke 3', activeProcess: 'msedge' }, sToken);
    assert.equal(blocked.status, 429);
    assert.equal((await apiCall(`/v1/group/students/${memberId}/prompt-limit`, { promptLimit: 10 }, aToken)).status, 200);
  });

  await scenario('LiveProd', 'AI Guide Q3 (after limit override): "tambahin teks" selects Text', async () => {
    const g = await apiCall('/v1/guide', { question: 'cara tambahin teks gimana?', activeProcess: 'msedge', visibleNames: figmaBaseElements.map((e) => e.name), visibleElements: figmaBaseElements }, sToken);
    assert.equal(g.status, 200);
    assert.equal(g.json.step?.target?.name, 'Text');
  });

  await scenario('LiveProd', 'Help desk toggle & classroom announcement succeed', async () => {
    assert.equal((await apiCall('/v1/help', { cancel: false }, sToken)).status, 200);
    assert.equal((await apiCall('/v1/classroom/announce', { text: 'Cek Shape tools ya' }, aToken)).status, 201);
  });

  await scenario('LiveProd', 'Vision /v1/vision/label-click returns 200 cleanly for assistant and 403 for student', async () => {
    const tinyJpg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';
    const asstRes = await apiCall('/v1/vision/label-click', { imageBase64: tinyJpg, process: 'msedge', windowTitle: 'Figma' }, aToken);
    assert.equal(asstRes.status, 200);
    const stuRes = await apiCall('/v1/vision/label-click', { imageBase64: tinyJpg, process: 'msedge', windowTitle: 'Figma' }, sToken);
    assert.equal(stuRes.status, 403);
  });
} finally {
  await apiCall('/v1/group/close', {}, aToken);
}

// Summary report
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok);
const byGroup = {};
for (const r of results) {
  byGroup[r.group] = byGroup[r.group] || { pass: 0, fail: 0 };
  if (r.ok) byGroup[r.group].pass++; else byGroup[r.group].fail++;
}
console.log(`\n================ 100-SCENARIO E2E REPORT ================`);
console.log(`TOTAL: ${passed} / ${results.length} PASSED (${failed.length} FAILED)`);
for (const [g, c] of Object.entries(byGroup)) {
  console.log(`  ${g.padEnd(14)}: ${c.pass} passed, ${c.fail} failed`);
}
if (failed.length) {
  console.log('\nFAILURES:');
  for (const f of failed) console.log(`  #${f.id} [${f.group}] ${f.name} -> ${f.error}`);
  process.exit(1);
}
