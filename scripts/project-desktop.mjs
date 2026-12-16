import { randomUUID } from 'node:crypto';

const menuTools = new Set(['Ellipse', 'Line', 'Rectangle']);

export function recordingFor(project) {
  const figma = project.app === 'Figma';
  const window = figma
    ? { process: 'msedge', title: 'Untitled – Figma - Microsoft Edge', url: 'https://www.figma.com' }
    : { process: 'mspaint', title: 'Untitled - Paint' };
  const canvas = figma
    ? { automationId: 'react-page', name: '', controlType: 'Group' }
    : { automationId: '', name: window.title, controlType: 'Window' };
  const steps = [];
  const createdAt = Date.now() - 90000;
  function add(event, target, extra = {}) {
    steps.push({ eventId: randomUUID(), event, window, timestamp: createdAt + steps.length * 700, target, ...extra });
  }
  function click(name, controlType = 'Button') {
    add('click', { name, controlType, automationId: '' });
  }
  let slot = 'Rectangle';
  let activeTool = '';
  for (const { tool, x, y, w, h } of project.objects) {
    if (figma && menuTools.has(tool) && slot !== tool) {
      click('Shape tools');
      click(tool, 'RadioButton');
      slot = tool;
    } else if (figma || activeTool !== tool) {
      click(tool);
    }
    activeTool = tool;
    const start = [x / 1000, y / 700];
    const end = [(x + w) / 1000, (y + h) / 700];
    const elements = [
      { name: figma ? 'Design' : 'Colour 1: Black', role: 'RadioButton', automationId: '',
        enabled: true, selected: true, checkedValue: null, expanded: null },
      { name: tool, role: 'Button', automationId: '', enabled: true, selected: null, checkedValue: true, expanded: null },
    ];
    add('dragDrop', canvas, {
      motion: { start, end, points: [start, end] },
      capture: {
        surface: 'uia', preState: { windowTitle: window.title, visibleNames: elements.map(e => e.name), elements, observedAt: createdAt },
        postState: null, details: { className: '', ancestors: [], supportedPatterns: [], enabled: true, bboxNorm: [0, 0, 1, 1], appVersion: '' },
        env: { os: 'Windows', dpi: 1, resolution: [1920, 1080], monitorCount: 1, locale: 'en-US' },
      },
    });
    if (tool === 'Text') {
      add('type', { name: '', automationId: 'layer-text', controlType: 'Edit' });
      add('keypress', canvas, { key: 'Escape', modifiers: [] });
    }
  }
  return { format: 'lighthouse-recording', version: 1, name: project.name, createdAt, steps };
}

