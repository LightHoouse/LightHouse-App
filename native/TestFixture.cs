// Test-only Windows application and input driver. Never included in the installer.
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;
class TestFixture {
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);
 // Paint needs mouse-move input events when entering the canvas from the ribbon.
 static void MovePointer(int x,int y){
   var screen=SystemInformation.VirtualScreen;
   var nx=(uint)((x-screen.Left+0.5)*65536/screen.Width);
   var ny=(uint)((y-screen.Top+0.5)*65536/screen.Height);
   mouse_event(0x8000|0x4000|1,nx,ny,0,UIntPtr.Zero);
 }
 [DllImport("user32.dll")] static extern uint MapVirtualKey(uint key,uint mode);
 [DllImport("user32.dll")] static extern void keybd_event(byte k,byte s,uint f,UIntPtr e);
 [DllImport("user32.dll")] static extern bool MoveWindow(IntPtr h,int x,int y,int w,int height,bool repaint);
 [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int cmd);
 [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
 [STAThread] static void Main(string[] args){
  try{if(!SetProcessDpiAwarenessContext(new IntPtr(-4)))SetProcessDPIAware();}catch(EntryPointNotFoundException){SetProcessDPIAware();}
  if(args[0]=="hotkey"||args[0]=="ask-keys"){
   bool ask=args[0]=="ask-keys";
   var source=new IntPtr(long.Parse(args[1]));
   var chat=ask?new IntPtr(long.Parse(args[2])):IntPtr.Zero;
   foreach(byte modifier in new byte[]{0x10,0x11,0x12,0x5B,0x5C})keybd_event(modifier,0,2,UIntPtr.Zero);
   Thread.Sleep(100);
   keybd_event(0x12,0x38,0,UIntPtr.Zero);Thread.Sleep(80);
   if(ask&&GetForegroundWindow()!=source){keybd_event(0x12,0x38,2,UIntPtr.Zero);throw new Exception("Unexpected source");}
   keybd_event(0x4C,0x26,0,UIntPtr.Zero);Thread.Sleep(ask?35:120);
   keybd_event(0x4C,0x26,2,UIntPtr.Zero);keybd_event(0x12,0x38,2,UIntPtr.Zero);
   if(ask){
    // Wait only for the bubble to appear, never click or focus the input.
    if(!SpinWait.SpinUntil(()=>IsWindowVisible(chat),1500))throw new Exception("Chat did not appear");
    Thread.Sleep(20);
    foreach(char ch in "HOW DO I"){
     if(GetForegroundWindow()!=chat)throw new Exception("Chat did not own keyboard input before "+ch);
     var scan=(byte)MapVirtualKey(ch,0);
     keybd_event((byte)ch,scan,0,UIntPtr.Zero);Thread.Sleep(20);keybd_event((byte)ch,scan,2,UIntPtr.Zero);
     Thread.Sleep(30);
    }
   }
   return;
  }
  if(args[0]=="app"){
   var form=new Form{Text=args[1],Width=500,Height=300,StartPosition=FormStartPosition.Manual,Location=new Point(600,100)};
   var save=new Button{Name="saveButton",AccessibleName="Simpan",Text="Simpan",Location=new Point(30,30),Width=150};
   var edit=new TextBox{Name="studentInput",AccessibleName="Nama",Location=new Point(30,100),Width=250};
   var status=new Label{Text="Belum disimpan",Location=new Point(30,150),Width=300};
   save.Click+=(s,e)=>status.Text="Tersimpan";
   form.Controls.Add(save);form.Controls.Add(edit);form.Controls.Add(status);
   if(args.Length>2&&args[2]=="duplicates")
     form.Controls.Add(new Button{Name="saveButton",AccessibleName="Simpan",Text="Simpan",Location=new Point(210,30),Width=150});
   string[] ids={"openProject","addData","calculateTotal","reviewResult","exportReport"};
   string[] names={"Buka proyek","Tambah data","Hitung total","Tinjau hasil","Ekspor laporan"};
   for(int i=0;i<ids.Length;i++){var button=new Button{Name=ids[i],AccessibleName=names[i],Text=names[i],Location=new Point(320,20+i*40),Width=140};button.Click+=(s,e)=>status.Text=((Button)s).Text;form.Controls.Add(button);}
   if(args.Length>2&&args[2]=="canvas"){
     form.Height=550;var canvas=new Panel{Name="practiceCanvas",AccessibleName="Practice canvas",Location=new Point(30,210),Size=new Size(420,230),BackColor=Color.White,TabStop=true};
     Point start=Point.Empty,end=Point.Empty;bool drawing=false;
     canvas.MouseDown+=(s,e)=>{start=e.Location;drawing=true;canvas.Focus();};
     canvas.MouseUp+=(s,e)=>{end=e.Location;drawing=false;status.Text="Rectangle drawn";canvas.Invalidate();};
     canvas.MouseMove+=(s,e)=>{if(drawing){end=e.Location;canvas.Invalidate();}};
     canvas.Paint+=(s,e)=>{if(start!=end)e.Graphics.DrawRectangle(Pens.Blue,Math.Min(start.X,end.X),Math.Min(start.Y,end.Y),Math.Abs(end.X-start.X),Math.Abs(end.Y-start.Y));};
     canvas.MouseWheel+=(s,e)=>status.Text=e.Delta>0?"Scrolled up":"Scrolled down";form.Controls.Add(canvas);
   }
   form.Shown+=(s,e)=>{Console.WriteLine(form.Handle.ToInt64());Console.Out.Flush();};Application.Run(form);return;
  }
  if(args[0]=="pointer"){SetCursorPos(int.Parse(args[1]),int.Parse(args[2]));return;}
  var handle=new IntPtr(long.Parse(args[1]));
  if(args[0]=="canvas"){
    int x=int.Parse(args[2]),y=int.Parse(args[3]),width=int.Parse(args[4]),height=int.Parse(args[5]);
    using(var image=new Bitmap(width,height)){
      using(var g=Graphics.FromImage(image)){
        g.CopyFromScreen(x,y,0,0,image.Size);
      }
      for(int j=0;j<height;j+=4)for(int i=0;i<width;i+=4)
        if(GetAncestor(WindowFromPoint(new Point(x+i,y+j)),2)!=handle)
          throw new Exception("Drawing area covered");
      var pixels=new byte[width*height];
      for(int j=0;j<height;j++)for(int i=0;i<width;i++)pixels[j*width+i]=image.GetPixel(i,j).G;
      using(var output=Console.OpenStandardOutput()) output.Write(pixels,0,pixels.Length);
    }
    return;
  }
  if(args[0]=="draw-stroke"){
    var start=new Point(int.Parse(args[2]),int.Parse(args[3]));
    var end=new Point(int.Parse(args[4]),int.Parse(args[5]));
    MovePointer(start.X,start.Y);
    Thread.Sleep(200);
    // Allow a transient tooltip or the animated pointer to leave the stroke.
    IntPtr first,last;
    for(int attempt=0;;attempt++){
      first=GetAncestor(WindowFromPoint(start),2);
      last=GetAncestor(WindowFromPoint(end),2);
      if((first==handle&&last==handle)||attempt>=30||Cursor.Position!=start)break;
      Thread.Sleep(100);
    }
    if(Cursor.Position!=start||first!=handle||last!=handle)
      throw new Exception("Cannot draw: cursor "+Cursor.Position+", expected "+start+
        ", start and end windows "+first+"/"+last+", expected "+handle);
    mouse_event(2,0,0,0,UIntPtr.Zero);
    try{
      Thread.Sleep(140);
      for(int i=1;i<=12;i++){
        MovePointer(start.X+(end.X-start.X)*i/12,start.Y+(end.Y-start.Y)*i/12);
        Thread.Sleep(35);
      }
      Thread.Sleep(120);
    }finally{mouse_event(4,0,0,0,UIntPtr.Zero);}
    return;
  }
  if(args[0]=="click-control"){
    int x=int.Parse(args[2]),y=int.Parse(args[3]);
    SetCursorPos(x,y);
    Thread.Sleep(60);
    var point=new Point(x,y);
    if(Cursor.Position!=point||GetAncestor(WindowFromPoint(point),2)!=handle)
      throw new Exception("Control is covered or the pointer moved");
    var named=AutomationElement.FromHandle(handle).FindAll(TreeScope.Descendants,
      new PropertyCondition(AutomationElement.NameProperty,args[4]));
    bool found=false;
    foreach(AutomationElement candidate in named){
      var current=candidate.Current;
      if(!current.IsOffscreen&&current.IsEnabled&&current.BoundingRectangle.Contains(x,y))found=true;
    }
    if(!found||Cursor.Position!=point||GetAncestor(WindowFromPoint(point),2)!=handle)
      throw new Exception("Expected "+args[4]+" under pointer");
    mouse_event(2,0,0,0,UIntPtr.Zero);
    Thread.Sleep(70);
    mouse_event(4,0,0,0,UIntPtr.Zero);
    return;
  }
  if(args[0]=="focus"){keybd_event(0x12,0,0,UIntPtr.Zero);keybd_event(0x12,0,2,UIntPtr.Zero);SetForegroundWindow(handle);Thread.Sleep(150);return;}
  if(args[0]=="move"){MoveWindow(handle,750,350,500,300,true);return;}
  if(args[0]=="move-to"){
    if(!MoveWindow(handle,int.Parse(args[2]),int.Parse(args[3]),int.Parse(args[4]),int.Parse(args[5]),true))
      throw new Exception("Could not move the fixture window");
    return;
  }
  if(args[0]!="hide"&&args[0]!="bounds"){if(IsIconic(handle))ShowWindow(handle,9);keybd_event(0x12,0,0,UIntPtr.Zero);keybd_event(0x12,0,2,UIntPtr.Zero);SetForegroundWindow(handle);Thread.Sleep(250);}
  var root=AutomationElement.FromHandle(handle);
  if(args[0]=="bounds-at"){
    var entries=root.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.AutomationIdProperty,args[2]));
    var b=entries[int.Parse(args[3])].Current.BoundingRectangle;
    Console.WriteLine("{\"x\":"+(int)b.X+",\"y\":"+(int)b.Y+",\"width\":"+(int)b.Width+",\"height\":"+(int)b.Height+"}");return;
  }
  if(args[0]=="inspect"){foreach(AutomationElement e in root.FindAll(TreeScope.Descendants,Condition.TrueCondition)){try{var c=e.Current;if(!c.IsOffscreen&&c.ControlType==ControlType.Button)Console.WriteLine(c.AutomationId+" | "+c.Name);}catch{}}return;}
  var element=root.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.AutomationIdProperty,args[2]));
  if(element==null)throw new Exception("Test control not found");
  if(args[0]=="bounds"){var b=element.Current.BoundingRectangle;Console.WriteLine("{\"x\":"+(int)b.X+",\"y\":"+(int)b.Y+",\"width\":"+(int)b.Width+",\"height\":"+(int)b.Height+"}");return;}
  if(args[0]=="hide"){ShowWindow(new IntPtr(element.Current.NativeWindowHandle),0);return;}
  keybd_event(0x12,0,0,UIntPtr.Zero);keybd_event(0x12,0,2,UIntPtr.Zero);SetForegroundWindow(handle);Thread.Sleep(150);
  if(args[0]=="drag"||args[0]=="stroke"||args[0]=="scroll"){
    var b=element.Current.BoundingRectangle;int sx=(int)(b.X+b.Width*.25),sy=(int)(b.Y+b.Height*.25),ex=(int)(b.X+b.Width*.75),ey=(int)(b.Y+b.Height*.75);
    SetCursorPos(sx,sy);Thread.Sleep(120);
    if(args[0]=="scroll"){mouse_event(0x800,0,0,unchecked((uint)-120),UIntPtr.Zero);Thread.Sleep(300);return;}
    mouse_event(2,0,0,0,UIntPtr.Zero);for(int i=1;i<=15;i++){int x=sx+(ex-sx)*i/15,y=sy+(ey-sy)*i/15;if(args[0]=="stroke"){double angle=2*Math.PI*i/15;x=sx+(int)((ex-sx)*.5*(1-Math.Cos(angle)));y=sy+(int)((ey-sy)*.2*Math.Sin(angle));}var desktop=SystemInformation.VirtualScreen;mouse_event(0xC001,(uint)((x-desktop.X)*65535/(desktop.Width-1)),(uint)((y-desktop.Y)*65535/(desktop.Height-1)),0,UIntPtr.Zero);Thread.Sleep(40);}mouse_event(4,0,0,0,UIntPtr.Zero);Thread.Sleep(300);return;
  }
  var r=element.Current.BoundingRectangle;
  if(args[0]=="click-pair"){
    int offset=int.Parse(args[3]),x=(int)(r.X+r.Width/2),y=(int)(r.Y+r.Height/2);
    SetCursorPos(x-offset,y);Thread.Sleep(25);mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);
    Thread.Sleep(60);
    SetCursorPos(x+offset,y);Thread.Sleep(25);mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);
    return;
  }
  SetCursorPos((int)(r.X+r.Width/2),(int)(r.Y+r.Height/2));Thread.Sleep(50);mouse_event(2,0,0,0,UIntPtr.Zero);Thread.Sleep(150);mouse_event(4,0,0,0,UIntPtr.Zero);
  if(args[0]=="type"){for(int i=0;i<3;i++){keybd_event(0x41,0,0,UIntPtr.Zero);Thread.Sleep(100);keybd_event(0x41,0,2,UIntPtr.Zero);Thread.Sleep(80);}}
 }
}
