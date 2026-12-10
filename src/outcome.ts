type Element={automationId:string;role:string;name:string;enabled:boolean;selected:boolean|null;checkedValue:boolean|null;expanded:boolean|null};
type State={elements:Element[]};
type Target={automationId?:string;name?:string;controlType?:string};
const identity=(e:Element)=>JSON.stringify([e.automationId,e.role,e.name]);
const values=(e:Element)=>JSON.stringify([e.enabled,e.selected,e.checkedValue,e.expanded]);
const meaningfulRoles=new Set(['Button','CheckBox','RadioButton','TabItem','MenuItem','SplitButton','Slider','ToolBar']);
/** Verify only observable recorded changes, never infer overall task completion. */
export function verifyOutcome(pre:State|null|undefined,post:State|null|undefined,live:State|null|undefined,target?:Target):'observed'|'not-observed'|'unverifiable'{
 if(!pre||!post||!live)return 'unverifiable';
 const before=new Map(pre.elements.map(e=>[identity(e),e]));
 const changes=post.elements.filter(e=>meaningfulRoles.has(e.role)&&(!before.has(identity(e))||values(before.get(identity(e))!)!==values(e)));
 if(!changes.length)return 'unverifiable';
 const current=new Map(live.elements.map(e=>[identity(e),e]));
 const targetChanges=target?changes.filter(e=>target.automationId?e.automationId===target.automationId:e.name===target.name&&e.role===target.controlType):[];
 const matches=(element:Element)=>current.has(identity(element))&&values(current.get(identity(element))!)===values(element);
 return (targetChanges.length?targetChanges.every(matches):changes.some(matches))?'observed':'not-observed';
}
