# Internal host for a newly created, stateless Character Map instance only.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public static class BeanWindow {
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int l,t,r,b; }
    delegate bool Each(IntPtr h,IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each f,IntPtr data);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,int rel);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect rect);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h,out Rect rect);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int field);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h,int field,int value);
    [DllImport("user32.dll")] static extern IntPtr SetParent(IntPtr h,IntPtr parent);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
    [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int l,int t,int r,int b);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr h,IntPtr region,bool redraw);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr z,int x,int y,int w,int height,uint flags);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint msg,IntPtr a,IntPtr b);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    static bool Owns(IntPtr h,uint pid){
        uint owner;
        return h!=IntPtr.Zero && GetWindowThreadProcessId(h,out owner)!=0 && owner==pid;
    }
    static void Signal(string s){Console.WriteLine(s);Console.Out.Flush();}
    public static void Run(){
        Signal("ready");
        string input=Console.ReadLine();
        if(input==null||input=="close")return;
        string[] request=input.Split(' ');
        IntPtr parent=new IntPtr(long.Parse(request[0]));
        uint owner=uint.Parse(request[1]),pid=uint.Parse(request[2]);
        if(!Owns(parent,owner)||pid==owner)return;
        try{SetThreadDpiAwarenessContext(new IntPtr(-4));}catch(EntryPointNotFoundException){}
        IntPtr child=IntPtr.Zero;
        try{
            var clock=Stopwatch.StartNew();
            while(clock.ElapsedMilliseconds<5000 && Owns(parent,owner)){
                EnumWindows(delegate(IntPtr h,IntPtr d){
                    if(!Owns(h,pid)||GetWindow(h,4)!=IntPtr.Zero)return true;
                    Rect size;
                    if(!GetWindowRect(h,out size)||size.r-size.l<220||size.b-size.t<100)return true;
                    child=h;return false;
                },IntPtr.Zero);
                if(child!=IntPtr.Zero)break;
                Thread.Sleep(10);
            }
            if(!Owns(child,pid)||!Owns(parent,owner))return;
            if(IsWindowVisible(child)){Signal("refused");return;}
            Rect original;
            if(!GetWindowRect(child,out original))return;
            SetWindowLong(child,-16,(GetWindowLong(child,-16)&~unchecked((int)0x90CF0000))|0x40000000);
            SetWindowLong(child,-20,GetWindowLong(child,-20)&~0x40000);
            SetParent(child,parent);
            if(GetParent(child)!=parent||!Owns(child,pid))return;
            Signal("attached");
            string line;
            while((line=Console.ReadLine())!=null && line!="close"){
                if(!Owns(parent,owner)||!Owns(child,pid)||GetParent(child)!=parent)break;
                Rect area;
                if(!GetClientRect(parent,out area))break;
                if(line=="hide"){
                    SetWindowPos(child,IntPtr.Zero,0,0,0,0,0x97);
                    continue;
                }
                int[] v=Array.ConvertAll(line.Split(' '),int.Parse);
                double sx=area.r/(double)v[4],sy=area.b/(double)v[5];
                int x=(int)Math.Ceiling(v[0]*sx),y=(int)Math.Ceiling(v[1]*sy);
                int w=Math.Min(area.r-x,(int)Math.Floor(v[2]*sx));
                int h=Math.Min(area.b-y,(int)Math.Floor(v[3]*sy));
                int cw=original.r-original.l,ch=original.b-original.t;
                if(x<0||y<0||w<1||h<1){
                    SetWindowPos(child,IntPtr.Zero,0,0,0,0,0x97);
                    continue;
                }
                // Keep the original DPI and control layout. The HTML viewport
                // supplies scrollbars for screens smaller than the native UI.
                int dx=Math.Min(Math.Max(0,cw-w),(int)Math.Round(v[6]*sx));
                int dy=Math.Min(Math.Max(0,ch-h),(int)Math.Round(v[7]*sy));
                IntPtr clip=CreateRectRgn(dx,dy,Math.Min(cw,dx+w),Math.Min(ch,dy+h));
                if(clip==IntPtr.Zero)break;
                if(SetWindowRgn(child,clip,true)==0){DeleteObject(clip);break;}
                if(!SetWindowPos(child,IntPtr.Zero,x+Math.Max(0,(w-cw)/2)-dx,y+Math.Max(0,(h-ch)/2)-dy,cw,ch,0x70))break;
                Signal("visible "+(int)Math.Ceiling(cw/sx)+" "+(int)Math.Ceiling(ch/sy));
            }
        }finally{
            if(Owns(child,pid))PostMessage(child,0x10,IntPtr.Zero,IntPtr.Zero);
        }
    }
}
'@
[BeanWindow]::Run()
