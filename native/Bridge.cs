using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

class Bridge {
  // Hook callbacks must never wait for a UI Automation provider. A separate
  // STA consumes these queues while the hook thread keeps pumping messages.
  class InputQueue<T> {
    readonly Queue<T> queue=new Queue<T>();
    public int Count {get {lock(queue)return queue.Count;}}
    public void Enqueue(T item){lock(queue)queue.Enqueue(item);}
    public T Dequeue(){lock(queue)return queue.Dequeue();}
  }
  static JavaScriptSerializer Json = new JavaScriptSerializer();
  delegate bool EnumProc(IntPtr h, IntPtr p);
  delegate IntPtr HookProc(int code, IntPtr message, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] struct Point {public int x,y;}
  [StructLayout(LayoutKind.Sequential)] struct MouseData {public Point point;public uint mouseData,flags,time;public UIntPtr extra;}
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls,string title);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int nCmdShow);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] struct Rect {public int left,top,right,bottom;}
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect r);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach,uint idAttachTo,bool fAttach);
  [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int dwProcessId);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id,HookProc cb,IntPtr module,uint thread);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h,int code,IntPtr m,IntPtr data);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  static IntPtr Window,Hook,KeyboardHook;
  static HookProc RecordKeyCallback=OnRecordKey;
  static InputQueue<IntPtr> TypedPending=new InputQueue<IntPtr>();
  static HookProc Callback=OnMouse;
  static HookProc KeyCallback=OnKey;
  static bool ShortcutDown,ScrollUpDown,ScrollDownDown;
  static InputQueue<Tuple<int,MouseData,IntPtr>> Pending=new InputQueue<Tuple<int,MouseData,IntPtr>>();
  static Tuple<int,MouseData,IntPtr> Pressed;
  static bool MouseHeld;
  static long LastMove;
  static List<Point> Stroke=new List<Point>();
  static InputQueue<Tuple<IntPtr,string,string[]>> Shortcuts=new InputQueue<Tuple<IntPtr,string,string[]>>();
  static string[] Modifiers(){var list=new List<string>();if((GetAsyncKeyState(17)&0x8000)!=0)list.Add("Control");if((GetAsyncKeyState(16)&0x8000)!=0)list.Add("Shift");if((GetAsyncKeyState(18)&0x8000)!=0)list.Add("Alt");if((GetAsyncKeyState(32)&0x8000)!=0)list.Add("Space");return list.ToArray();}
  static bool RecordAll;
  static bool HasDisplayBounds;
  static int DisplayX,DisplayY,DisplayW,DisplayH;
  static bool InSelectedDisplay(Point p){return !HasDisplayBounds||(p.x>=DisplayX&&p.x<DisplayX+DisplayW&&p.y>=DisplayY&&p.y<DisplayY+DisplayH);}
  static bool WindowInSelectedDisplay(IntPtr h){if(!HasDisplayBounds)return true;Rect r;if(!GetWindowRect(h,out r))return false;int cx=(r.left+r.right)/2,cy=(r.top+r.bottom)/2;return cx>=DisplayX&&cx<DisplayX+DisplayW&&cy>=DisplayY&&cy<DisplayY+DisplayH;}
  static volatile bool StopRequested;
  static Dictionary<long,Dictionary<string,object>> Prior=new Dictionary<long,Dictionary<string,object>>();
  static List<Tuple<long,IntPtr,Dictionary<string,object>>> Enrich=new List<Tuple<long,IntPtr,Dictionary<string,object>>>();
  static bool IsBrowserProcess(string proc){
    string p=(proc??"").ToLowerInvariant();
    return p=="chrome"||p=="msedge"||p=="brave"||p=="firefox"||p=="opera"||p=="vivaldi"||p=="arc";
  }
  static AutomationElement BestDocument(AutomationElement rootEl){
    AutomationElement best=null;double bestArea=0;
    try{
      foreach(AutomationElement d in rootEl.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Document))){
        try{var dc=d.Current;if(dc.IsOffscreen)continue;var db=dc.BoundingRectangle;double da=db.Width*db.Height;if(db.Width>0&&db.Height>0&&da>bestArea){best=d;bestArea=da;}}catch{}
      }
    }catch{}
    return best;
  }
  static Dictionary<string,object> State(IntPtr h){
    var names=new List<string>();var elements=new List<object>();
    var rootEl=AutomationElement.FromHandle(h);
    var root=rootEl.Current.BoundingRectangle;
    var scopeEl=rootEl;
    try{if(IsBrowserProcess(ProcessName(h))){var doc=BestDocument(rootEl);if(doc!=null)scopeEl=doc;}}catch{}
    foreach(AutomationElement e in scopeEl.FindAll(TreeScope.Descendants,Condition.TrueCondition)){
      try{var c=e.Current;if(c.IsOffscreen||c.IsPassword||c.ControlType==ControlType.Edit||c.ControlType==ControlType.Document)continue;
        string name=c.Name??"";if(name.Length>300)continue;if(name!=""&&!names.Contains(name))names.Add(name);
        var b=c.BoundingRectangle;object bounds=null;if(root.Width>0&&root.Height>0&&b.Width>0&&b.Height>0)bounds=new double[]{Math.Max(0,Math.Min(1,(b.X-root.X)/root.Width)),Math.Max(0,Math.Min(1,(b.Y-root.Y)/root.Height)),Math.Max(0,Math.Min(1,b.Width/root.Width)),Math.Max(0,Math.Min(1,b.Height/root.Height))};
        object value;bool? selected=null,checkedValue=null,expanded=null;
        if(e.TryGetCurrentPattern(SelectionItemPattern.Pattern,out value))selected=((SelectionItemPattern)value).Current.IsSelected;
        if(e.TryGetCurrentPattern(TogglePattern.Pattern,out value))checkedValue=((TogglePattern)value).Current.ToggleState==ToggleState.On;
        if(e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern,out value))expanded=((ExpandCollapsePattern)value).Current.ExpandCollapseState==ExpandCollapseState.Expanded;
        elements.Add(new {automationId=c.AutomationId??"",role=c.ControlType.ProgrammaticName.Replace("ControlType.",""),name=name,enabled=c.IsEnabled,selected=selected,checkedValue=checkedValue,expanded=expanded,boundsNorm=bounds});if(elements.Count>=100)break;
      }catch{}
    }
    return new Dictionary<string,object>{{"windowTitle",Title(h)},{"visibleNames",names},{"elements",elements},{"observedAt",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}};
  }
  static object Details(AutomationElement e){
    var c=e.Current;var r=c.BoundingRectangle;var root=AutomationElement.FromHandle(Window).Current.BoundingRectangle;
    var ancestors=new List<object>();var parent=TreeWalker.ControlViewWalker.GetParent(e);
    for(int i=0;i<5&&parent!=null;i++,parent=TreeWalker.ControlViewWalker.GetParent(parent)){var pc=parent.Current;if(pc.NativeWindowHandle==Window.ToInt32())break;ancestors.Add(new {role=pc.ControlType.ProgrammaticName.Replace("ControlType.",""),name=pc.IsPassword||pc.ControlType==ControlType.Edit||pc.ControlType==ControlType.Document?"":pc.Name??""});}
    var patterns=new List<string>();foreach(var pattern in e.GetSupportedPatterns())patterns.Add(pattern.ProgrammaticName);
    string version=AppVersion(Window);
    return new {className=c.ClassName??"",ancestors=ancestors,supportedPatterns=patterns,enabled=c.IsEnabled,bboxNorm=new double[]{root.Width>0?(r.X-root.X)/root.Width:0,root.Height>0?(r.Y-root.Y)/root.Height:0,root.Width>0?r.Width/root.Width:0,root.Height>0?r.Height/root.Height:0},appVersion=version};
  }

  static long LastClick,LastTyped,LastScroll;
  static IntPtr LastScrollWin=IntPtr.Zero;
  static string LastScrollDir="";
  static string LastTarget="";
  static Dictionary<uint,string> ProcCache=new Dictionary<uint,string>();
  static Dictionary<uint,string> VerCache=new Dictionary<uint,string>();
  static IntPtr LastUrlWin=IntPtr.Zero;
  static string LastUrlTitle="",LastUrlValue=null;
  static string Title(IntPtr h){var b=new StringBuilder(512);GetWindowText(h,b,b.Capacity);return b.ToString();}
  static string ProcessName(IntPtr h){
    uint p;GetWindowThreadProcessId(h,out p);
    if(p==0)return "";
    string cached;
    if(ProcCache.TryGetValue(p,out cached))return cached;
    string name=Process.GetProcessById((int)p).ProcessName;
    if(ProcCache.Count>256)ProcCache.Clear();
    ProcCache[p]=name;
    return name;
  }
  static string AppVersion(IntPtr h){
    uint p;GetWindowThreadProcessId(h,out p);
    if(p==0)return "";
    string cached;
    if(VerCache.TryGetValue(p,out cached))return cached;
    string ver="";
    try{ver=Process.GetProcessById((int)p).MainModule.FileVersionInfo.FileVersion??"";}catch{}
    if(VerCache.Count>256)VerCache.Clear();
    VerCache[p]=ver;
    return ver;
  }
  static string BrowserUrl(IntPtr h,string proc,string title){
    if(!IsBrowserProcess(proc))return null;
    if(h==LastUrlWin&&title==LastUrlTitle)return LastUrlValue;
    string found=null;
    try{
      var root=AutomationElement.FromHandle(h);
      var edits=root.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Edit));
      foreach(AutomationElement e in edits){
        try{
          var c=e.Current;
          string n=(c.Name??"").ToLowerInvariant(),id=(c.AutomationId??"").ToLowerInvariant();
          if(id=="addresseditbox"||id=="urlbar-input"||n.Contains("address")||n.Contains("alamat")||n.Contains("search or enter")){
            object val;
            if(e.TryGetCurrentPattern(ValuePattern.Pattern,out val)){
              string raw=(((ValuePattern)val).Current.Value??"").Trim();
              if(raw.Length==0)continue;
              int q=raw.IndexOfAny(new char[]{'?','#'});
              if(q>=0)raw=raw.Substring(0,q);
              if(raw.Length>500)raw=raw.Substring(0,500);
              found=raw;break;
            }
          }
        }catch{}
      }
    }catch{}
    LastUrlWin=h;LastUrlTitle=title;LastUrlValue=found;
    return found;
  }
  static void Write(object value){Console.WriteLine(Json.Serialize(value));Console.Out.Flush();}
  static bool Allowed(IntPtr h){try{string p=ProcessName(h);return h!=IntPtr.Zero && IsWindowVisible(h) && p!="Lighthouse" && p!="electron" && p!="LighthouseBridge";}catch{return false;}}
  static bool ChatVisible(){bool visible=false;EnumWindows((h,p)=>{try{if(IsWindowVisible(h)&&Title(h)=="Lighthouse Chat"){visible=true;return false;}}catch{}return true;},IntPtr.Zero);return visible;}
  static bool ChatFocused(){try{return Title(GetForegroundWindow())=="Lighthouse Chat";}catch{return false;}}
  // The chat and helper windows are transparent/pass-through overlays. Windows
  // can still report one of those overlays from WindowFromPoint while the
  // pointer event is forwarded to the student's application. Treat those
  // specific overlays as belonging to the watched target; other windows must
  // continue to be rejected so a guide cannot complete from an unrelated app.
  static bool IsGuideOverlay(IntPtr h){
    string title=Title(h);
    return title=="Lighthouse Chat"||title=="Lighthouse Buddy"||title=="Lighthouse Highlight";
  }
  static bool PointInWindow(IntPtr h,Point p){try{Rect r;if(!GetWindowRect(h,out r))return false;return p.x>=r.left&&p.x<r.right&&p.y>=r.top&&p.y<r.bottom;}catch{return false;}}
  static bool InWindow(AutomationElement e) {
    for(int i=0;e!=null && i<40;i++,e=TreeWalker.RawViewWalker.GetParent(e))
      if(e.Current.NativeWindowHandle==Window.ToInt32())return true;
    return false;
  }
  static Dictionary<string,object> Target(AutomationElement e) {
    var c=e.Current;if(c.IsPassword)throw new Exception("Protected field");
    var name=c.ControlType==ControlType.Edit||c.ControlType==ControlType.Document?"":c.Name;
    return new Dictionary<string,object>{{"automationId",c.AutomationId??""},{"name",(name??"").Substring(0,Math.Min(300,(name??"").Length))},{"controlType",c.ControlType.ProgrammaticName.Replace("ControlType.","")}};
  }
  static void Emit(string kind,AutomationElement e,string direction,object motion=null,int scrollDelta=0,string key=null,string[] modifiers=null,string button="left",double[] pointNorm=null) {
    if(e==null || !InWindow(e))return;
    var t=Target(e);
    if((string)t["automationId"]=="" && (string)t["name"]=="" && (string)t["controlType"]=="Document"){t["automationId"]="__document__";t["name"]="Canvas";}
    if((string)t["automationId"]=="" && (string)t["name"]=="")return;
    var now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    if(kind=="click") {
      string signature=ProcessName(Window)+Json.Serialize(t);
      if(now-LastClick<SystemInformation.DoubleClickTime && signature==LastTarget)kind="doubleClick";
      LastClick=now;LastTarget=signature;
    }
    string title=Title(Window);if(title.Length>300)title=title.Substring(0,300);
    string proc=ProcessName(Window);
    string url=BrowserUrl(Window,proc,title);
    object winObj=url!=null?(object)new {process=proc,title=title,url=url}:new {process=proc,title=title};
    var row=new Dictionary<string,object>{{"eventId",Guid.NewGuid().ToString()},{"event",kind},{"target",t},{"window",winObj},{"timestamp",now}};
    Dictionary<string,object> pre;Prior.TryGetValue(Window.ToInt64(),out pre);
    row["capture"]=new Dictionary<string,object>{{"surface","uia"},{"preState",pre},{"postState",null},{"details",Details(e)},{"env",new {os=Environment.OSVersion.ToString(),dpi=(int?)null,resolution=new int[]{Screen.PrimaryScreen.Bounds.Width,Screen.PrimaryScreen.Bounds.Height},monitorCount=Screen.AllScreens.Length,locale=System.Globalization.CultureInfo.CurrentCulture.Name}}};
    Enrich.Add(Tuple.Create(now+400,Window,row));
    if(direction!=null)row["direction"]=direction;
    if(motion!=null)row["motion"]=motion;
    if(pointNorm!=null)row["pointNorm"]=pointNorm;
    row["modifiers"]=modifiers??Modifiers();row["button"]=button;if(key!=null)row["key"]=key;
    if(kind=="scroll")row["scrollDelta"]=new int[]{0,scrollDelta};
    Write(new {kind="step",step=row});
  }
  static IntPtr OnMouse(int code,IntPtr message,IntPtr data) {
    int m=message.ToInt32();
    if(code>=0&&(m==0x201||m==0x207))MouseHeld=true;
    bool move=m==0x200&&MouseHeld&&DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()-LastMove>=25;
    if(move)LastMove=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    if(code>=0 && (move || m==0x201 || m==0x202 || m==0x204 || m==0x205 || m==0x207 || m==0x208 || m==0x20A)) {
      var value=(MouseData)Marshal.PtrToStructure(data,typeof(MouseData));
      var root=GetAncestor(WindowFromPoint(value.point),2);
      var owner=PointInWindow(Window,value.point)?Window:root;
      if(!StopRequested && Pending.Count<200 && (!RecordAll || InSelectedDisplay(value.point)) && (RecordAll?(Allowed(root)||PointInWindow(Window,value.point)):(root==Window||IsGuideOverlay(root)||PointInWindow(Window,value.point))))Pending.Enqueue(Tuple.Create(m,value,owner));
    }
    if(m==0x202||m==0x208)MouseHeld=false;
    return CallNextHookEx(Hook,code,message,data);
  }
  static IntPtr OnKey(int code,IntPtr message,IntPtr data) {
    if(code>=0) {
      int key=Marshal.ReadInt32(data),m=message.ToInt32();
      bool down=m==0x100||m==0x104,up=m==0x101||m==0x105,alt=(GetAsyncKeyState(0x12)&0x8000)!=0;
      if((key==0x26||key==0x28)&&(alt||ScrollUpDown||ScrollDownDown)) {
        bool chat=alt&&ChatVisible()&&!ChatFocused();
        if(key==0x26) {
          if(down&&alt&&chat&&!ScrollUpDown){ScrollUpDown=true;Write(new {kind="chat-scroll",direction="up"});}
          if(up){bool was=ScrollUpDown;ScrollUpDown=false;if((alt&&chat)||was)return new IntPtr(1);}
        } else {
          if(down&&alt&&chat&&!ScrollDownDown){ScrollDownDown=true;Write(new {kind="chat-scroll",direction="down"});}
          if(up){bool was=ScrollDownDown;ScrollDownDown=false;if((alt&&chat)||was)return new IntPtr(1);}
        }
        if(down&&alt&&chat)return new IntPtr(1);
      }
      if(key==0x4C) {
        if(down&&alt) {
          if(!ShortcutDown){ShortcutDown=true;AllowSetForegroundWindow(-1);var h=GetForegroundWindow();Write(new {kind="hotkey",context=Allowed(h)?new {handle=h.ToInt64().ToString(),title=Title(h),process=ProcessName(h)}:null});}
          return new IntPtr(1);
        }
        if(up&&ShortcutDown){ShortcutDown=false;return new IntPtr(1);}
      }
    }
    return CallNextHookEx(Hook,code,message,data);
  }
  static IntPtr OnRecordKey(int code,IntPtr message,IntPtr data){
    if(code>=0&&!StopRequested&&(message.ToInt32()==0x100||message.ToInt32()==0x104)){
      int key=Marshal.ReadInt32(data);var h=GetForegroundWindow();
      if((RecordAll?(Allowed(h)&&WindowInSelectedDisplay(h)):h==Window)&&Shortcuts.Count<50){
        bool command=(GetAsyncKeyState(17)&0x8000)!=0||(GetAsyncKeyState(18)&0x8000)!=0;
        bool ownShortcut=(GetAsyncKeyState(18)&0x8000)!=0&&(key==71||key==72||key==76||((GetAsyncKeyState(16)&0x8000)!=0&&(key==82||key==83||key==79||key==75)));
        string keyName=key==46?"Delete":key==27?"Escape":key==9?"Tab":key==13?"Enter":key>=112&&key<=123?"F"+(key-111):command&&key>=65&&key<=90?((char)key).ToString():null;
        if(!ownShortcut&&keyName!=null)Shortcuts.Enqueue(Tuple.Create(h,keyName,Modifiers()));
      }
      if((key==8||key==32||(key>=0x30&&key<=0x5A)||(key>=186&&key<=222))&&(GetAsyncKeyState(17)&0x8000)==0&&(GetAsyncKeyState(18)&0x8000)==0&&(RecordAll?(Allowed(h)&&WindowInSelectedDisplay(h)):h==Window)){
        long now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        if(now-LastTyped>800&&TypedPending.Count<100)TypedPending.Enqueue(h);
        LastTyped=now;
      }
    }
    return CallNextHookEx(KeyboardHook,code,message,data);
  }
  static void Record() {
    Hook=SetWindowsHookEx(14,Callback,GetModuleHandle(null),0);
    KeyboardHook=SetWindowsHookEx(13,RecordKeyCallback,GetModuleHandle(null),0);
    if(Hook==IntPtr.Zero||KeyboardHook==IntPtr.Zero)throw new Exception("Cannot start recorder");
    new Thread(()=>{Console.ReadLine();StopRequested=true;}){IsBackground=true}.Start();
    var worker=new Thread(()=>{
    var timer=new System.Windows.Forms.Timer();timer.Interval=30;long lastSnapshot=0;
    timer.Tick+=(s,a)=>{
      try {
        long tick=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        while(Pending.Count>0) {
          var item=Pending.Dequeue();
          if(item.Item1==0x201||item.Item1==0x204||item.Item1==0x207){Pressed=item;Stroke.Clear();Stroke.Add(item.Item2.point);continue;}
          if(item.Item1==0x200){if(Pressed!=null&&Stroke.Count<255)Stroke.Add(item.Item2.point);continue;}
          var finish=item.Item2.point;bool drag=false;int message=item.Item1;
          if(message==0x202||message==0x205||message==0x208){if(Pressed==null)continue;var down=Pressed;Pressed=null;if(down.Item3!=item.Item3)continue;drag=(message==0x202||message==0x208)&&(Math.Abs(finish.x-down.Item2.point.x)+Math.Abs(finish.y-down.Item2.point.y)>8||Stroke.Exists(pt=>Math.Abs(pt.x-down.Item2.point.x)+Math.Abs(pt.y-down.Item2.point.y)>8));item=down;}
          var p=item.Item2.point;if(RecordAll)Window=item.Item3;
          if(item.Item1==0x20A){
            string sdir=(short)(item.Item2.mouseData>>16)>0?"up":"down";
            if(Window==LastScrollWin&&sdir==LastScrollDir&&tick-LastScroll<450)continue;
            LastScroll=tick;LastScrollWin=Window;LastScrollDir=sdir;
          }
          var element=AutomationElement.FromPoint(new System.Windows.Point(p.x,p.y));
          bool needWalk=element==null||!InWindow(element);
          if(!needWalk&&!drag&&message!=0x20A){
            try{
              var eb=element.Current.BoundingRectangle;
              var rb=AutomationElement.FromHandle(Window).Current.BoundingRectangle;
              if(rb.Width>0&&rb.Height>0&&eb.Width*eb.Height>0.5*rb.Width*rb.Height)needWalk=true;
            }catch{needWalk=true;}
          }
          // FromPoint may see a newly appeared overlay or a giant wrapper (e.g. react-page); resolve the tightest element under the cursor.
          if(needWalk){
            AutomationElement bestNamed=null,bestAny=null;double namedArea=Double.MaxValue,anyArea=Double.MaxValue;
            foreach(AutomationElement candidate in AutomationElement.FromHandle(Window).FindAll(TreeScope.Descendants,Condition.TrueCondition)){
              try{
                var c=candidate.Current;var b=c.BoundingRectangle;
                if(c.IsOffscreen||c.IsPassword||b.Width<=0||b.Height<=0||!b.Contains(p.x,p.y))continue;
                double candArea=b.Width*b.Height;
                if(candArea<anyArea){bestAny=candidate;anyArea=candArea;}
                if((c.Name??"")!=""||(c.AutomationId??"")!=""){if(candArea<namedArea){bestNamed=candidate;namedArea=candArea;}}
              }catch{}
            }
            if(bestNamed!=null)element=bestNamed;
            else if(bestAny!=null&&(element==null||!InWindow(element)))element=bestAny;
          }
          object motion=null;
          // WinUI toolbar icons can be unnamed Image children of a named
          // Button. Preserve the actionable ancestor instead of dropping clicks.
          while(element!=null&&InWindow(element)&&element.Current.AutomationId==""&&element.Current.Name==""&&element.Current.ControlType!=ControlType.Edit&&element.Current.ControlType!=ControlType.Document)
            element=TreeWalker.ControlViewWalker.GetParent(element);
          if(drag){
            Stroke.Add(finish);
            while(element!=null&&(!Stroke.TrueForAll(pt=>element.Current.BoundingRectangle.Contains(pt.x,pt.y))||(element.Current.AutomationId==""&&element.Current.Name==""&&element.Current.ControlType!=ControlType.Document)))element=TreeWalker.ControlViewWalker.GetParent(element);
            if(element==null||!InWindow(element))continue;var b=element.Current.BoundingRectangle;if(b.Width<=0||b.Height<=0)continue;
            var points=new List<double[]>();foreach(var pt in Stroke)points.Add(new double[]{(pt.x-b.X)/b.Width,(pt.y-b.Y)/b.Height});
            motion=new {points=points,start=new double[]{(p.x-b.X)/b.Width,(p.y-b.Y)/b.Height},end=new double[]{(finish.x-b.X)/b.Width,(finish.y-b.Y)/b.Height}};
          }
          if(message==0x20A){var container=element;while(container!=null&&InWindow(container)){object pattern;if(container.TryGetCurrentPattern(ScrollPattern.Pattern,out pattern)){element=container;break;}container=TreeWalker.ControlViewWalker.GetParent(container);}}
          double[] pointNorm=null;
          bool coarse=false;
          if(!drag&&message!=0x20A){
            if(element==null)coarse=true;
            else{
              try{
                var c=element.Current;
                var eb=c.BoundingRectangle;
                var rb=AutomationElement.FromHandle(Window).Current.BoundingRectangle;
                bool huge=rb.Width>0&&rb.Height>0&&eb.Width*eb.Height>0.5*rb.Width*rb.Height;
                coarse=c.ControlType==ControlType.Window||c.ControlType==ControlType.Document||huge||(c.AutomationId==""&&c.Name=="");
              }catch{coarse=true;}
            }
            if(coarse){
              var targetEl=element!=null&&InWindow(element)?element:AutomationElement.FromHandle(Window);
              try{
                var tb=targetEl.Current.BoundingRectangle;
                if(tb.Width>0&&tb.Height>0)pointNorm=new double[]{Math.Max(0,Math.Min(1,(p.x-tb.X)/tb.Width)),Math.Max(0,Math.Min(1,(p.y-tb.Y)/tb.Height))};
              }catch{}
              if(element==null||!InWindow(element))element=AutomationElement.FromHandle(Window);
            }
          }
          Emit(drag?"dragDrop":item.Item1==0x20A?"scroll":item.Item1==0x204?"rightClick":"click",element,item.Item1==0x20A?((short)(item.Item2.mouseData>>16)>0?"up":"down"):null,motion,item.Item1==0x20A?(short)(item.Item2.mouseData>>16):0,null,null,item.Item1==0x207?"middle":item.Item1==0x204?"right":"left",pointNorm);
        }
        while(Shortcuts.Count>0){var command=Shortcuts.Dequeue();if(RecordAll)Window=command.Item1;var focused=AutomationElement.FocusedElement;if(focused!=null&&InWindow(focused))Emit("keypress",focused,null,null,0,command.Item2,command.Item3);}
        while(TypedPending.Count>0){
          var h=TypedPending.Dequeue();if(RecordAll)Window=h;
          var focused=AutomationElement.FocusedElement;
          if(focused!=null&&(focused.Current.ControlType==ControlType.Edit||focused.Current.ControlType==ControlType.ComboBox||focused.Current.ControlType==ControlType.Document))Emit("type",focused,null);
        }
        for(int i=Enrich.Count-1;i>=0;i--){var item=Enrich[i];if(tick>=item.Item1||StopRequested){try{((Dictionary<string,object>)item.Item3["capture"])["postState"]=State(item.Item2);Write(new {kind="enrichment",step=item.Item3});}catch{}Enrich.RemoveAt(i);}}
        if(StopRequested){Application.ExitThread();return;}
        var foreground=GetForegroundWindow();
        if(RecordAll?Allowed(foreground):foreground==Window) {
          if(RecordAll)Window=foreground;
          if(tick-lastSnapshot>1200){Prior[Window.ToInt64()]=State(Window);lastSnapshot=tick;}

        }
      } catch { /* An element may disappear while an application changes screens. */ }
    };
    timer.Start();Application.Run();timer.Stop();
    }){IsBackground=true};worker.SetApartmentState(ApartmentState.STA);worker.Start();
    var shutdown=new System.Windows.Forms.Timer();shutdown.Interval=50;
    shutdown.Tick+=(s,a)=>{if(StopRequested&&!worker.IsAlive)Application.ExitThread();};shutdown.Start();
    var readyTimer=new System.Windows.Forms.Timer();readyTimer.Interval=1;
    readyTimer.Tick+=(s,a)=>{readyTimer.Stop();readyTimer.Dispose();Write(new {kind="ready"});};readyTimer.Start();
    Application.Run();shutdown.Stop();UnhookWindowsHookEx(Hook);UnhookWindowsHookEx(KeyboardHook);
  }
  static AutomationElement Locate(Dictionary<string,string> t,out string strategy) {
    var root=AutomationElement.FromHandle(Window);
    if(t["controlType"]=="Window"){
      try{if((t["name"]==""||root.Current.Name==t["name"])&&(t["automationId"]==""||root.Current.AutomationId==t["automationId"])){strategy="window";return root;}}catch{}
    }
    var all=root.FindAll(TreeScope.Descendants,Condition.TrueCondition);
    if(t["automationId"]=="__document__" && t["controlType"]=="Document") {
      AutomationElement best=null;double bestArea=0;
      foreach(AutomationElement e in all) {
        try {
          var c=e.Current;if(c.IsOffscreen || c.IsPassword || c.ControlType!=ControlType.Document)continue;
          var b=c.BoundingRectangle;double area=b.Width*b.Height;
          if(b.Width>0 && b.Height>0 && area>bestArea){best=e;bestArea=area;}
        } catch {}
      }
      strategy=best!=null?"document-viewport":null;
      return best;
    }
    var ids=new List<AutomationElement>();var names=new List<AutomationElement>();var anyTypeNames=new List<AutomationElement>();
    AutomationElement bestDoc=null;double bestDocArea=0;
    foreach(AutomationElement e in all) {
      try {
        var c=e.Current;if(c.IsOffscreen || c.IsPassword)continue;
        if(c.ControlType==ControlType.Document){var db=c.BoundingRectangle;double da=db.Width*db.Height;if(db.Width>0&&db.Height>0&&da>bestDocArea){bestDoc=e;bestDocArea=da;}}
        if(t["name"]!="" && c.Name==t["name"])anyTypeNames.Add(e);
        if(c.ControlType.ProgrammaticName!="ControlType."+t["controlType"])continue;
        if(t["automationId"]!="" && c.AutomationId==t["automationId"])ids.Add(e);
        if(t["name"]!="" && c.Name==t["name"])names.Add(e);
      } catch {}
    }
    AutomationElement found=null;strategy=null;
    if(ids.Count==1){found=ids[0];strategy="automationId";}
    else if(ids.Count==0 && names.Count==1){found=names[0];strategy="role-name";}
    else if(ids.Count==0 && names.Count==0 && anyTypeNames.Count==1){found=anyTypeNames[0];strategy="name-fallback";}
    else if(ids.Count==0 && anyTypeNames.Count>1){
      AutomationElement bestNamed=null;double bestArea=Double.MaxValue;
      foreach(var cand in anyTypeNames){
        try{
          var cc=cand.Current;var cb=cc.BoundingRectangle;double ca=cb.Width*cb.Height;
          if(!cc.IsEnabled||cb.Width<=0||cb.Height<=0)continue;
          bool interactive=cc.ControlType==ControlType.Button||cc.ControlType==ControlType.ListItem||cc.ControlType==ControlType.CheckBox||cc.ControlType==ControlType.RadioButton||cc.ControlType==ControlType.MenuItem||cc.ControlType==ControlType.TabItem||cc.ControlType==ControlType.SplitButton;
          double score=interactive?ca:ca+1e9;
          if(score<bestArea){bestNamed=cand;bestArea=score;}
        }catch{}
      }
      if(bestNamed!=null){found=bestNamed;strategy="name-best";}
    }
    else if(ids.Count==0 && bestDoc!=null && (t["controlType"]=="Group" || t["controlType"]=="WebArea" || t["controlType"]=="Document")){found=bestDoc;strategy="document-viewport";}
    return found;
  }
  static Dictionary<string,string> DecodeTarget(string data){return Json.Deserialize<Dictionary<string,string>>(Encoding.UTF8.GetString(Convert.FromBase64String(data)));}
  static void Resolve(string data){
    string strategy;var found=Locate(DecodeTarget(data),out strategy);
    Rect wr;bool hasWr=GetWindowRect(Window,out wr);
    object winBounds=hasWr?new {x=wr.left,y=wr.top,width=wr.right-wr.left,height=wr.bottom-wr.top}:null;
    if(found==null){Write(new {resolved=false,reason="Target is not visible or is ambiguous.",windowBounds=winBounds});return;}
    var r=found.Current.BoundingRectangle;
    Write(new {resolved=true,strategy=strategy,bounds=new {x=r.X,y=r.Y,width=r.Width,height=r.Height},windowBounds=winBounds});
  }
  static bool MatchesModifiers(Dictionary<string,object> gesture){
    if(gesture==null||!gesture.ContainsKey("modifiers"))return true;
    var expected=gesture["modifiers"] as System.Collections.ArrayList;if(expected==null)return true;
    var held=new List<string>(Modifiers());foreach(var value in expected)if(!held.Contains((string)value))return false;return true;
  }
  static void Watch(string data,string action,string gestureData){
    var gesture=gestureData==null?null:Json.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(Convert.FromBase64String(gestureData)));
     Point? dragStart=null;int pathProgress=0;
    var target=DecodeTarget(data);string strategy;var element=Locate(target,out strategy);
    var bboxNorm=gesture!=null&&gesture.ContainsKey("bboxNorm")?gesture["bboxNorm"] as System.Collections.ArrayList:null;
    bool useBbox=element==null||(strategy=="document-viewport"&&action!="dragDrop"&&action!="scroll"&&bboxNorm!=null&&bboxNorm.Count==4);
    System.Windows.Rect bounds;
    if(!useBbox){bounds=element.Current.BoundingRectangle;}
    else if(bboxNorm!=null&&bboxNorm.Count==4){
      Rect wr;if(!GetWindowRect(Window,out wr)||wr.right<=wr.left||wr.bottom<=wr.top)throw new Exception("Target missing");
      double nx=Convert.ToDouble(bboxNorm[0]),ny=Convert.ToDouble(bboxNorm[1]),nw=Convert.ToDouble(bboxNorm[2]),nh=Convert.ToDouble(bboxNorm[3]);
      bounds=new System.Windows.Rect(wr.left+nx*(wr.right-wr.left),wr.top+ny*(wr.bottom-wr.top),Math.Max(24,nw*(wr.right-wr.left)),Math.Max(24,nh*(wr.bottom-wr.top)));
    } else {throw new Exception("Target missing");}
    Hook=SetWindowsHookEx(14,Callback,GetModuleHandle(null),0);
    if(action=="keypress")KeyboardHook=SetWindowsHookEx(13,RecordKeyCallback,GetModuleHandle(null),0);
    if(Hook==IntPtr.Zero||(action=="keypress"&&KeyboardHook==IntPtr.Zero))throw new Exception("Input observer unavailable");
    var timer=new System.Windows.Forms.Timer();timer.Interval=40;int misses=0;
    long lastPosCheck=0;
    System.Windows.Rect lastEmitted=bounds;
    timer.Tick+=(s,a)=>{
      try{
        while(Shortcuts.Count>0){var command=Shortcuts.Dequeue();if(action=="keypress"&&gesture!=null&&gesture.ContainsKey("key")&&(string)gesture["key"]==command.Item2&&MatchesModifiers(gesture)){Write(new {kind="gesture-completed"});Application.ExitThread();return;}}
        while(Pending.Count>0){var item=Pending.Dequeue();var p=item.Item2.point;
          bool completed=false;
          if(!MatchesModifiers(gesture))continue;
          if(action=="scroll"&&item.Item1==0x20A&&(bounds.Contains(p.x,p.y)||item.Item3==Window))completed=gesture==null||!gesture.ContainsKey("direction")||(string)gesture["direction"]==((short)(item.Item2.mouseData>>16)>0?"up":"down");
          else if(action=="dragDrop"&&gesture!=null){
            var start=gesture.ContainsKey("start")?gesture["start"] as System.Collections.ArrayList:null;
            var end=gesture.ContainsKey("end")?gesture["end"] as System.Collections.ArrayList:null;
            if(start!=null&&end!=null&&start.Count>=2&&end.Count>=2){
              double sx=bounds.X+Convert.ToDouble(start[0])*bounds.Width,sy=bounds.Y+Convert.ToDouble(start[1])*bounds.Height,ex=bounds.X+Convert.ToDouble(end[0])*bounds.Width,ey=bounds.Y+Convert.ToDouble(end[1])*bounds.Height;
              bool middle=gesture.ContainsKey("button")&&(string)gesture["button"]=="middle";
              if(item.Item1==(middle?0x207:0x201)){pathProgress=0;dragStart=Math.Abs(p.x-sx)<=56&&Math.Abs(p.y-sy)<=56?(Point?)p:null;}
              if(item.Item1==(middle?0x208:0x202)){
                bool moved=dragStart.HasValue&&Math.Sqrt(Math.Pow(p.x-dragStart.Value.x,2)+Math.Pow(p.y-dragStart.Value.y,2))>=16;
                completed=moved&&Math.Abs(p.x-ex)<=56&&Math.Abs(p.y-ey)<=56;
                dragStart=null;
              }
            }
          }
          else if(action!="scroll"&&action!="dragDrop"&&action!="keypress"&&item.Item1==(action=="rightClick"?0x204:0x201)){
            var expected=bounds.Location+new System.Windows.Vector(bounds.Width/2,bounds.Height/2);
            var point=gesture!=null&&gesture.ContainsKey("pointNorm")?gesture["pointNorm"] as System.Collections.ArrayList:null;
            if(point!=null&&point.Count>=2){
              expected=new System.Windows.Point(bounds.X+Convert.ToDouble(point[0])*bounds.Width,bounds.Y+Convert.ToDouble(point[1])*bounds.Height);
              completed=Math.Abs(p.x-expected.X)<=28&&Math.Abs(p.y-expected.Y)<=28;
            }else{
              completed=bounds.Contains(p.x,p.y)||(Math.Abs(p.x-expected.X)<=28&&Math.Abs(p.y-expected.Y)<=28);
            }
          }
          if(completed){Write(new {kind=action=="scroll"||action=="dragDrop"||action=="keypress"?"gesture-completed":"target-clicked"});Application.ExitThread();return;}
        }
        long nowTick=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        if(nowTick-lastPosCheck<500)return;
        lastPosCheck=nowTick;
        if(!IsWindowVisible(Window)){Write(new {kind="target-lost"});Application.ExitThread();return;}
        if(useBbox&&bboxNorm!=null&&bboxNorm.Count==4){
          Rect wr;if(!GetWindowRect(Window,out wr)||wr.right<=wr.left||wr.bottom<=wr.top){if(++misses>=6){Write(new {kind="target-lost"});Application.ExitThread();}return;}
          misses=0;
          double nx=Convert.ToDouble(bboxNorm[0]),ny=Convert.ToDouble(bboxNorm[1]),nw=Convert.ToDouble(bboxNorm[2]),nh=Convert.ToDouble(bboxNorm[3]);
          bounds=new System.Windows.Rect(wr.left+nx*(wr.right-wr.left),wr.top+ny*(wr.bottom-wr.top),Math.Max(24,nw*(wr.right-wr.left)),Math.Max(24,nh*(wr.bottom-wr.top)));
          if(Math.Abs(bounds.X-lastEmitted.X)>=2||Math.Abs(bounds.Y-lastEmitted.Y)>=2||Math.Abs(bounds.Width-lastEmitted.Width)>=2||Math.Abs(bounds.Height-lastEmitted.Height)>=2){
            lastEmitted=bounds;
            Write(new {kind="target-position",bounds=new {x=bounds.X,y=bounds.Y,width=bounds.Width,height=bounds.Height}});
          }
          return;
        }
        bool gotBounds=false;
        if(element!=null){
          try{
            var r=element.Current.BoundingRectangle;
            if(!r.IsEmpty&&r.Width>0&&r.Height>0&&!element.Current.IsOffscreen){bounds=r;gotBounds=true;}
          }catch{}
        }
        if(!gotBounds){
          element=Locate(target,out strategy);
          if(element==null){if(++misses>=6){Write(new {kind="target-lost"});Application.ExitThread();}return;}
          bounds=element.Current.BoundingRectangle;
        }
        misses=0;
        if(Math.Abs(bounds.X-lastEmitted.X)>=2||Math.Abs(bounds.Y-lastEmitted.Y)>=2||Math.Abs(bounds.Width-lastEmitted.Width)>=2||Math.Abs(bounds.Height-lastEmitted.Height)>=2){
          lastEmitted=bounds;
          Write(new {kind="target-position",bounds=new {x=bounds.X,y=bounds.Y,width=bounds.Width,height=bounds.Height}});
        }
      }catch{if(++misses>=6){Write(new {kind="target-lost"});Application.ExitThread();}}
    };
    timer.Start();Write(new {kind="ready"});Application.Run();timer.Stop();UnhookWindowsHookEx(Hook);if(KeyboardHook!=IntPtr.Zero)UnhookWindowsHookEx(KeyboardHook);
  }
  [STAThread] static void Main(string[] args) {
    Console.OutputEncoding=new UTF8Encoding(false);SetProcessDPIAware();
    try {
      if(args.Length==0)return;
      if(args[0]=="protect"||args[0]=="unprotect"){
        var bytes=Convert.FromBase64String(Console.In.ReadToEnd());
        var result=args[0]=="protect"?System.Security.Cryptography.ProtectedData.Protect(bytes,null,System.Security.Cryptography.DataProtectionScope.CurrentUser):System.Security.Cryptography.ProtectedData.Unprotect(bytes,null,System.Security.Cryptography.DataProtectionScope.CurrentUser);
        Console.Write(Convert.ToBase64String(result));return;
      }
      if(args[0]=="hotkey") {Hook=SetWindowsHookEx(13,KeyCallback,GetModuleHandle(null),0);if(Hook==IntPtr.Zero)throw new Exception("Hotkey unavailable");Write(new {kind="ready"});Application.Run();UnhookWindowsHookEx(Hook);UnhookWindowsHookEx(KeyboardHook);return;}
      if(args[0]=="foreground") {var h=GetForegroundWindow();Write(Allowed(h)?new {handle=h.ToInt64().ToString(),title=Title(h),process=ProcessName(h)}:null);return;}
      if(args[0]=="taskbar-search") {
        var tray=FindWindow("Shell_TrayWnd",null);
        if(tray!=IntPtr.Zero){
          try{
            var root=AutomationElement.FromHandle(tray);
            var all=root.FindAll(TreeScope.Descendants,Condition.TrueCondition);
            AutomationElement searchEl=null,startEl=null;
            foreach(AutomationElement e in all){
              try{
                var c=e.Current;if(c.IsOffscreen)continue;
                var b=c.BoundingRectangle;if(b.Width<=0||b.Height<=0)continue;
                string n=(c.Name??"").ToLowerInvariant(),id=(c.AutomationId??"").ToLowerInvariant();
                if(searchEl==null&&(id=="searchbutton"||id=="searchbox"||n=="search"||n=="cari"||n.Contains("type here to search")||n.Contains("ketik di sini untuk mencari")))searchEl=e;
                if(startEl==null&&(id=="startbutton"||n=="start"||n=="mulai"))startEl=e;
              }catch{}
            }
            var chosen=searchEl??startEl;
            if(chosen!=null){var r=chosen.Current.BoundingRectangle;Write(new {resolved=true,label=searchEl!=null?"Search":"Start",bounds=new {x=r.X,y=r.Y,width=r.Width,height=r.Height}});return;}
          }catch{}
        }
        Write(new {resolved=false});return;
      }
      if(args[0]=="address-bar" && args.Length>1) {
        var hwnd=new IntPtr(long.Parse(args[1]));
        try{
          var root=AutomationElement.FromHandle(hwnd);
          var edits=root.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Edit));
          foreach(AutomationElement e in edits){
            try{
              var c=e.Current;if(c.IsOffscreen)continue;
              var b=c.BoundingRectangle;if(b.Width<=0||b.Height<=0)continue;
              string n=(c.Name??"").ToLowerInvariant(),id=(c.AutomationId??"").ToLowerInvariant();
              if(id=="addresseditbox"||id=="urlbar-input"||n.Contains("address")||n.Contains("alamat")||n.Contains("search or enter")){
                Write(new {resolved=true,bounds=new {x=b.X,y=b.Y,width=b.Width,height=b.Height}});return;
              }
            }catch{}
          }
        }catch{}
        Write(new {resolved=false});return;
      }
      if(args[0]=="focus-window" && args.Length>1) {
        var targetHwnd=new IntPtr(long.Parse(args[1]));
        var fg=GetForegroundWindow();
        uint unused;
        uint fgTid=fg!=IntPtr.Zero?GetWindowThreadProcessId(fg,out unused):0;
        uint curTid=GetCurrentThreadId();
        uint tgtTid=GetWindowThreadProcessId(targetHwnd,out unused);
        if(fgTid!=0 && fgTid!=curTid)AttachThreadInput(curTid,fgTid,true);
        if(tgtTid!=0 && tgtTid!=curTid)AttachThreadInput(curTid,tgtTid,true);
        ShowWindow(targetHwnd,5);
        BringWindowToTop(targetHwnd);
        bool ok=SetForegroundWindow(targetHwnd);
        if(tgtTid!=0 && tgtTid!=curTid)AttachThreadInput(curTid,tgtTid,false);
        if(fgTid!=0 && fgTid!=curTid)AttachThreadInput(curTid,fgTid,false);
        Write(new {focused=ok,foreground=GetForegroundWindow().ToInt64().ToString()});
        return;
      }
      if(args[0]=="bring-front" && args.Length>1) {
        var targetHwnd=new IntPtr(long.Parse(args[1]));
        if(IsIconic(targetHwnd))ShowWindow(targetHwnd,9);
        else ShowWindow(targetHwnd,5);
        BringWindowToTop(targetHwnd);
        SetForegroundWindow(targetHwnd);
        Write(new {ok=true});
        return;
      }
      if(args[0]=="record-all") {
        if(args.Length>=5){HasDisplayBounds=true;DisplayX=int.Parse(args[1]);DisplayY=int.Parse(args[2]);DisplayW=int.Parse(args[3]);DisplayH=int.Parse(args[4]);}
        RecordAll=true;Record();return;
      }
      if(args[0]=="windows") {
        var rows=new List<object>();
        EnumWindows((h,p)=>{try{string title=Title(h),process=ProcessName(h);if(IsWindowVisible(h) && title!="" && process!="Lighthouse" && process!="electron") rows.Add(new {handle=h.ToInt64().ToString(),title=title,process=process});}catch{}return true;},IntPtr.Zero);
        Write(rows);return;
      }
      Window=new IntPtr(long.Parse(args[1]));
      if(!IsWindowVisible(Window))throw new Exception("Selected window is unavailable");
      if(args[0]=="record")Record();
      else if(args[0]=="resolve")Resolve(args[2]);
      else if(args[0]=="watch")Watch(args[2],args.Length>3?args[3]:"click",args.Length>4?args[4]:null);
      else if(args[0]=="snapshot") {Write(State(Window));return;

      }
    } catch {Write(new {kind="error",error="Unable to read window. Please re-select a supported application window."});Environment.ExitCode=1;}
  }
}