// Runs inside the isolated student Electron process. Replace only the Windows
// bridge transport. The renderer, guide loop, cache, HTTP and storage run normally.
export function installDesktop({ screen }) {
  const childProcess = process.getBuiltinModule('child_process');
  const { PassThrough } = process.getBuiltinModule('stream');
  const { EventEmitter } = process.getBuiltinModule('events');
  const spawn = childProcess.spawn;
  const desktop = globalThis.drawingDesktop = {
    reset(app) {
      this.figma = app === 'Figma';
      this.window = this.figma
        ? { handle: '1', process: 'chrome', title: 'Student – Figma - Google Chrome' }
        : { handle: '2', process: 'mspaint', title: 'Untitled - Paint' };
      this.menu = false;
      this.slot = 'Rectangle';
      this.active = '';
      this.objects = [];
      this.actions = [];
      this.watcher = null;
    },
    controls() {
      const names = this.menu ? ['Rectangle', 'Line', 'Arrow', 'Ellipse', 'Polygon', 'Star']
        : this.figma ? ['Move', 'Frame', this.slot, 'Shape tools', 'Pen', 'Text']
        : ['Pencil', 'Fill', 'Eraser', 'Line', 'Oval', 'Rectangle', 'Triangle', 'Five-point star'];
      return names.map((name, i) => ({
        name, role: this.menu ? 'RadioButton' : 'Button', automationId: '', enabled: true,
        selected: null, expanded: name === 'Shape tools' ? this.menu : null, checkedValue: this.active === name,
        boundsNorm: this.menu ? [.36, .58 + i * .05, .13, .045]
          : [.25 + i * .055, this.figma ? .93 : .08, name === 'Shape tools' ? .008 : .032, .04],
      }));
    },
    answer([op, handle, encoded]) {
      if (op === 'foreground') return this.window;
      if (op === 'windows') return [this.window];
      const elements = this.controls();
      if (op === 'snapshot') return { elements, visibleNames: elements.map(e => e.name), windowTitle: this.window.title };
      const target = JSON.parse(Buffer.from(encoded, 'base64'));
      const windowBounds = { x: 20, y: 25, width: 1280, height: 800 };
      // Use snapshot matching for tools and the native viewport path for drawing.
      if (['Window', 'Group', 'Edit'].includes(target.controlType)) {
        const bounds = target.controlType === 'Window' ? windowBounds : { x: 160, y: 115, width: 1000, height: 600 };
        return { resolved: true, windowBounds, bounds, strategy: 'automationId' };
      }
      return { resolved: false, windowBounds };
    },
    perform(tip) {
      const { child, event, gesture, target } = this.watcher;
      const point = screen.dipToScreenPoint(tip);
      if (event === 'click') {
        const hit = this.controls().find(({ boundsNorm: [x, y, w, h] }) =>
          point.x >= 20 + x * 1280 && point.x < 20 + (x + w) * 1280 &&
          point.y >= 25 + y * 800 && point.y < 25 + (y + h) * 800);
        if (!hit || hit.name !== target.name) throw Error('Pointer missed ' + target.name + ' at ' + JSON.stringify(point));
        if (this.menu) this.slot = hit.name;
        this.menu = hit.name === 'Shape tools';
        this.active = hit.name;
      } else if (event === 'dragDrop') {
        if (!this.active || this.menu) throw Error('Drag without a selected tool');
        const [x, y] = gesture.start, [endX, endY] = gesture.end;
        this.objects.push({ tool: this.active, x: Math.round(x * 1000), y: Math.round(y * 700),
          w: Math.round((endX - x) * 1000), h: Math.round((endY - y) * 700) });
        if (this.figma && this.active !== 'Text') this.active = 'Move';
      } else if (event === 'type') {
        if (this.active !== 'Text') throw Error('Text tool inactive');
        this.objects.at(-1).typed = true;
      } else if (event === 'keypress' && gesture.key === 'Escape') {
        this.active = 'Move';
      } else throw Error('Unexpected event ' + event);
      this.actions.push([event, target.name, gesture.key]);
      this.watcher = null;
      child.stdout.write(JSON.stringify({ kind: event === 'click' ? 'target-clicked' : 'gesture-completed' }) + '\n');
    },
  };
  desktop.reset('Figma');
  childProcess.spawn = function (exe, args, options) {
    if (!String(exe).endsWith('LighthouseBridge.exe') || !['serve', 'watch', 'follow'].includes(args[0])) {
      return spawn.call(this, exe, args, options);
    }
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {
      if (desktop.watcher?.child === child) desktop.watcher = null;
      child.stdout.end();
      child.emit('exit', 0);
    };
    if (args[0] === 'serve') {
      child.stdin.on('data', data => child.stdout.write(JSON.stringify(desktop.answer(JSON.parse(data))) + '\n'));
    } else if (args[0] === 'watch') {
      desktop.watcher = { child, event: args[3], target: JSON.parse(Buffer.from(args[2], 'base64')),
        gesture: JSON.parse(Buffer.from(args[4], 'base64')) };
      setImmediate(() => child.stdout.write('{"kind":"ready"}\n'));
    }
    return child;
  };
  process.getBuiltinModule('module').syncBuiltinESMExports();
}
