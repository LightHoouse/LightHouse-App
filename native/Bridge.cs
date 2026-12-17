using System;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Text.RegularExpressions;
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
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls,string title);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] struct Rect {public int left,top,right,bottom;}
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect r);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach,uint idAttachTo,bool fAttach);
  [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int dwProcessId);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint command);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,System.Text.StringBuilder name,int length);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id,HookProc cb,IntPtr module,uint thread);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h,int code,IntPtr m,IntPtr data);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] static extern int GetSystemMetricsForDpi(int index,uint dpi);
  static IntPtr Window,Hook,KeyboardHook;
  static HookProc RecordKeyCallback=OnRecordKey;
  static InputQueue<IntPtr> TypedPending=new InputQueue<IntPtr>();
  static HookProc Callback=OnMouse;
  static HookProc KeyCallback=OnKey;
  static bool ShortcutDown,ScrollUpDown,ScrollDownDown;
  static volatile bool CanScrollChat;
  static readonly InputQueue<Tuple<int,IntPtr>> HotkeyEvents=new InputQueue<Tuple<int,IntPtr>>();
  static readonly AutoResetEvent HotkeySignal=new AutoResetEvent(false);
  static InputQueue<Tuple<int,MouseData,IntPtr,string[]>> Pending=new InputQueue<Tuple<int,MouseData,IntPtr,string[]>>();
  static Tuple<int,MouseData,IntPtr,string[]> Pressed;
  static Dictionary<string,object> PressedTarget;
  static object PressedDetails;
  static string PressedCrop;
  static bool MouseHeld;
  static long LastMove;
  static List<Point> Stroke=new List<Point>();
  static InputQueue<Tuple<IntPtr,string,string[]>> Shortcuts=new InputQueue<Tuple<IntPtr,string,string[]>>();
  static bool Down(int key){return (GetAsyncKeyState(key)&0x8000)!=0;}
  static string[] Modifiers(){var list=new List<string>();if(Down(17))list.Add("Control");if(Down(16))list.Add("Shift");if(Down(18))list.Add("Alt");if(Down(91)||Down(92))list.Add("Meta");if(Down(32))list.Add("Space");return list.ToArray();}
  static bool RecordAll;
  // Follow mode runs on student PCs: it only reports which control was used, with no UI snapshots or element details.
  static bool Follow;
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
      var docs=rootEl.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Document));
      foreach(AutomationElement d in docs){
        try{var dc=d.Current;if(dc.IsOffscreen)continue;var db=dc.BoundingRectangle;double da=db.Width*db.Height;if(db.Width>0&&db.Height>0&&da>bestArea){best=d;bestArea=da;}}catch{}
      }
    }catch{}
    return best;
  }
  static AutomationElement BrowserScope(IntPtr h,AutomationElement rootEl){
    try{if(IsBrowserProcess(ProcessName(h))){var doc=BestDocument(rootEl);if(doc!=null)return doc;}}catch{}
    return rootEl;
  }
  static bool IsCoarseType(ControlType type){
    return type==ControlType.Window||type==ControlType.Document||type==ControlType.Pane||type==ControlType.Custom||type==ControlType.Group;
  }
  // Restrict capture to Figma's numeric layout controls. Never copy editable
  // text, layer names or the document's other field values into a snapshot.
  static AutomationElement NamedGroup(AutomationElement root,string name,TreeScope scope){
    return root.FindFirst(scope,new AndCondition(
      new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Group),
      new PropertyCondition(AutomationElement.NameProperty,name),
      new PropertyCondition(AutomationElement.IsOffscreenProperty,false)));
  }
  static string FigmaSize(IntPtr h){
    try{
      var panel=NamedGroup(AutomationElement.FromHandle(h),"Right sidebar",TreeScope.Descendants);
      if(panel==null)return null;
      var dimensions=NamedGroup(panel,"Dimensions",TreeScope.Children);
      if(dimensions==null)return null;
      var text=panel.FindFirst(TreeScope.Children,new AndCondition(
        new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Text),
        new PropertyCondition(AutomationElement.IsOffscreenProperty,false)));
      if(text==null||!Regex.IsMatch(text.Current.Name,@"^(Rectangle|Polygon|Ellipse|Star|Line|Arrow)$"))return null;
      string result="Figma size "+text.Current.Name;
      foreach(string axis in new[]{"Width","Height"}){
        var group=NamedGroup(dimensions,axis,TreeScope.Children);
        if(group==null)return null;
        var field=group.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Edit));
        if(field==null||field.Current.IsPassword||field.Current.IsOffscreen)return null;
        object pattern;
        if(!field.TryGetCurrentPattern(ValuePattern.Pattern,out pattern))return null;
        string value=((ValuePattern)pattern).Current.Value;
        if(!Regex.IsMatch(value,@"^[0-9]{1,7}(?:\.[0-9]{1,4})?$"))return null;
        result+=" "+value;
      }
      // Read only the two named numeric controls in the Design sidebar.
      var position=NamedGroup(panel,"Position",TreeScope.Children);
      if(position==null)return result;
      string offset="";
      foreach(string axis in new[]{"X","Y"}){
        var spinner=position.FindFirst(TreeScope.Descendants,new AndCondition(
          new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Spinner),
          new PropertyCondition(AutomationElement.NameProperty,axis+"-position")));
        object pattern;
        if(spinner==null||spinner.Current.IsPassword||spinner.Current.IsOffscreen||
            !spinner.TryGetCurrentPattern(ValuePattern.Pattern,out pattern))return result;
        var number=((ValuePattern)pattern).Current.Value;
        if(!Regex.IsMatch(number,@"^-?[0-9]{1,7}(?:\.[0-9]{1,4})?$"))return result;
        offset+=" "+axis+number;
      }
      return result+offset;
    }catch{return null;}
  }
  static Dictionary<string,object> State(IntPtr h){
    if(!Allowed(h))throw new InvalidOperationException("Window is outside capture scope.");
    var names=new List<string>();var elements=new List<object>();
    var rootEl=AutomationElement.FromHandle(h);
    var root=rootEl.Current.BoundingRectangle;
    bool browser=IsBrowserProcess(ProcessName(h));
    var scopeEl=browser?BrowserScope(h,rootEl):rootEl;
    var cache=new CacheRequest();
    foreach(var property in new[]{AutomationElement.IsOffscreenProperty,AutomationElement.IsPasswordProperty,AutomationElement.ControlTypeProperty,AutomationElement.NameProperty,AutomationElement.BoundingRectangleProperty,AutomationElement.AutomationIdProperty,AutomationElement.IsEnabledProperty})cache.Add(property);
    foreach(AutomationElement e in VisibleControls(scopeEl,false,browser?2000:1200,cache)){
      try{var c=e.Cached;if(c.IsOffscreen||c.IsPassword||!SnapshotControl(c.ControlType)||(browser&&c.ControlType==ControlType.ListItem))continue;
        string name=Label(c.Name);if(name!=""&&!names.Contains(name))names.Add(name);
        var b=c.BoundingRectangle;object bounds=null;if(root.Width>0&&root.Height>0&&b.Width>0&&b.Height>0)bounds=new double[]{Math.Max(0,Math.Min(1,(b.X-root.X)/root.Width)),Math.Max(0,Math.Min(1,(b.Y-root.Y)/root.Height)),Math.Max(0,Math.Min(1,b.Width/root.Width)),Math.Max(0,Math.Min(1,b.Height/root.Height))};
        object value;bool? selected=null,checkedValue=null,expanded=null;
        if(e.TryGetCurrentPattern(SelectionItemPattern.Pattern,out value))selected=((SelectionItemPattern)value).Current.IsSelected;
        if(e.TryGetCurrentPattern(TogglePattern.Pattern,out value))checkedValue=((TogglePattern)value).Current.ToggleState==ToggleState.On;
        if(e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern,out value))expanded=((ExpandCollapsePattern)value).Current.ExpandCollapseState==ExpandCollapseState.Expanded;
        elements.Add(new {automationId=Clip(c.AutomationId,300),role=c.ControlType.ProgrammaticName.Replace("ControlType.",""),name=name,enabled=c.IsEnabled,selected=selected,checkedValue=checkedValue,expanded=expanded,boundsNorm=bounds});if(elements.Count>=350)break;
      }catch{}
    }
    return new Dictionary<string,object>{{"windowTitle",Label(Title(h),512)},{"visibleNames",names},{"elements",elements},{"observedAt",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}};
  }
  static object Details(AutomationElement e){
    var c=e.Current;var r=c.BoundingRectangle;var root=AutomationElement.FromHandle(Window).Current.BoundingRectangle;
    if(r.IsEmpty)r=new System.Windows.Rect(0,0,0,0);
    var ancestors=new List<object>();var parent=TreeWalker.ControlViewWalker.GetParent(e);
    for(int i=0;i<5&&parent!=null;i++,parent=TreeWalker.ControlViewWalker.GetParent(parent)){var pc=parent.Current;if(new IntPtr(pc.NativeWindowHandle)==Window)break;ancestors.Add(new {role=pc.ControlType.ProgrammaticName.Replace("ControlType.",""),name=pc.IsPassword||Editable(pc.ControlType)||!SnapshotControl(pc.ControlType)?"":Label(pc.Name)});}
    var patterns=new List<string>();foreach(var pattern in e.GetSupportedPatterns())patterns.Add(pattern.ProgrammaticName);
    string version=AppVersion(Window);
    return new {className=Clip(c.ClassName,300),ancestors=ancestors,supportedPatterns=patterns,enabled=c.IsEnabled,bboxNorm=new double[]{root.Width>0?(r.X-root.X)/root.Width:0,root.Height>0?(r.Y-root.Y)/root.Height:0,root.Width>0?r.Width/root.Width:0,root.Height>0?r.Height/root.Height:0},appVersion=version};
  }

  static long LastTyped,LastScroll;
  static Dictionary<string,object> PendingClick;
  static IntPtr PendingClickWindow;
  static string PendingClickTarget;
  static long PendingClickAt;
  static Point? PendingClickPosition;
  static uint PendingClickTime;
  static IntPtr LastScrollWin=IntPtr.Zero;
  static string LastScrollDir="";
  static ConcurrentDictionary<uint,string> ProcCache=new ConcurrentDictionary<uint,string>();
  static Dictionary<uint,string> VerCache=new Dictionary<uint,string>();
  static string Title(IntPtr h){var b=new StringBuilder(512);GetWindowText(h,b,b.Capacity);return b.ToString();}
  static string ProcessName(IntPtr h){
    uint p;GetWindowThreadProcessId(h,out p);
    if(p==0)return "";
    string cached;
    if(ProcCache.TryGetValue(p,out cached))return cached;
    string name;
    using(var process=Process.GetProcessById((int)p))name=process.ProcessName;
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
    try{using(var process=Process.GetProcessById((int)p))ver=Clip(process.MainModule.FileVersionInfo.FileVersion,120);}catch{}
    if(VerCache.Count>256)VerCache.Clear();
    VerCache[p]=ver;
    return ver;
  }
  static IEnumerable<AutomationElement> VisibleControls(AutomationElement root,bool skipDocuments=false,int limit=800,CacheRequest cache=null){
    var walker=TreeWalker.ControlViewWalker;
    var queue=new Queue<AutomationElement>();
    int maxQueue=Math.Max(64,limit*2);
    try{
      var first=cache==null?walker.GetFirstChild(root):walker.GetFirstChild(root,cache);
      while(first!=null&&queue.Count<maxQueue){queue.Enqueue(first);first=cache==null?walker.GetNextSibling(first):walker.GetNextSibling(first,cache);}
    }catch{}
    while(limit-- > 0&&queue.Count>0){
      var element=queue.Dequeue();
      AutomationElement.AutomationElementInformation c;
      try{c=cache==null?element.Current:element.Cached;}catch{continue;}
      if(c.IsOffscreen)continue;
      yield return element;
      if(skipDocuments&&c.ControlType==ControlType.Document)continue;
      if(queue.Count>=maxQueue)continue;
      try{
        var child=cache==null?walker.GetFirstChild(element):walker.GetFirstChild(element,cache);
        while(child!=null&&queue.Count<maxQueue){queue.Enqueue(child);child=cache==null?walker.GetNextSibling(child):walker.GetNextSibling(child,cache);}
      }catch{}
    }
  }
  static string BrowserUrl(IntPtr h,string process){
    if(!IsBrowserProcess(process))return null;
    try{
      foreach(var e in VisibleControls(AutomationElement.FromHandle(h),true,250)){
        var c=e.Current;
        if(c.ControlType!=ControlType.Edit||c.IsPassword||c.HasKeyboardFocus)continue;
        string id=(c.AutomationId??"").ToLowerInvariant(),name=(c.Name??"").ToLowerInvariant();
        if(id!="addresseditbox"&&id!="urlbar-input"&&name!="address and search bar"&&name!="search or enter address"&&name!="bilah alamat dan penelusuran")continue;
        bool toolbar=false;
        var ancestor=e;
        for(int depth=0;depth<8;depth++){
          ancestor=TreeWalker.ControlViewWalker.GetParent(ancestor);
          if(ancestor==null||ancestor.Current.ControlType==ControlType.Document)break;
          if(ancestor.Current.ControlType==ControlType.ToolBar){toolbar=true;break;}
        }
        if(!toolbar)continue;
        object value;Uri uri;
        if(e.TryGetCurrentPattern(ValuePattern.Pattern,out value)&&Uri.TryCreate(((ValuePattern)value).Current.Value,UriKind.Absolute,out uri)&&(uri.Scheme=="https"||uri.Scheme=="http")&&!String.IsNullOrEmpty(uri.Host))
          return uri.GetComponents(UriComponents.SchemeAndServer,UriFormat.UriEscaped);
      }
    }catch{}
    return null;
  }
  static readonly Regex SensitiveText=new Regex(@"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b|\b[A-Za-z0-9_-]{32,}\b|\b(?:\d[ -]?){10,19}\b|[A-Z]:\\Users\\[^\\\s]+",RegexOptions.IgnoreCase);
  static double Unit(double number){return Math.Max(0,Math.Min(1,number));}
  static string Clip(string text,int max){text=text??"";return text.Length<=max?text:text.Substring(0,max);}
  static string Label(string text,int max=300){return Clip(SensitiveText.Replace(text??"","[redacted]"),max);}
  static bool Editable(ControlType type){return type==ControlType.Edit||type==ControlType.ComboBox||type==ControlType.Document;}
  static bool SnapshotControl(ControlType type){
    return type==ControlType.Button||type==ControlType.CheckBox||type==ControlType.RadioButton||
      type==ControlType.TabItem||type==ControlType.MenuItem||type==ControlType.Menu||type==ControlType.ComboBox||
      type==ControlType.SplitButton||type==ControlType.Slider||type==ControlType.ListItem||type==ControlType.ToolBar;
  }
  static void Write(object value){Console.WriteLine(Json.Serialize(value));Console.Out.Flush();}
  static bool Allowed(IntPtr h){try{string p=ProcessName(h).ToLowerInvariant();return h!=IntPtr.Zero&&IsWindowVisible(h)&&!Regex.IsMatch(p,@"^(lighthouse|electron|lighthousebridge|1password|bitwarden|keepass.*|credentialuibroker|logiidentity|dashlane|outlook|olk|slack|whatsapp)$")&&(!IsBrowserProcess(p)||!Regex.IsMatch(Title(h),@"\b(incognito|inprivate|private browsing|penyamaran|gmail|outlook|proton mail|slack|whatsapp|internet banking|1password|bitwarden|sign in|log in)\b",RegexOptions.IgnoreCase));}catch{return false;}}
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
  // Paint exposes its floating text buttons under the editor's UIA tree,
  // but WindowFromPoint returns an owned WinUI popup for the same buttons.
  static IntPtr PaintEditor(IntPtr root,Point point) {
    var owner=GetWindow(root,4); // GW_OWNER
    if(owner==IntPtr.Zero||owner!=GetForegroundWindow()||!PointInWindow(owner,point))return root;
    uint a,b;
    if(GetWindowThreadProcessId(root,out a)!=GetWindowThreadProcessId(owner,out b)||a!=b)return root;
    var name=new System.Text.StringBuilder(128);
    GetClassName(root,name,name.Capacity);
    if(name.ToString()!="Microsoft.UI.Content.PopupWindowSiteBridge")return root;
    try{return String.Equals(ProcessName(owner),"mspaint",StringComparison.OrdinalIgnoreCase)?owner:root;}
    catch{return root;}
  }
  static bool InWindow(AutomationElement e) {
    for(int i=0;e!=null && i<40;i++,e=TreeWalker.RawViewWalker.GetParent(e))
      if(new IntPtr(e.Current.NativeWindowHandle)==Window)return true;
    return false;
  }
  static string TargetLabel(AutomationElement.AutomationElementInformation control){
    if(control.ControlType==ControlType.Edit){
      var label=control.LabeledBy;
      if(label==null)return "";
      var info=label.Current;
      return !info.IsPassword&&info.ControlType==ControlType.Text?Label(info.Name):"";
    }
    return Editable(control.ControlType)?"":Label(control.Name);
  }
  static Dictionary<string,object> Target(AutomationElement e) {
    var c=e.Current;if(c.IsPassword)throw new Exception("Protected field");
    var name=TargetLabel(c);
    return new Dictionary<string,object>{{"automationId",Clip(c.AutomationId,300)},{"name",(name??"").Substring(0,Math.Min(300,(name??"").Length))},{"controlType",c.ControlType.ProgrammaticName.Replace("ControlType.","")}};
  }
  static bool IsDoubleClick(Point first,uint firstTime,Point second,uint secondTime){
    if(unchecked(secondTime-firstTime)>SystemInformation.DoubleClickTime)return false;
    var size=SystemInformation.DoubleClickSize;
    try{
      uint dpi=GetDpiForWindow(Window);
      if(dpi>0)size=new System.Drawing.Size(GetSystemMetricsForDpi(36,dpi),GetSystemMetricsForDpi(37,dpi));
    }catch(EntryPointNotFoundException){}
    return Math.Abs(second.x-first.x)*2<=size.Width&&Math.Abs(second.y-first.y)*2<=size.Height;
  }
  static string EncodeJpeg(System.Drawing.Bitmap bmp,long quality){
    using(var ms=new System.IO.MemoryStream()){
      var codec=Array.Find(System.Drawing.Imaging.ImageCodecInfo.GetImageEncoders(),c=>c.MimeType=="image/jpeg");
      if(codec!=null){
        var ep=new System.Drawing.Imaging.EncoderParameters(1);
        ep.Param[0]=new System.Drawing.Imaging.EncoderParameter(System.Drawing.Imaging.Encoder.Quality,quality);
        bmp.Save(ms,codec,ep);
      }else{
        bmp.Save(ms,System.Drawing.Imaging.ImageFormat.Jpeg);
      }
      return ms.Length>28000?null:Convert.ToBase64String(ms.ToArray());
    }
  }
  static string CaptureClickCrop(Point p,IntPtr win){
    try{
      double scale=1.0;
      try{uint dpi=GetDpiForWindow(win);if(dpi>0)scale=Math.Max(1.0,Math.Min(2.5,dpi/96.0));}catch(EntryPointNotFoundException){}
      int w=(int)Math.Round(260*scale),h=(int)Math.Round(170*scale),r=(int)Math.Round(18*scale);
      int left=p.x-w/2,top=p.y-h/2;
      using(var bmp=new System.Drawing.Bitmap(w,h,System.Drawing.Imaging.PixelFormat.Format24bppRgb)){
        using(var g=System.Drawing.Graphics.FromImage(bmp)){
          g.CopyFromScreen(left,top,0,0,new System.Drawing.Size(w,h),System.Drawing.CopyPixelOperation.SourceCopy);
          // Thin ring wider than typical 16-20px icons so the clicked glyph stays unobstructed.
          using(var pen=new System.Drawing.Pen(System.Drawing.Color.FromArgb(220,51,128,255),2)){
            g.DrawEllipse(pen,w/2-r,h/2-r,r*2,r*2);
          }
        }
        return EncodeJpeg(bmp,68L)??EncodeJpeg(bmp,45L);
      }
    }catch{return null;}
  }
  static Dictionary<string,object> ResolveFromPrior(IntPtr win,Point p,out double[] matchedBbox){
    matchedBbox=null;
    Dictionary<string,object> pre;
    if(!Prior.TryGetValue(win.ToInt64(),out pre)||pre==null||!pre.ContainsKey("elements"))return null;
    Rect wr;if(!GetWindowRect(win,out wr)||wr.right<=wr.left||wr.bottom<=wr.top)return null;
    double nx=(double)(p.x-wr.left)/(wr.right-wr.left);
    double ny=(double)(p.y-wr.top)/(wr.bottom-wr.top);
    var els=pre["elements"] as System.Collections.IEnumerable;
    if(els==null)return null;
    Dictionary<string,object> best=null;double bestArea=Double.MaxValue;
    double tol=0.005;
    foreach(var item in els){
      try{
        var t=item.GetType();
        var bp=t.GetProperty("boundsNorm");
        var b=bp!=null?bp.GetValue(item,null) as double[]:null;
        if(b==null||b.Length!=4||b[2]<=0||b[3]<=0)continue;
        if(nx<b[0]-tol||nx>b[0]+b[2]+tol||ny<b[1]-tol||ny>b[1]+b[3]+tol)continue;
        var np=t.GetProperty("name");var ip=t.GetProperty("automationId");var rp=t.GetProperty("role");
        string name=(np!=null?np.GetValue(item,null) as string:null)??"";
        string id=(ip!=null?ip.GetValue(item,null) as string:null)??"";
        string role=(rp!=null?rp.GetValue(item,null) as string:null)??"Button";
        if(name==""&&id=="")continue;
        if(role=="Window"||role=="Document"||role=="Pane"||role=="Group")continue;
        double area=b[2]*b[3];
        if(area>=0.25)continue;
        if(area<bestArea){
          bestArea=area;
          matchedBbox=b;
          best=new Dictionary<string,object>{{"automationId",id},{"name",name},{"controlType",role}};
        }
      }catch{}
    }
    return best;
  }
  static AutomationElement ResolveClickElement(Point p,IntPtr win,bool drag){
    var element=AutomationElement.FromPoint(new System.Windows.Point(p.x,p.y));
    bool needWalk=element==null||!InWindow(element);
    if(!needWalk&&!drag){
      try{
        var ec=element.Current;
        var eb=ec.BoundingRectangle;
        var rb=AutomationElement.FromHandle(win).Current.BoundingRectangle;
        if(IsCoarseType(ec.ControlType)||(rb.Width>0&&rb.Height>0&&eb.Width*eb.Height>0.5*rb.Width*rb.Height))needWalk=true;
      }catch{needWalk=true;}
    }
    if(needWalk){
      var rootEl=AutomationElement.FromHandle(win);
      var scopeEl=rootEl;
      if(IsBrowserProcess(ProcessName(win))){
        try{
          var doc=BestDocument(rootEl);
          if(doc!=null){
            var db=doc.Current.BoundingRectangle;
            if(db.Width>0&&db.Height>0&&db.Contains(p.x,p.y))scopeEl=doc;
          }
        }catch{}
      }
      var cache=new CacheRequest();
      foreach(var prop in new[]{AutomationElement.IsOffscreenProperty,AutomationElement.IsPasswordProperty,AutomationElement.BoundingRectangleProperty,AutomationElement.NameProperty,AutomationElement.AutomationIdProperty,AutomationElement.ControlTypeProperty})cache.Add(prop);
      AutomationElement bestNamed=null,bestAny=null;double namedArea=Double.MaxValue,anyArea=Double.MaxValue;
      foreach(AutomationElement candidate in VisibleControls(scopeEl,false,1600,cache)){
        try{
          var c=candidate.Cached;var b=c.BoundingRectangle;
          if(c.IsOffscreen||c.IsPassword||b.Width<=0||b.Height<=0||!b.Contains(p.x,p.y))continue;
          double candArea=b.Width*b.Height;
          if(candArea<anyArea){bestAny=candidate;anyArea=candArea;}
          if((c.Name??"")!=""||(c.AutomationId??"")!=""){if(candArea<namedArea){bestNamed=candidate;namedArea=candArea;}}
        }catch{}
      }
      if(bestNamed!=null)element=bestNamed;
      else if(bestAny!=null&&(element==null||!InWindow(element)))element=bestAny;
    }
    while(element!=null&&InWindow(element)&&element.Current.AutomationId==""&&element.Current.Name==""&&element.Current.ControlType!=ControlType.Edit&&element.Current.ControlType!=ControlType.Document)
      element=TreeWalker.ControlViewWalker.GetParent(element);
    return element;
  }
  static void Emit(string kind,AutomationElement e,string direction,object motion=null,int scrollDelta=0,string key=null,string[] modifiers=null,string button="left",double[] pointNorm=null,Point? clickPosition=null,uint clickTime=0,Dictionary<string,object> preTarget=null,object preDetails=null,string clickCrop=null) {
    if((e==null&&preTarget==null)||!Allowed(Window)||(preTarget==null&&!InWindow(e)))return;
    var t=preTarget??Target(e);
    if((string)t["automationId"]=="" && (string)t["name"]=="" && (string)t["controlType"]=="Document"){t["automationId"]="__document__";t["name"]="Canvas";}
    if((string)t["automationId"]=="" && (string)t["name"]=="" && (string)t["controlType"]!="Edit")return;
    var now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    string title=Label(Title(Window));
    string proc=ProcessName(Window);
    string url=BrowserUrl(Window,proc);
    object winObj=url!=null?(object)new {process=proc,title=title,url=url}:new {process=proc,title=title};
    var row=new Dictionary<string,object>{{"eventId",Guid.NewGuid().ToString()},{"event",kind},{"target",t},{"window",winObj},{"timestamp",now}};
    if(!Follow){
    Dictionary<string,object> pre;Prior.TryGetValue(Window.ToInt64(),out pre);
    row["capture"]=new Dictionary<string,object>{{"surface","uia"},{"preState",pre},{"postState",null},{"details",preDetails??Details(e)},{"env",new {os=Environment.OSVersion.ToString(),dpi=(int?)null,resolution=new int[]{Screen.PrimaryScreen.Bounds.Width,Screen.PrimaryScreen.Bounds.Height},monitorCount=Screen.AllScreens.Length,locale=System.Globalization.CultureInfo.CurrentCulture.Name}}};
    if(!String.IsNullOrEmpty(clickCrop))row["clickCrop"]=clickCrop;
    }
    if(direction!=null)row["direction"]=direction;
    if(motion!=null)row["motion"]=motion;
    if(pointNorm!=null)row["pointNorm"]=pointNorm;
    row["modifiers"]=modifiers??Modifiers();row["button"]=button;if(key!=null)row["key"]=key;
    if(kind=="scroll")row["scrollDelta"]=new int[]{0,Math.Max(-12000,Math.Min(12000,scrollDelta))};
    if(kind=="click"){
      string signature=button+Json.Serialize(t);
      if(PendingClick!=null&&PendingClickWindow==Window&&PendingClickTarget==signature&&PendingClickPosition.HasValue&&clickPosition.HasValue&&IsDoubleClick(PendingClickPosition.Value,PendingClickTime,clickPosition.Value,clickTime)){
        row["event"]="doubleClick";
        row["eventId"]=PendingClick["eventId"];
        if(row.ContainsKey("capture")&&PendingClick.ContainsKey("capture"))((Dictionary<string,object>)row["capture"])["preState"]=((Dictionary<string,object>)PendingClick["capture"])["preState"];
        PendingClick=null;
        DispatchStep(Window,now,row);
      }else{
        FlushPendingClick();
        PendingClick=row;
        PendingClickWindow=Window;
        PendingClickAt=now;
        PendingClickTarget=signature;
        PendingClickPosition=clickPosition;
        PendingClickTime=clickTime;
      }
      return;
    }
    FlushPendingClick();
    DispatchStep(Window,now,row);
  }
  static void FlushPendingClick(){
    if(PendingClick==null)return;
    DispatchStep(PendingClickWindow,PendingClickAt,PendingClick);
    PendingClick=null;
  }
  static void DispatchStep(IntPtr window,long timestamp,Dictionary<string,object> row){
    if(!Follow)Enrich.Add(Tuple.Create(timestamp+400,window,row));
    // Follow checks only numeric shape dimensions locally. The app sends
    // the matched step ID to the class, never the student's dimensions.
    else if(Object.Equals(row["event"],"dragDrop")&&ProcessName(window).Equals("Figma",StringComparison.OrdinalIgnoreCase)){
      row["figmaSize"]=FigmaSize(window);
    }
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
      if(root!=IntPtr.Zero&&root!=GetForegroundWindow())root=PaintEditor(root,value.point);
      bool overlay=!RecordAll&&IsGuideOverlay(root)&&PointInWindow(Window,value.point);
      if(!StopRequested&&Pending.Count<200&&(RecordAll?(InSelectedDisplay(value.point)&&Allowed(root)):(root==Window||overlay)))Pending.Enqueue(Tuple.Create(m,value,overlay?Window:root,m==0x200?null:Modifiers()));
    }
    if(m==0x202||m==0x208)MouseHeld=false;
    return CallNextHookEx(Hook,code,message,data);
  }
  static IntPtr OnKey(int code,IntPtr message,IntPtr data) {
    if(code>=0) {
      int key=Marshal.ReadInt32(data),m=message.ToInt32();
      bool down=m==0x100||m==0x104,up=m==0x101||m==0x105,alt=(GetAsyncKeyState(0x12)&0x8000)!=0&&(GetAsyncKeyState(0x11)&0x8000)==0;
      if((key==0x26||key==0x28)&&(alt||ScrollUpDown||ScrollDownDown)) {
        bool chat=alt&&CanScrollChat;
        if(key==0x26) {
          if(down&&alt&&chat&&!ScrollUpDown){ScrollUpDown=true;QueueHotkey(-1,IntPtr.Zero);}
          if(up){bool was=ScrollUpDown;ScrollUpDown=false;if((alt&&chat)||was)return new IntPtr(1);}
        } else {
          if(down&&alt&&chat&&!ScrollDownDown){ScrollDownDown=true;QueueHotkey(1,IntPtr.Zero);}
          if(up){bool was=ScrollDownDown;ScrollDownDown=false;if((alt&&chat)||was)return new IntPtr(1);}
        }
        if(down&&alt&&chat)return new IntPtr(1);
      }
      if(key==0x4C) {
        if(down&&alt) {
          if(!ShortcutDown){ShortcutDown=true;if(ChatProcess>0)AllowSetForegroundWindow(ChatProcess);QueueHotkey(0,GetForegroundWindow());}
          return new IntPtr(1);
        }
        if(up&&ShortcutDown){ShortcutDown=false;return new IntPtr(1);}
      }
    }
    return CallNextHookEx(Hook,code,message,data);
  }
  static void QueueHotkey(int scroll,IntPtr foreground){
    if(HotkeyEvents.Count>=32)return;
    HotkeyEvents.Enqueue(Tuple.Create(scroll,foreground));HotkeySignal.Set();
  }
  static IntPtr ChatHandle;
  static int ChatProcess;
  static bool FocusWindow(IntPtr targetHwnd){
    var fg=GetForegroundWindow();
    if(fg==targetHwnd)return true;
    uint unused;
    uint fgTid=fg!=IntPtr.Zero?GetWindowThreadProcessId(fg,out unused):0;
    uint curTid=GetCurrentThreadId();
    uint tgtTid=GetWindowThreadProcessId(targetHwnd,out unused);
    bool attachedFg=fgTid!=0&&fgTid!=curTid&&AttachThreadInput(curTid,fgTid,true);
    bool attachedTarget=tgtTid!=0&&tgtTid!=curTid&&tgtTid!=fgTid&&AttachThreadInput(curTid,tgtTid,true);
    try{return IsWindowVisible(targetHwnd)&&SetForegroundWindow(targetHwnd);}
    finally{
      if(attachedTarget)AttachThreadInput(curTid,tgtTid,false);
      if(attachedFg)AttachThreadInput(curTid,fgTid,false);
    }
  }
  static void HotkeyWorker(){
    while(true){
      HotkeySignal.WaitOne(200);
      if(HotkeyEvents.Count==0)CanScrollChat=ChatVisible()&&!ChatFocused();
      while(HotkeyEvents.Count>0){
        var item=HotkeyEvents.Dequeue();var h=item.Item2;
        if(item.Item1==0){
          object context=null;
          try{if(Allowed(h))context=new {handle=h.ToInt64().ToString(),title=Label(Title(h)),process=ProcessName(h)};}catch{}
          Write(new {kind="hotkey",context=context,fromChat=h==ChatHandle});
          // Use the already running helper. Do not wait for a second process
          // to start while the student is typing, or follow a later app switch.
          if(ChatHandle!=IntPtr.Zero&&h!=ChatHandle){
            var deadline=Stopwatch.StartNew();
            while(deadline.ElapsedMilliseconds<200){
              var current=GetForegroundWindow();
              if(current!=IntPtr.Zero&&current!=h)break;
              uint pid;
              if(IsWindowVisible(ChatHandle)&&GetWindowThreadProcessId(ChatHandle,out pid)!=0&&pid==ChatProcess){
                FocusWindow(ChatHandle);
                if(GetForegroundWindow()==ChatHandle)break;
              }
              Thread.Sleep(1);
            }
          }
        }
        else if(CanScrollChat)Write(new {kind="chat-scroll",direction=item.Item1<0?"up":"down"});
      }
    }
  }
  static string ShortcutName(int key,bool command){
    if(key>=112&&key<=123)return "F"+(key-111);
    if(command&&((key>=65&&key<=90)||(key>=48&&key<=57)))return ((char)key).ToString();
    switch(key){
      case 46:return "Delete";case 27:return "Escape";case 9:return "Tab";case 13:return "Enter";
      case 33:return "PageUp";case 34:return "PageDown";case 35:return "End";case 36:return "Home";
      case 37:return "ArrowLeft";case 38:return "ArrowUp";case 39:return "ArrowRight";case 40:return "ArrowDown";
      case 107:case 187:return command?"Plus":null;
      case 109:case 189:return command?"Minus":null;
      default:return null;
    }
  }
  static IntPtr OnRecordKey(int code,IntPtr message,IntPtr data){
    if(code>=0&&!StopRequested&&(message.ToInt32()==0x100||message.ToInt32()==0x104)){
      int key=Marshal.ReadInt32(data);var h=GetForegroundWindow();
      if((RecordAll?(Allowed(h)&&WindowInSelectedDisplay(h)):h==Window)&&Shortcuts.Count<50){
        bool ctrl=(GetAsyncKeyState(17)&0x8000)!=0,alt=(GetAsyncKeyState(18)&0x8000)!=0;
        bool command=(ctrl||alt||Down(91)||Down(92))&&!(ctrl&&Down(165));
        bool ownShortcut=alt&&!ctrl&&(key==71||key==72||key==76||((GetAsyncKeyState(16)&0x8000)!=0&&(key==82||key==83||key==79||key==75)));
        string keyName=ShortcutName(key,command);
        if(!ownShortcut&&keyName!=null)Shortcuts.Enqueue(Tuple.Create(h,keyName,Modifiers()));
      }
      bool altGrTyping=(GetAsyncKeyState(17)&0x8000)!=0&&(GetAsyncKeyState(165)&0x8000)!=0;
      if((key==8||key==32||(key>=0x30&&key<=0x5A)||(key>=186&&key<=222))&&(altGrTyping||((GetAsyncKeyState(17)&0x8000)==0&&(GetAsyncKeyState(18)&0x8000)==0))&&(RecordAll?(Allowed(h)&&WindowInSelectedDisplay(h)):h==Window)){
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
    IntPtr observedWindow=IntPtr.Zero;
    timer.Tick+=(s,a)=>{
      try {
        long tick=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        while(Pending.Count>0) {
          var item=Pending.Dequeue();
          if(item.Item1==0x201||item.Item1==0x204||item.Item1==0x207){
            Pressed=item;PressedTarget=null;PressedDetails=null;PressedCrop=null;
            Stroke.Clear();Stroke.Add(item.Item2.point);
            if(!Follow){
              if(RecordAll)Window=item.Item3;
              // Grab crop before slow cross-process UIA walks so dropdown menus are still open; discard for password fields or exact UIA controls.
              string instantCrop=Allowed(Window)?CaptureClickCrop(item.Item2.point,Window):null;
              try{
                var downEl=ResolveClickElement(item.Item2.point,Window,false);
                if(downEl!=null&&InWindow(downEl)){
                  if(downEl.Current.IsPassword){instantCrop=null;}
                  else{
                    var dt=Target(downEl);
                    string dType=(string)dt["controlType"];
                    string dName=(string)dt["name"];
                    string dId=(string)dt["automationId"];
                    var deb=downEl.Current.BoundingRectangle;
                    var drb=AutomationElement.FromHandle(Window).Current.BoundingRectangle;
                    bool dHuge=drb.Width>0&&drb.Height>0&&deb.Width*deb.Height>0.5*drb.Width*drb.Height;
                    bool dCoarse=dType=="Window"||dType=="Document"||dType=="Pane"||dType=="Custom"||dType=="Group"||dType=="ToolBar"||dType=="Image"||dHuge||(dName==""&&dId=="");
                    if(!dCoarse&&(dName!=""||dId!="")){
                      PressedTarget=dt;
                      PressedDetails=Details(downEl);
                    }else{
                      double[] priorBbox;
                      var priorTarget=ResolveFromPrior(Window,item.Item2.point,out priorBbox);
                      if(priorTarget!=null){
                        PressedTarget=priorTarget;
                        PressedDetails=new {className="",ancestors=new object[0],supportedPatterns=new string[0],enabled=true,bboxNorm=priorBbox,appVersion=AppVersion(Window)};
                      }else{
                        PressedCrop=instantCrop;
                      }
                    }
                  }
                }else if(downEl==null){
                  double[] priorBbox;
                  var priorTarget=ResolveFromPrior(Window,item.Item2.point,out priorBbox);
                  if(priorTarget!=null){
                    PressedTarget=priorTarget;
                    PressedDetails=new {className="",ancestors=new object[0],supportedPatterns=new string[0],enabled=true,bboxNorm=priorBbox,appVersion=AppVersion(Window)};
                  }else{
                    PressedCrop=instantCrop;
                  }
                }
              }catch{PressedCrop=null;}
            }
            continue;
          }
          if(item.Item1==0x200){if(Pressed!=null&&Stroke.Count<255)Stroke.Add(item.Item2.point);continue;}
          var finish=item.Item2.point;bool drag=false;int message=item.Item1;
          Dictionary<string,object> savedTarget=null;object savedDetails=null;string savedCrop=null;
          if(message==0x202||message==0x205||message==0x208){if(Pressed==null)continue;var down=Pressed;Pressed=null;savedTarget=PressedTarget;savedDetails=PressedDetails;savedCrop=PressedCrop;PressedTarget=null;PressedDetails=null;PressedCrop=null;if(down.Item3!=item.Item3)continue;drag=(message==0x202||message==0x208)&&(Math.Abs(finish.x-down.Item2.point.x)+Math.Abs(finish.y-down.Item2.point.y)>8||Stroke.Exists(pt=>Math.Abs(pt.x-down.Item2.point.x)+Math.Abs(pt.y-down.Item2.point.y)>8));item=down;}
          var p=item.Item2.point;if(RecordAll)Window=item.Item3;
          if(item.Item1==0x20A){
            string sdir=(short)(item.Item2.mouseData>>16)>0?"up":"down";
            if(Window==LastScrollWin&&sdir==LastScrollDir&&tick-LastScroll<450&&
               !ProcessName(Window).Equals("Figma",StringComparison.OrdinalIgnoreCase))continue;
            LastScroll=tick;LastScrollWin=Window;LastScrollDir=sdir;
          }
          if(!drag&&message!=0x20A&&savedTarget!=null){
            Emit(item.Item1==0x204?"rightClick":"click",null,null,null,0,null,item.Item4,item.Item1==0x207?"middle":item.Item1==0x204?"right":"left",null,p,item.Item2.time,savedTarget,savedDetails,null);
            continue;
          }
          var element=ResolveClickElement(p,Window,drag||message==0x20A);
          object motion=null;
          if(drag){
            Stroke.Add(finish);
            while(element!=null&&(!Stroke.TrueForAll(pt=>element.Current.BoundingRectangle.Contains(pt.x,pt.y))||(element.Current.AutomationId==""&&element.Current.Name==""&&element.Current.ControlType!=ControlType.Document)))element=TreeWalker.ControlViewWalker.GetParent(element);
            if(element==null||!InWindow(element))continue;var b=element.Current.BoundingRectangle;if(b.Width<=0||b.Height<=0)continue;
            var points=new List<double[]>();foreach(var pt in Stroke)points.Add(new double[]{Unit((pt.x-b.X)/b.Width),Unit((pt.y-b.Y)/b.Height)});
            motion=new {points=points,start=new double[]{Unit((p.x-b.X)/b.Width),Unit((p.y-b.Y)/b.Height)},end=new double[]{Unit((finish.x-b.X)/b.Width),Unit((finish.y-b.Y)/b.Height)}};
          }
          if(message==0x20A){var container=element;while(container!=null&&InWindow(container)){object pattern;if(container.TryGetCurrentPattern(ScrollPattern.Pattern,out pattern)){element=container;break;}container=TreeWalker.ControlViewWalker.GetParent(container);}}
          double[] pointNorm=null;
          bool coarse=false;
          if(message==0x20A&&element!=null&&ProcessName(Window).Equals("Figma",StringComparison.OrdinalIgnoreCase)){
            var box=element.Current.BoundingRectangle;
            if(box.Width>0&&box.Height>0)pointNorm=new[]{Unit((p.x-box.X)/box.Width),Unit((p.y-box.Y)/box.Height)};
          }
          if(!drag&&message!=0x20A){
            if(element==null)coarse=true;
            else{
              try{
                var c=element.Current;
                var eb=c.BoundingRectangle;
                var rb=AutomationElement.FromHandle(Window).Current.BoundingRectangle;
                bool huge=rb.Width>0&&rb.Height>0&&eb.Width*eb.Height>0.5*rb.Width*rb.Height;
                coarse=IsCoarseType(c.ControlType)||c.ControlType==ControlType.ToolBar||c.ControlType==ControlType.Image||huge||(c.AutomationId==""&&c.Name=="");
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
          Emit(drag?"dragDrop":item.Item1==0x20A?"scroll":item.Item1==0x204?"rightClick":"click",element,item.Item1==0x20A?((short)(item.Item2.mouseData>>16)>0?"up":"down"):null,motion,item.Item1==0x20A?(short)(item.Item2.mouseData>>16):0,null,item.Item4,item.Item1==0x207?"middle":item.Item1==0x204?"right":"left",pointNorm,p,item.Item2.time,null,null,coarse?savedCrop:null);
        }
        while(Shortcuts.Count>0){var command=Shortcuts.Dequeue();if(RecordAll)Window=command.Item1;var focused=AutomationElement.FocusedElement;if(focused!=null&&InWindow(focused))Emit("keypress",focused,null,null,0,command.Item2,command.Item3);}
        while(TypedPending.Count>0){
          var h=TypedPending.Dequeue();if(RecordAll)Window=h;
          var focused=AutomationElement.FocusedElement;
          if(focused!=null&&(focused.Current.ControlType==ControlType.Edit||focused.Current.ControlType==ControlType.ComboBox||focused.Current.ControlType==ControlType.Document))Emit("type",focused,null);
        }
        if(StopRequested||(PendingClick!=null&&tick-PendingClickAt>=SystemInformation.DoubleClickTime))FlushPendingClick();
        for(int i=Enrich.Count-1;i>=0;i--){var item=Enrich[i];if(tick>=item.Item1||StopRequested){try{var post=State(item.Item2);
          if(Object.Equals(item.Item3["event"],"dragDrop")&&ProcessName(item.Item2).Equals("Figma",StringComparison.OrdinalIgnoreCase)){
            string size=FigmaSize(item.Item2);
            var labels=(List<string>)post["visibleNames"];
            if(size!=null&&labels.Count<350)labels.Add(size);
          }
          ((Dictionary<string,object>)item.Item3["capture"])["postState"]=post;Prior[item.Item2.ToInt64()]=post;Write(new {kind="enrichment",step=item.Item3});}catch{}Enrich.RemoveAt(i);}}
        if(StopRequested){Application.ExitThread();return;}
        var foreground=GetForegroundWindow();
        var observed=(RecordAll?Allowed(foreground):foreground==Window)?foreground:IntPtr.Zero;
        if(observed!=observedWindow){
          observedWindow=observed;
          Write(new {kind="recording-scope",process=observed!=IntPtr.Zero?ProcessName(observed):""});
        }
        if(observed!=IntPtr.Zero) {
          if(RecordAll)Window=foreground;
          if(!Follow&&tick-lastSnapshot>1200){
            foreach(var previous in new List<long>(Prior.Keys))if(!IsWindow(new IntPtr(previous)))Prior.Remove(previous);
            if(Prior.Count>=64&&!Prior.ContainsKey(Window.ToInt64()))Prior.Clear();
            Prior[Window.ToInt64()]=State(Window);lastSnapshot=tick;
          }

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
  const int locationScanLimit=1600;
  static AutomationElement Disambiguate(List<AutomationElement> candidates,Dictionary<string,string> target,AutomationElement root){
    if(candidates.Count==1)return candidates[0];
    string rawBounds,rawAncestors;
    var ancestors=target.TryGetValue("ancestors",out rawAncestors)?Json.Deserialize<string[]>(rawAncestors):new string[0];
    var coords=target.TryGetValue("bbox",out rawBounds)?Json.Deserialize<double[]>(rawBounds):new double[0];
    var window=root.Current.BoundingRectangle;
    if(ancestors.Length==0&&coords.Length!=4)return null;
    AutomationElement best=null;
    double bestScore=Double.NegativeInfinity,secondScore=Double.NegativeInfinity;
    foreach(var candidate in candidates){
      try{
        var control=candidate.Current;
        if(!control.IsEnabled)continue;
        double score=0;
        var parent=candidate;
        for(int i=0;i<ancestors.Length&&i<5;i++){
          parent=TreeWalker.ControlViewWalker.GetParent(parent);
          if(parent==null)break;
          if(ancestors[i]!=""&&String.Equals(TargetLabel(parent.Current),ancestors[i],StringComparison.OrdinalIgnoreCase))score+=2;
        }
        var bounds=control.BoundingRectangle;
        if(coords.Length==4&&!bounds.IsEmpty&&!window.IsEmpty&&window.Width>0&&window.Height>0){
          var x=(bounds.X+bounds.Width/2-window.X)/window.Width-coords[0]-coords[2]/2;
          var y=(bounds.Y+bounds.Height/2-window.Y)/window.Height-coords[1]-coords[3]/2;
          score-=Math.Sqrt(x*x+y*y);
        }
        if(score>bestScore){secondScore=bestScore;bestScore=score;best=candidate;}
        else if(score>secondScore)secondScore=score;
      }catch{}
    }
    return bestScore>=-0.30&&bestScore-secondScore>=0.08?best:null;
  }
  static AutomationElement Locate(Dictionary<string,string> t,out string strategy) {
    var root=AutomationElement.FromHandle(Window);
    if(t["controlType"]=="Window"){
      try{if((t["name"]==""||root.Current.Name==t["name"])&&(t["automationId"]==""||root.Current.AutomationId==t["automationId"])){strategy="window";return root;}}catch{}
    }
    if(t["automationId"]!=""&&t["automationId"]!="__document__"){
      try{
        var search=new AndCondition(new PropertyCondition(AutomationElement.AutomationIdProperty,t["automationId"]),
          new PropertyCondition(AutomationElement.IsOffscreenProperty,false),new PropertyCondition(AutomationElement.IsPasswordProperty,false));
        var exact=new List<AutomationElement>();
        foreach(AutomationElement candidate in root.FindAll(TreeScope.Descendants,search))
          if(candidate.Current.ControlType.ProgrammaticName=="ControlType."+t["controlType"])exact.Add(candidate);
        if(exact.Count>1&&t["name"]!=""){
          var named=exact.FindAll(candidate=>String.Equals(TargetLabel(candidate.Current),t["name"],StringComparison.OrdinalIgnoreCase));
          if(named.Count>0)exact=named;
        }
        if(exact.Count>0){var match=Disambiguate(exact,t,root);strategy=match==null?null:"automationId";return match;}
      }catch{}
    }
    var scope=BrowserScope(Window,root);
    if(t["automationId"]=="__document__" && t["controlType"]=="Document" && scope!=root){strategy="document-viewport";return scope;}
    var cache=new CacheRequest();
    foreach(var prop in new[]{AutomationElement.IsOffscreenProperty,AutomationElement.IsPasswordProperty,AutomationElement.ControlTypeProperty,AutomationElement.NameProperty,AutomationElement.AutomationIdProperty,AutomationElement.BoundingRectangleProperty})cache.Add(prop);
    var all=new List<AutomationElement>(VisibleControls(scope,false,locationScanLimit,cache));
    if(scope!=root)all.AddRange(VisibleControls(root,true,400,cache));
    if(t["automationId"]=="__document__" && t["controlType"]=="Document") {
      AutomationElement best=null;double bestArea=0;
      foreach(AutomationElement e in all) {
        try {
          var c=e.Cached;if(c.IsOffscreen || c.IsPassword || c.ControlType!=ControlType.Document)continue;
          var b=c.BoundingRectangle;double area=b.Width*b.Height;
          if(b.Width>0 && b.Height>0 && area>bestArea){best=e;bestArea=area;}
        } catch {}
      }
      strategy=best!=null?"document-viewport":null;
      return best;
    }
    var ids=new List<AutomationElement>();var names=new List<AutomationElement>();var anyTypeNames=new List<AutomationElement>();
    var unidentifiedEdits=new List<AutomationElement>();
    AutomationElement bestDoc=scope!=root?scope:null;double bestDocArea=0;
    if(bestDoc!=null){try{var sb=bestDoc.Current.BoundingRectangle;if(sb.Width>0&&sb.Height>0)bestDocArea=sb.Width*sb.Height;}catch{}}
    foreach(AutomationElement e in all) {
      try {
        var c=e.Cached;if(c.IsOffscreen || c.IsPassword)continue;
        if(c.ControlType==ControlType.Document){var db=c.BoundingRectangle;double da=db.Width*db.Height;if(db.Width>0&&db.Height>0&&da>bestDocArea){bestDoc=e;bestDocArea=da;}}
        string name=t["name"]==""?"":(c.ControlType==ControlType.Edit?TargetLabel(e.Current):TargetLabel(c));
        if(t["name"]!="" && String.Equals(name,t["name"],StringComparison.OrdinalIgnoreCase))anyTypeNames.Add(e);
        if(c.ControlType.ProgrammaticName!="ControlType."+t["controlType"])continue;
        if(t["automationId"]!="" && c.AutomationId==t["automationId"])ids.Add(e);
        if(t["name"]!="" && String.Equals(name,t["name"],StringComparison.OrdinalIgnoreCase))names.Add(e);
        if(t["automationId"]==""&&t["name"]==""&&c.ControlType==ControlType.Edit)unidentifiedEdits.Add(e);
      } catch {}
    }
    AutomationElement found=null;strategy=null;
    if(ids.Count==1){found=ids[0];strategy="automationId";}
    else if(ids.Count>1&&t["name"]!=""){
      foreach(var candidate in ids){
        if(!String.Equals(TargetLabel(candidate.Current),t["name"],StringComparison.OrdinalIgnoreCase))continue;
        if(found!=null){found=null;break;}
        found=candidate;
      }
      if(found==null)found=Disambiguate(ids,t,root);
      if(found!=null)strategy="id-and-name";
    }
    else if(unidentifiedEdits.Count==1){found=unidentifiedEdits[0];strategy="unique-edit";}
    else if(ids.Count==0 && names.Count>0){found=Disambiguate(names,t,root);if(found!=null)strategy="role-name";}
    else if(ids.Count==0 && names.Count==0 && anyTypeNames.Count==1){found=anyTypeNames[0];strategy="name-fallback";}
    else if(ids.Count==0 && anyTypeNames.Count>1){
      var interactive=anyTypeNames.FindAll(candidate=>SnapshotControl(candidate.Current.ControlType));
      found=Disambiguate(interactive.Count>0?interactive:anyTypeNames,t,root);
      if(found!=null)strategy="name-context";
    }
    else if(ids.Count==0 && bestDoc!=null && (t["controlType"]=="Group" || t["controlType"]=="WebArea" || t["controlType"]=="Document")){found=bestDoc;strategy="document-viewport";}
    return found;
  }
  static Dictionary<string,string> DecodeTarget(string data){return Json.Deserialize<Dictionary<string,string>>(Encoding.UTF8.GetString(Convert.FromBase64String(data)));}
  static bool HasOffscreenTarget(Dictionary<string,string> target){
    if(target["automationId"]==""||target["automationId"]=="__document__")return false;
    try{
      var condition=new AndCondition(new PropertyCondition(AutomationElement.AutomationIdProperty,target["automationId"]),new PropertyCondition(AutomationElement.IsOffscreenProperty,true));
      var candidate=AutomationElement.FromHandle(Window).FindFirst(TreeScope.Descendants,condition);
      return candidate!=null&&!candidate.Current.IsPassword&&candidate.Current.ControlType.ProgrammaticName=="ControlType."+target["controlType"];
    }catch{return false;}
  }
  static void Resolve(string data){
    string strategy;var target=DecodeTarget(data);var found=Locate(target,out strategy);
    Rect wr;bool hasWr=GetWindowRect(Window,out wr);
    object winBounds=hasWr?new {x=wr.left,y=wr.top,width=wr.right-wr.left,height=wr.bottom-wr.top}:null;
    if(found==null){
      string reason=HasOffscreenTarget(target)?"Scroll until the target is visible, then press Alt+L and ask again.":"Target is not visible or is ambiguous.";
      Write(new {resolved=false,reason=reason,windowBounds=winBounds});return;
    }
    var r=found.Current.BoundingRectangle;
    Write(new {resolved=true,strategy=strategy,bounds=new {x=r.X,y=r.Y,width=r.Width,height=r.Height},windowBounds=winBounds});
  }
  static bool MatchesModifiers(Dictionary<string,object> gesture,string[] modifiers){
    if(gesture==null||!gesture.ContainsKey("modifiers"))return true;
    var expected=gesture["modifiers"] as System.Collections.ArrayList;if(expected==null)return true;
    var held=new List<string>(modifiers);foreach(var value in expected)if(!held.Contains((string)value))return false;return true;
  }
  static System.Windows.Point? DragWaypoint(Dictionary<string,object> gesture,System.Windows.Rect bounds){
    var points=gesture.ContainsKey("points")?gesture["points"] as System.Collections.ArrayList:null;
    if(points==null||points.Count<3)return null;
    var trace=new List<System.Windows.Point>();
    foreach(var pair in points){
      var coordinates=pair as System.Collections.ArrayList;
      if(coordinates==null||coordinates.Count!=2)return null;
      trace.Add(new System.Windows.Point(bounds.X+Convert.ToDouble(coordinates[0])*bounds.Width,bounds.Y+Convert.ToDouble(coordinates[1])*bounds.Height));
    }
    var start=trace[0];
    var line=trace[trace.Count-1]-start;
    double longest=28;
    System.Windows.Point? waypoint=null;
    foreach(var point in trace){
      double position=line.LengthSquared>0?Unit(((point-start)*line)/line.LengthSquared):0;
      double deviation=(point-(start+line*position)).Length;
      if(deviation>longest){longest=deviation;waypoint=point;}
    }
    return waypoint;
  }
  static void Watch(string data,string action,string gestureData){
    var gesture=gestureData==null?null:Json.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(Convert.FromBase64String(gestureData)));
     Point? dragStart=null;
    bool dragMoved=false,waypointReached=false;
    System.Windows.Point? waypoint=null;
    Point? firstClickPosition=null;
    uint firstClickTime=0;
    var target=DecodeTarget(data);
    var bboxNorm=gesture!=null&&gesture.ContainsKey("bboxNorm")?gesture["bboxNorm"] as System.Collections.ArrayList:null;
    bool forceWindowBounds=gesture!=null&&gesture.ContainsKey("forceWindowBounds")&&Object.Equals(gesture["forceWindowBounds"],true);
    string strategy=null;AutomationElement element=null;
    if(!(forceWindowBounds&&bboxNorm!=null&&bboxNorm.Count==4))element=Locate(target,out strategy);
    bool useBbox=forceWindowBounds||element==null||(strategy=="document-viewport"&&action!="dragDrop"&&action!="scroll"&&bboxNorm!=null&&bboxNorm.Count==4);
    System.Windows.Rect bounds;
    if(!useBbox){bounds=element.Current.BoundingRectangle;}
    else if(bboxNorm!=null&&bboxNorm.Count==4){
      Rect wr;if(!GetWindowRect(Window,out wr)||wr.right<=wr.left||wr.bottom<=wr.top)throw new Exception("Target missing");
      double nx=Convert.ToDouble(bboxNorm[0]),ny=Convert.ToDouble(bboxNorm[1]),nw=Convert.ToDouble(bboxNorm[2]),nh=Convert.ToDouble(bboxNorm[3]);
      bounds=new System.Windows.Rect(wr.left+nx*(wr.right-wr.left),wr.top+ny*(wr.bottom-wr.top),Math.Max(1,nw*(wr.right-wr.left)),Math.Max(1,nh*(wr.bottom-wr.top)));
    } else {throw new Exception("Target missing");}
    bool precise=action=="dragDrop"&&gesture!=null&&gesture.ContainsKey("preciseShape")&&Object.Equals(gesture["preciseShape"],true);
    string expectedSize=precise&&gesture.ContainsKey("expectedSize")?gesture["expectedSize"] as string:null;
    long verifyAt=0;
    bool keyboard=action=="keypress"||action=="type"||precise;
    var hooksReady=new ManualResetEventSlim();
    var hookThread=new Thread(()=>{
      using(var lifetime=new System.Windows.Forms.Timer()){
        lifetime.Interval=30;
        lifetime.Tick+=(sender,eventArgs)=>{if(StopRequested)Application.ExitThread();};
        Hook=SetWindowsHookEx(14,Callback,GetModuleHandle(null),0);
        if(keyboard)KeyboardHook=SetWindowsHookEx(13,RecordKeyCallback,GetModuleHandle(null),0);
        hooksReady.Set();
        try{if(Hook!=IntPtr.Zero&&(!keyboard||KeyboardHook!=IntPtr.Zero)){lifetime.Start();Application.Run();}}
        finally{if(Hook!=IntPtr.Zero)UnhookWindowsHookEx(Hook);if(KeyboardHook!=IntPtr.Zero)UnhookWindowsHookEx(KeyboardHook);}
      }
    }){IsBackground=true};
    hookThread.SetApartmentState(ApartmentState.STA);
    hookThread.Start();
    if(!hooksReady.Wait(3000)||Hook==IntPtr.Zero||(keyboard&&KeyboardHook==IntPtr.Zero)){
      StopRequested=true;
      throw new Exception("Input observer unavailable");
    }
    hooksReady.Dispose();
    var timer=new System.Windows.Forms.Timer();timer.Interval=40;int misses=0;
    long lastPosCheck=0;
    System.Windows.Rect lastEmitted=bounds;
    timer.Tick+=(s,a)=>{
      try{
        if(verifyAt>0){
          while(Pending.Count>0)Pending.Dequeue();
          while(Shortcuts.Count>0)Shortcuts.Dequeue();
          while(TypedPending.Count>0)TypedPending.Dequeue();
          long tick=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
          if(tick<verifyAt)return;
          verifyAt=tick+700;
          if(!IsWindowVisible(Window)){Write(new {kind="target-lost"});Application.ExitThread();return;}
          string actual=FigmaSize(Window);
          if(actual==expectedSize||(actual!=null&&actual.StartsWith(expectedSize+" X",StringComparison.Ordinal))){Write(new {kind="gesture-completed"});Application.ExitThread();return;}
          Write(new {kind="size-mismatch",actual=actual});
          return;
        }
        // A tool shortcut or a changed viewport invalidates the toolbar snapshot.
        if(precise&&(TypedPending.Count>0||Shortcuts.Count>0)){
          Write(new {kind="target-lost"});Application.ExitThread();return;
        }
        while(TypedPending.Count>0){var inputWindow=TypedPending.Dequeue();if(action=="type"&&inputWindow==Window){var focused=AutomationElement.FocusedElement;if(focused!=null&&InWindow(focused)&&Editable(focused.Current.ControlType)&&!focused.Current.IsPassword){Write(new {kind="gesture-completed"});Application.ExitThread();return;}}}
        while(Shortcuts.Count>0){var command=Shortcuts.Dequeue();if(action=="keypress"&&gesture!=null&&gesture.ContainsKey("key")&&(string)gesture["key"]==command.Item2&&MatchesModifiers(gesture,command.Item3)){Write(new {kind="gesture-completed"});Application.ExitThread();return;}}
        while(Pending.Count>0){var item=Pending.Dequeue();var p=item.Item2.point;
          if(item.Item1==0x200){
            if(dragStart.HasValue){
              var position=new System.Windows.Point(p.x,p.y);
              dragMoved=dragMoved||(position-new System.Windows.Point(dragStart.Value.x,dragStart.Value.y)).Length>=16;
              waypointReached=waypointReached||(waypoint.HasValue&&(position-waypoint.Value).Length<=44);
            }
            continue;
          }
          bool completed=false;
          if(action!="dragDrop"&&!MatchesModifiers(gesture,item.Item4))continue;
          if(action=="scroll"&&item.Item1==0x20A&&(bounds.Contains(p.x,p.y)||item.Item3==Window))completed=gesture==null||!gesture.ContainsKey("direction")||(string)gesture["direction"]==((short)(item.Item2.mouseData>>16)>0?"up":"down");
          else if(action=="dragDrop"&&gesture!=null){
            var start=gesture.ContainsKey("start")?gesture["start"] as System.Collections.ArrayList:null;
            var end=gesture.ContainsKey("end")?gesture["end"] as System.Collections.ArrayList:null;
            if(start!=null&&end!=null&&start.Count>=2&&end.Count>=2){
              double sx=bounds.X+Convert.ToDouble(start[0])*bounds.Width,sy=bounds.Y+Convert.ToDouble(start[1])*bounds.Height,ex=bounds.X+Convert.ToDouble(end[0])*bounds.Width,ey=bounds.Y+Convert.ToDouble(end[1])*bounds.Height;
              if(precise&&item.Item1==0x20A){Write(new {kind="target-lost"});Application.ExitThread();return;}
              double tolerance=gesture.ContainsKey("precisePicker")&&Object.Equals(gesture["precisePicker"],true)?6:precise?Math.Max(4,Math.Min(12,Math.Min(Math.Abs(ex-sx),Math.Abs(ey-sy))*0.08)):56;
              bool middle=gesture.ContainsKey("button")&&(string)gesture["button"]=="middle";
              if(item.Item1==(middle?0x207:0x201)){
                dragStart=MatchesModifiers(gesture,item.Item4)&&Math.Abs(p.x-sx)<=tolerance&&Math.Abs(p.y-sy)<=tolerance?(Point?)p:null;
                if(precise&&!dragStart.HasValue){Write(new {kind="target-lost"});Application.ExitThread();return;}
                dragMoved=false;waypointReached=false;
                waypoint=dragStart.HasValue?DragWaypoint(gesture,bounds):null;
              }
              if(item.Item1==(middle?0x208:0x202)){
                bool moved=dragStart.HasValue&&(dragMoved||new System.Windows.Vector(p.x-dragStart.Value.x,p.y-dragStart.Value.y).Length>=16);
                if(precise&&dragStart.HasValue){
                  var dx=p.x-dragStart.Value.x;var dy=p.y-dragStart.Value.y;
                  moved=(dx!=0||dy!=0)&&Math.Abs(dx-(ex-sx))<=tolerance&&Math.Abs(dy-(ey-sy))<=tolerance;
                }
                completed=moved&&(!waypoint.HasValue||waypointReached)&&Math.Abs(p.x-ex)<=tolerance&&Math.Abs(p.y-ey)<=tolerance;
                dragStart=null;
                if(precise&&!completed){Write(new {kind="target-lost"});Application.ExitThread();return;}
              }
            }
          }
          else if(action!="scroll"&&action!="dragDrop"&&action!="keypress"&&action!="type"&&item.Item1==(action=="rightClick"?0x204:gesture!=null&&gesture.ContainsKey("button")&&(string)gesture["button"]=="middle"?0x207:0x201)){
            var expected=bounds.Location+new System.Windows.Vector(bounds.Width/2,bounds.Height/2);
            var point=gesture!=null&&gesture.ContainsKey("pointNorm")?gesture["pointNorm"] as System.Collections.ArrayList:null;
            if(point!=null&&point.Count>=2){
              expected=new System.Windows.Point(bounds.X+Convert.ToDouble(point[0])*bounds.Width,bounds.Y+Convert.ToDouble(point[1])*bounds.Height);
              completed=Math.Abs(p.x-expected.X)<=28&&Math.Abs(p.y-expected.Y)<=28;
            }else{
              completed=bounds.Contains(p.x,p.y)||(Math.Abs(p.x-expected.X)<=28&&Math.Abs(p.y-expected.Y)<=28);
            }
          }
          if(completed&&action=="doubleClick"){
            bool second=firstClickPosition.HasValue&&IsDoubleClick(firstClickPosition.Value,firstClickTime,p,item.Item2.time);
            firstClickPosition=p;
            firstClickTime=item.Item2.time;
            if(!second)continue;
          }
          if(completed&&expectedSize!=null){
            verifyAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+400;
            return;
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
          bounds=new System.Windows.Rect(wr.left+nx*(wr.right-wr.left),wr.top+ny*(wr.bottom-wr.top),Math.Max(1,nw*(wr.right-wr.left)),Math.Max(1,nh*(wr.bottom-wr.top)));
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
    try{timer.Start();Write(new {kind="ready"});Application.Run();}
    finally{StopRequested=true;timer.Dispose();hookThread.Join(1000);}
  }
  [STAThread] static void Main(string[] args) {
    Console.OutputEncoding=new UTF8Encoding(false);
    try{if(!SetProcessDpiAwarenessContext(new IntPtr(-4)))SetProcessDPIAware();}catch(EntryPointNotFoundException){SetProcessDPIAware();}
    if(args.Length==1&&args[0]=="serve"){
      string request;
      while((request=Console.ReadLine())!=null){
        try{
          var call=Json.Deserialize<string[]>(request);
          if(call==null||call.Length==0||Array.IndexOf(new[]{"foreground","windows","snapshot","resolve"},call[0])<0)
            Write(new {kind="error",error="Invalid accessibility command."});
          else Run(call);
        }catch{Write(new {kind="error",error="Unable to read the accessibility request."});}
        Environment.ExitCode=0;
      }
      return;
    }
    Run(args);
  }
  static void Run(string[] args){
    try {
      if(args.Length==0)return;
      if(args[0]=="protect"||args[0]=="unprotect"){
        var bytes=Convert.FromBase64String(Console.In.ReadToEnd());
        var result=args[0]=="protect"?System.Security.Cryptography.ProtectedData.Protect(bytes,null,System.Security.Cryptography.DataProtectionScope.CurrentUser):System.Security.Cryptography.ProtectedData.Unprotect(bytes,null,System.Security.Cryptography.DataProtectionScope.CurrentUser);
        Console.Write(Convert.ToBase64String(result));return;
      }
      if(args[0]=="hotkey") {
        if(args.Length==3){
          ChatHandle=new IntPtr(long.Parse(args[1]));
          ChatProcess=int.Parse(args[2]);
        }
        Hook=SetWindowsHookEx(13,KeyCallback,GetModuleHandle(null),0);if(Hook==IntPtr.Zero)throw new Exception("Hotkey unavailable");Write(new {kind="ready"});new Thread(HotkeyWorker){IsBackground=true}.Start();Application.Run();UnhookWindowsHookEx(Hook);return;}
      if(args[0]=="foreground") {var h=GetForegroundWindow();Write(Allowed(h)?new {handle=h.ToInt64().ToString(),title=Label(Title(h)),process=ProcessName(h)}:null);return;}
      if(args[0]=="focus-window" && args.Length>1) {
        var targetHwnd=new IntPtr(long.Parse(args[1]));
        if(!IsWindowVisible(targetHwnd)){Write(new {focused=false});return;}
        bool ok=FocusWindow(targetHwnd);
        Write(new {focused=ok,foreground=GetForegroundWindow().ToInt64().ToString()});
        return;
      }
      if(args[0]=="follow") {RecordAll=true;Follow=true;Record();return;}
      if(args[0]=="record-all") {
        if(args.Length>=5){HasDisplayBounds=true;DisplayX=int.Parse(args[1]);DisplayY=int.Parse(args[2]);DisplayW=int.Parse(args[3]);DisplayH=int.Parse(args[4]);}
        RecordAll=true;Record();return;
      }
      if(args[0]=="windows") {
        var rows=new List<object>();
        EnumWindows((h,p)=>{try{string title=Label(Title(h)),process=ProcessName(h);if(title!=""&&Allowed(h))rows.Add(new {handle=h.ToInt64().ToString(),title=Label(title),process=process});}catch{}return true;},IntPtr.Zero);
        Write(rows);return;
      }
      Window=new IntPtr(long.Parse(args[1]));
      if(!Allowed(Window))throw new Exception("Selected window is unavailable");
      if(args[0]=="record")Record();
      else if(args[0]=="resolve")Resolve(args[2]);
      else if(args[0]=="watch")Watch(args[2],args.Length>3?args[3]:"click",args.Length>4?args[4]:null);
      else if(args[0]=="snapshot") {Write(State(Window));return;

      }
    } catch {Write(new {kind="error",error="Unable to read window. Please re-select a supported application window."});Environment.ExitCode=1;}
  }
}
