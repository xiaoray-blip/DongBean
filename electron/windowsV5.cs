// Single request per process. Stdout contains only a structured result, never a raw
// provider exception. There is no global input, window activation, launch or shell API.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Automation;

internal static class WindowsV5 {
    private sealed class Request {
        public string op {get;set;}
        public int pid {get;set;}
        public bool openGui {get;set;}
        public long hwnd {get;set;}
        public string identity {get;set;}
        public string control {get;set;}
        public string action {get;set;}
        public string[] allowed {get;set;}
        public int? page {get;set;}
        public string type {get;set;}
        public string query {get;set;}
        public double? value {get;set;}
        public CellRegion grid {get;set;}
        public string text {get;set;}
        public string salt {get;set;}
        public string stamp {get;set;}
    }
    private sealed class CellRegion {
        public int row {get;set;}
        public int column {get;set;}
        public int rows {get;set;}
        public int columns {get;set;}
    }
    private sealed class Target {
        public string app {get;set;}
        public int pid {get;set;}
        public long hwnd {get;set;}
        public string title {get;set;}
        public string identity {get;set;}
    }
    private sealed class Denied : Exception {
        public Denied(string msg) : base(msg) {}
    }

    private delegate bool NextWindow(IntPtr hwnd, IntPtr p);
    [DllImport("user32.dll")] static extern bool EnumWindows(NextWindow callback, IntPtr p);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr hwnd,out int id);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [StructLayout(LayoutKind.Sequential)] private struct Box { public int left,top,right,bottom; }
    [StructLayout(LayoutKind.Sequential)] private struct ScreenInfo { public int size;public Box screen,work;public int flags; }
    [StructLayout(LayoutKind.Sequential)] private struct ComboInfo {
        public int size;public Box item,button;public int state;public IntPtr combo,edit,list;
    }
    [DllImport("user32.dll")] static extern bool GetComboBoxInfo(IntPtr combo,ref ComboInfo info);
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr parent,int id);
    [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)]
    static extern IntPtr SetEditText(IntPtr child,uint message,IntPtr unused,string text,uint flags,uint timeout,out IntPtr result);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd,out Box box);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd,int index);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd,uint flags);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr screen,ref ScreenInfo info);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window,IntPtr after,int x,int y,int w,int h,uint mode);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd,uint flag);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd,uint flag);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd,int attribute,out int value,int size);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd,StringBuilder title,int size);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd,StringBuilder name,int size);
    [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
    [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token,int kind,out int info,int size,out int bytes);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

    private static readonly Regex UnsafeLabel = new Regex(
        @"[\p{Cc}\p{Cf}]|password|passphrase|pin\s*code|\bpin\b|account|banking|secret|credential|one.time|verification|credit.?card|sign\s*in|log\s*in|authenticat|security|wallet|2fa|totp|\botp\b|private.?key|api.?key|access.?token|terminal|console|command|shell|address|omnibox|searchboxurl|urlbar|locationbar|administrator|elevat|remote.?desktop|devtools|file.?name|file.?path|passwordbox|密码|密钥|口令|验证码|登录|登入|凭据|账号|账户|支付|收款|银行卡|安全|认证|钱包|令牌|终端|命令|地址栏|远程桌面|管理员|文件名|文件路径",
        RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    private static readonly Regex UnsafeApp = new Regex(
        @"^(?:cmd|conhost|wt|wscript|cscript|applicationframehost|mmc|regedit|regedt32|taskmgr|explorer|mshta|control|rundll32|services|mstsc|msiexec|node|git|sh|bash|wsl|zsh|ruby|javaw?|ssh|rclone|notepad\+\+\.installer|teamviewer|anydesk|putty|ubuntu|brave|vivaldi|opera|iexplore|safari|tor|chrome|chromium|msedge|firefox|code|devenv|postman|cmdr|gpg|docker|windowssandbox|vmware|virtualbox|dongbean|electron|systemsettings|startmenuexperiencehost|shellexperiencehost)$|powershell|windowsv5|pwsh|terminal|console|keepass|1password|bitwarden|dashlane|lastpass|vault|authenticator|logon|remotecontrol|credential|security|passwor|python|install|setup|sandbox|cmd\.|bank|wallet",
        RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    private static readonly Regex UnsafeAction = new Regex(
        @"delete|remove|erase|discard|reset|clear|format|send|submit|publish|pay|purchase|buy|transfer|upload|download|install|enable|authorize|allow|approve|share|paste|copy|cut|clipboard|save|open|export|import|print|confirm|\bok\b|execute|run|launch|start|restart|close|exit|shutdown|deploy|macro|link|sync|accept|agree|https?[:/]|删除|清空|清除|移除|舍弃|格式化|发送|提交|发布|支付|购买|转账|上传|下载|安装|启用|授权|准许|批准|允许|同意|共享|分享|粘贴|拷贝|复制|剪切|保存|打开|导入|导出|打印|确认|确定|执行|运行|启动|关闭|退出|关机|重启|宏|链接|同步",
        RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    private static readonly Regex UnsafeSurface = new Regex(
        @"\b(?:run|open|save as|settings|preferences|options|properties|file dialog|administrator|account|powershell|cmd|root|download|upload|update|installer|permissions|task manager|certificate|registry|policy|sign out|command palette)\b|shell[_ ]?tray|shelldll|directuihwnd|namespaceTreeControl|control panel|cabinetwclass|progman|workerw|安全|控制面板|配置|系统设置|设置|首选项|选项|属性|文件选择|打开文件|保存文件|另存为|注册表|证书|策略|任务管理器|权限|提权|运行|上传|下载|安装|更新|服务管理",
        RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    private static readonly Regex UnsafeNavigation = new Regex(
        @"browse|navigat|extract|compress|archive|unpack|connect|mount|move|rename|add file|new file|edit file|replace|overwrite|destroy|apply|proceed|continue|unlock|protect|sign out|logout|power off|subscribe|license|permit|change|update|upgrade|preferences|settings|configur|options|properties|select file|choose file|next|finish|yes|help|cancel|浏览|导航|解压|添加|压缩|连接|装载|挂载|移动|重命名|新建|替换|覆盖|应用|继续|解锁|保护|注销|更改|设置|配置|属性|选项|选择文件|许可|取消|完成|帮助|下一步|前往|存储|^是",
        RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);

    private static string Fingerprint(params object[] parts) {
        byte[] input=Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(parts));
        using(var hash=SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(input)).Replace("-","").ToLowerInvariant();
    }
    private static bool SameOwner(Process process) {
        using(var current=Process.GetCurrentProcess())if(process.SessionId!=current.SessionId)return false;
        IntPtr token;
        if(!OpenProcessToken(process.Handle,8,out token))return false;
        try {
            int elevation,bytes;
            if(!GetTokenInformation(token,20,out elevation,4,out bytes)||elevation!=0)return false;
            using(var owner=new WindowsIdentity(token))
            using(var self=WindowsIdentity.GetCurrent())return self.User!=null&&self.User.Equals(owner.User);
        } finally {CloseHandle(token);}
    }
    private static Target InspectWindow(IntPtr hwnd,int requiredPid) {
        int pid,hidden;
        // Apply a PID filter BEFORE obtaining any caption, process name or control.
        if(hwnd==IntPtr.Zero||GetWindowThreadProcessId(hwnd,out pid)==0||pid<=0||(requiredPid!=0&&requiredPid!=pid))return null;
        if(GetAncestor(hwnd,2)!=hwnd||GetWindow(hwnd,4)!=IntPtr.Zero||!IsWindowVisible(hwnd)||!IsWindowEnabled(hwnd)||IsIconic(hwnd)||
            DwmGetWindowAttribute(hwnd,14,out hidden,4)!=0||hidden!=0)return null;
        using(var process=Process.GetProcessById(pid)) {
            if(!SameOwner(process))return null;
            string path=process.MainModule.FileName;
            if(!Regex.IsMatch(path,@"^[A-Za-z]:\\")||new DriveInfo(path.Substring(0,1)).DriveType!=DriveType.Fixed)return null;
            string app=Path.GetFileName(path).ToLowerInvariant();
            if(!Regex.IsMatch(app,@"^[\p{L}\p{Nd} ._()+-]{1,96}\.exe$")||UnsafeApp.IsMatch(Path.GetFileNameWithoutExtension(app)))return null;
            string original=process.MainModule.FileVersionInfo.OriginalFilename;
            if(!String.IsNullOrEmpty(original)&&UnsafeApp.IsMatch(Path.GetFileNameWithoutExtension(original)))return null;
            var caption=new StringBuilder(256);
            var kind=new StringBuilder(256);
            if(GetClassName(hwnd,kind,256)==0||GetWindowText(hwnd,caption,256)==0||caption.Length>180||
                UnsafeLabel.IsMatch(kind.ToString())||UnsafeLabel.IsMatch(caption.ToString())||
                UnsafeSurface.IsMatch(kind.ToString())||UnsafeSurface.IsMatch(caption.ToString()))return null;
            // Standard shell dialogs share this class. Keep only independently
            // identified primary windows of the built-in character picker.
            if(kind.ToString()=="#32770" && (app!="charmap.exe" ||
                !String.Equals(path,Path.Combine(Environment.SystemDirectory,"charmap.exe"),StringComparison.OrdinalIgnoreCase)))return null;
            long birth=process.StartTime.ToUniversalTime().Ticks;
            string title=caption.ToString();
            return new Target {pid=pid,app=app,hwnd=hwnd.ToInt64(),title=title,
                identity=Fingerprint(pid,birth,path,hwnd.ToInt64(),kind.ToString(),title)};
        }
    }
    private static Target Bound(Request req) {
        var target=InspectWindow(new IntPtr(req.hwnd),req.pid);
        if(target==null||target.identity!=req.identity)throw new Denied("window");
        return target;
    }
    private static object Grant(Request req,Target target) {
        // Cross-session recipes pin the program separately from the
        // per-window, per-process challenge. Do not return executable paths.
        using(var process=Process.GetProcessById(target.pid)){
            string path=Path.GetFullPath(process.MainModule.FileName);
            if(!String.Equals(Path.GetFileName(path),target.app,StringComparison.OrdinalIgnoreCase))
                throw new Denied("window");
            using(var stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read))
            using(var sha=SHA256.Create()){
                if(stream.Length<=0||stream.Length>1024L*1024L*1024L)throw new Denied("window");
                byte[] digest=sha.ComputeHash(stream);
                var kind=new StringBuilder(256);
                // The verified native launcher creates a unique directory
                // per run. Reuse recipes only for the exact same executable
                // bytes. This key cannot grant access to a new window.
                bool portable=target.app=="program.exe"&&
                    Regex.IsMatch(Path.GetFileName(Path.GetDirectoryName(path)),@"^dongbean-w64-[a-zA-Z0-9_-]{6}$")&&
                    GetClassName(new IntPtr(req.hwnd),kind,256)>0&&kind.ToString()=="DongBeanNativePanelV8";
                string key=portable?BitConverter.ToString(digest).Replace("-","").ToLowerInvariant():
                    Fingerprint(path.ToUpperInvariant(),digest);
                Bound(req);
                return new {programKey=key};
            }
        }
    }
    private static List<Target> Windows(int requiredPid) {
        var items=new List<Target>();
        EnumWindows(delegate(IntPtr handle,IntPtr unused){
            try {
                var target=InspectWindow(handle,requiredPid);
                if(target!=null)items.Add(target);
            }catch(Exception){ /* Unknown identity or process exit. */ }
            return items.Count<60;
        },IntPtr.Zero);
        return items;
    }

    private static T Pattern<T>(AutomationElement e,AutomationPattern key) where T:class {
        object p;
        return e.TryGetCurrentPattern(key,out p) ? p as T : null;
    }
    // At worst one UTF-16 code unit per page is carried to the next page.
    // Reject a larger document instead of handing back a silent prefix.
    const int PageLimit=4000,DocumentLimit=(PageLimit-1)*64;
    private static string ReadText(AutomationElement e,ValuePattern value,TextPattern doc,int limit) {
        string text;
        if(doc!=null&&(limit>PageLimit||value==null))text=doc.DocumentRange.GetText(limit+2);
        else if(value!=null)text=value.Current.Value;
        else text=e.Current.Name;
        // Rich Edit 4.1 includes the implicit paragraph terminator even in an empty field.
        if(String.Equals(e.Current.ClassName,"RICHEDIT50W",StringComparison.OrdinalIgnoreCase)&&
            text!=null&&text.EndsWith("\r",StringComparison.Ordinal))text=text.Substring(0,text.Length-1);
        if(text==null||text.Length>limit||text.IndexOf('\0')>=0)throw new Denied("size");
        return text;
    }
    private static object Page(string text,int? number) {
        if(!number.HasValue||number.Value<0||number.Value>=64)throw new Denied("page");
        int begin=0;
        for(int i=0;i<=number.Value;i++){
            if(i>0&&begin>=text.Length)throw new Denied("page");
            int end=Math.Min(text.Length,begin+PageLimit);
            if(end<text.Length&&Char.IsSurrogatePair(text,end-1))end--;
            if(i==number.Value)return new {page=i,more=end<text.Length,text=text.Substring(begin,end-begin)};
            begin=end;
        }
        throw new Denied("page");
    }
    private static string ReadSelection(TextPattern doc) {
        var ranges=doc.GetSelection();
        if(ranges==null||ranges.Length!=1)throw new Denied("selection");
        var text=ranges[0].GetText(PageLimit+1);
        if(String.IsNullOrEmpty(text))throw new Denied("selection");
        if(text.Length>PageLimit||text.IndexOf('\0')>=0)throw new Denied("size");
        return text;
    }
    private static bool Literal(string query){
        return !String.IsNullOrWhiteSpace(query)&&query.Length<=128&&!Regex.IsMatch(query,@"[\p{Cc}\p{Cf}\u2028\u2029]");
    }
    private static string Matches(string text,string query){
        if(!Literal(query))throw new Denied("control");
        var output=new List<string>();
        int chars=0;
        foreach(string line in text.Replace("\r\n","\n").Replace('\r','\n').Split('\n')){
            if(line.IndexOf(query,StringComparison.Ordinal)<0)continue;
            if(output.Count>0)chars++;
            if((chars+=line.Length)>PageLimit)throw new Denied("size");
            output.Add(line);
        }
        if(output.Count==0)throw new Denied("match");
        return String.Join("\n",output);
    }
    private static void SelectText(TextPattern doc,string query,string before){
        if(!Literal(query))throw new Denied("control");
        // The UIA provider may ignore case, punctuation or normalization. A
        // walk to an ambiguous match must not alter selection or focus.
        int at=before.IndexOf(query,StringComparison.Ordinal);
        if(at<0||before.IndexOf(query,at+1,StringComparison.Ordinal)>=0)throw new Denied("match");
        var range=doc.DocumentRange.FindText(query,false,false);
        if(range==null||range.GetText(PageLimit)!=query)throw new Denied("match");
        range.Select();
        if(ReadSelection(doc)!=query)throw new Denied("verify");
    }
    private static bool ScrollContainer(ControlType kind) {
        return kind==ControlType.List||kind==ControlType.DataGrid||kind==ControlType.Table||
            kind==ControlType.Tree||kind==ControlType.Group||kind==ControlType.Pane||kind==ControlType.Custom;
    }
    private static bool Scalar(ControlType kind) {
        return kind==ControlType.Slider||kind==ControlType.ProgressBar||kind==ControlType.Spinner;
    }
    private static bool Finite(double n){return !Double.IsNaN(n)&&!Double.IsInfinity(n);}
    private static double Percentage(double n){
        if(!Finite(n)||n<0||n>100)throw new Denied("provider");
        return n;
    }
    private static void ScrollState(ScrollPattern pattern,Dictionary<string,object> state) {
        var scroll=pattern.Current;
        if(scroll.VerticallyScrollable){
            state.Add("vertical",Percentage(scroll.VerticalScrollPercent));
            state.Add("verticalView",Percentage(scroll.VerticalViewSize));
        }
        if(scroll.HorizontallyScrollable){
            state.Add("horizontal",Percentage(scroll.HorizontalScrollPercent));
            state.Add("horizontalView",Percentage(scroll.HorizontalViewSize));
        }
    }
    private static void Scroll(ScrollPattern pattern,string action,Dictionary<string,object> state) {
        bool vertical=action=="scrollUp"||action=="scrollDown";
        bool increase=action=="scrollDown"||action=="scrollRight";
        double before=(double)state[vertical?"vertical":"horizontal"];
        if(increase?before>=100:before<=0)throw new Denied("edge");
        var amount=increase?ScrollAmount.LargeIncrement:ScrollAmount.LargeDecrement;
        pattern.Scroll(vertical?ScrollAmount.NoAmount:amount,vertical?amount:ScrollAmount.NoAmount);
        // Poll only the readback. Never replay a mouse/keyboard operation or
        // repeat an action just because the app hasn't repainted yet.
        for(int i=0;i<6;i++){
            var scroll=pattern.Current;
            double after=Percentage(vertical?scroll.VerticalScrollPercent:scroll.HorizontalScrollPercent);
            if(increase?after>before:after<before)return;
            System.Threading.Thread.Sleep(50);
        }
        throw new Denied("verify");
    }
    private static void Position(ScrollPattern pattern,string action,double desired,Dictionary<string,object> state){
        // Providers can quantize to integral rows. Verify progress to within
        // two percentage points and never issue a speculative second scroll.
        bool vertical=action=="scrollVertical";
        double before=(double)state[vertical?"vertical":"horizontal"];
        double none=ScrollPattern.NoScroll;
        pattern.SetScrollPercent(vertical?none:desired,vertical?desired:none);
        for(int i=0;i<8;i++){
            var current=pattern.Current;
            double after=Percentage(vertical?current.VerticalScrollPercent:current.HorizontalScrollPercent);
            if(Math.Abs(after-desired)<=2.0&&(desired==before||Math.Abs(after-desired)<Math.Abs(before-desired)))return;
            System.Threading.Thread.Sleep(50);
        }
        throw new Denied("verify");
    }
    private static void SetNumber(RangeValuePattern range,double desired){
        var c=range.Current;
        if(c.IsReadOnly||!Finite(c.Minimum)||!Finite(c.Maximum)||desired<c.Minimum||desired>c.Maximum)throw new Denied("range");
        range.SetValue(desired);
        for(int i=0;i<6;i++){
            if(range.Current.Value==desired)return;
            System.Threading.Thread.Sleep(50);
        }
        throw new Denied("verify");
    }
    private static bool Candidate(AutomationElement e,int pid) {
        var current=e.Current;
        var rect=current.BoundingRectangle;
        return current.ProcessId==pid && !current.IsOffscreen && current.IsEnabled && !current.IsPassword &&
            !rect.IsEmpty && rect.Width>0 && rect.Height>0 &&
            !UnsafeLabel.IsMatch(current.ClassName??"") && !UnsafeLabel.IsMatch(current.AutomationId??"") &&
            !UnsafeLabel.IsMatch(current.Name??"") && !UnsafeSurface.IsMatch(current.ClassName??"") &&
            !UnsafeSurface.IsMatch(current.Name??"") && !UnsafeSurface.IsMatch(current.AutomationId??"");
    }
    private static bool SafeAction(AutomationElement e) {
        var current=e.Current;
        string name=current.Name??"",id=current.AutomationId??"";
        return !String.IsNullOrWhiteSpace(name)&&name.Length<=80&&
            !UnsafeAction.IsMatch(name)&&!UnsafeNavigation.IsMatch(name)&&
            !UnsafeAction.IsMatch(id)&&!UnsafeNavigation.IsMatch(id);
    }
    private static bool ListContainer(ControlType type){
        return type==ControlType.List||type==ControlType.Tree||type==ControlType.DataGrid||type==ControlType.Table;
    }
    private static bool Item(ControlType type){
        return type==ControlType.DataItem||type==ControlType.ListItem||type==ControlType.TreeItem;
    }
    private static string ReadItems(AutomationElement container,int pid,bool selected,bool approved) {
        // Never follow a provider's "selected elements" reference to another
        // process or to a hidden item. Use visible direct child labels only.
        var walker=TreeWalker.RawViewWalker;
        var rows=new List<string>();
        int size=0,budget=800;
        for(var item=walker.GetFirstChild(container);item!=null;item=walker.GetNextSibling(item)){
            if(--budget<0)throw new Denied("size");
            if(!Candidate(item,pid)||!Item(item.Current.ControlType)||!SafeAction(item))continue;
            if(selected){
                var selection=Pattern<SelectionItemPattern>(item,SelectionItemPattern.Pattern);
                if(selection==null||!selection.Current.IsSelected)continue;
            }
            var text=item.Current.Name;
            if(String.IsNullOrWhiteSpace(text)||text.Length>80||UnsafeLabel.IsMatch(text)||
                UnsafeAction.IsMatch(text)||UnsafeNavigation.IsMatch(text))throw new Denied("changed");
            if((size+=text.Length+(rows.Count>0?1:0))>PageLimit)throw new Denied("size");
            rows.Add(text);
        }
        if(approved&&rows.Count==0)throw new Denied(selected?"selection":"control");
        return String.Join("\n",rows);
    }
    private static bool Same(AutomationElement left,AutomationElement right) {
        return left!=null&&right!=null&&Automation.Compare(left.GetRuntimeId(),right.GetRuntimeId());
    }
    private static string Cell(AutomationElement container,AutomationElement cell,int pid,int row,int col) {
        if(!Candidate(cell,pid))throw new Denied("grid");
        var kind=cell.Current.ControlType;
        if(kind!=ControlType.Text&&kind!=ControlType.Edit&&kind!=ControlType.Custom&&kind!=ControlType.DataItem&&
            kind!=ControlType.ListItem)throw new Denied("grid");
        var address=Pattern<GridItemPattern>(cell,GridItemPattern.Pattern);
        if(address==null)throw new Denied("grid");
        var item=address.Current;
        if(item.Row!=row||item.Column!=col||item.RowSpan!=1||item.ColumnSpan!=1||
            !Same(item.ContainingGrid,container))throw new Denied("grid");
        // Verify ancestry as well as the claimed row/column. In particular
        // a provider must not alias an unrelated edit or credential field.
        var walker=TreeWalker.RawViewWalker;
        var ancestor=walker.GetParent(cell);
        for(int i=0;i<8&&!Same(ancestor,container);i++){
            if(ancestor==null||!Candidate(ancestor,pid))throw new Denied("grid");
            var parentKind=ancestor.Current.ControlType;
            if(!ScrollContainer(parentKind)&&!Item(parentKind))throw new Denied("grid");
            ancestor=walker.GetParent(ancestor);
        }
        if(!Same(ancestor,container))throw new Denied("grid");
        var value=Pattern<ValuePattern>(cell,ValuePattern.Pattern);
        string text=value!=null?value.Current.Value:cell.Current.Name;
        if(text==null||text.Length>512||UnsafeLabel.IsMatch(text)||text.IndexOfAny(new char[]{'\u2028','\u2029'})!=-1)
            throw new Denied("grid");
        return text;
    }
    private static AutomationElement[,] VisibleCells(AutomationElement container,int pid,CellRegion area){
        // Grid.GetItem can scroll to an off-screen row even during inspection.
        // Walk already-realized descendants only. Never realize a virtual row.
        var cells=new AutomationElement[area.rows,area.columns];
        int remaining=area.rows*area.columns,budget=800;
        var queue=new Queue<AutomationElement>();
        queue.Enqueue(container);
        var walker=TreeWalker.RawViewWalker;
        while(queue.Count>0&&remaining>0){
            var parent=queue.Dequeue();
            for(var e=walker.GetFirstChild(parent);e!=null&&remaining>0;e=walker.GetNextSibling(e)){
                if(--budget<0)throw new Denied("size");
                if(!Candidate(e,pid))continue;
                var type=e.Current.ControlType;
                var address=Pattern<GridItemPattern>(e,GridItemPattern.Pattern);
                if(address!=null){
                    var info=address.Current;
                    if(!Same(info.ContainingGrid,container))continue;
                    if(info.Row<area.row||info.Row>=area.row+area.rows||
                        info.Column<area.column||info.Column>=area.column+area.columns)continue;
                    int r=info.Row-area.row,c=info.Column-area.column;
                    if(cells[r,c]!=null)throw new Denied("grid");
                    cells[r,c]=e;
                    remaining--;
                }else if(type==ControlType.DataItem||type==ControlType.ListItem||type==ControlType.Group||
                    type==ControlType.Custom||type==ControlType.Pane)queue.Enqueue(e);
            }
        }
        if(remaining>0)throw new Denied("grid");
        return cells;
    }
    private static string ReadCells(AutomationElement container,GridPattern grid,int pid,CellRegion region){
        var info=grid.Current;
        if(region==null||region.rows<1||region.rows>8||region.columns<1||region.columns>8||
            region.row<0||region.column<0||region.row>Math.Min(10000,info.RowCount)-region.rows||
            region.column>Math.Min(10000,info.ColumnCount)-region.columns)throw new Denied("grid");
        var output=new StringBuilder();
        var cells=VisibleCells(container,pid,region);
        for(int r=0;r<region.rows;r++){
            if(r>0)output.Append('\n');
            for(int c=0;c<region.columns;c++){
                if(c>0)output.Append('\t');
                output.Append(Cell(container,cells[r,c],pid,region.row+r,region.column+c));
                if(output.Length>PageLimit)throw new Denied("size");
            }
        }
        return output.ToString();
    }
    // Layout presets operate solely on the already-bound top-level window.
    // No caller-supplied coordinates, Z order, child handles or focus changes.
    private static Box WorkArea(IntPtr hwnd){
        var info=new ScreenInfo();
        info.size=Marshal.SizeOf(typeof(ScreenInfo));
        var monitor=MonitorFromWindow(hwnd,0);
        if(monitor==IntPtr.Zero||!GetMonitorInfo(monitor,ref info)||info.work.right<=info.work.left||
            info.work.bottom<=info.work.top)throw new Denied("layout");
        return info.work;
    }
    private static object Layout(Request req,AutomationElement window,Target target,string id,WindowPattern pattern){
        IntPtr handle=new IntPtr(target.hwnd);
        Box current;
        if(!GetWindowRect(handle,out current)||String.IsNullOrEmpty(req.salt))throw new Denied("layout");
        Box work=WorkArea(handle);
        bool zoom=IsZoomed(handle);
        var stamp=Fingerprint(req.salt,id,req.action,current,work,zoom);
        if(req.op=="prepare")return new {stamp=stamp};
        if(req.op!="run"||stamp!=req.stamp)throw new Denied("changed");
        Bound(req);
        if(!Candidate(window,target.pid))throw new Denied("window");
        if(req.action=="maximize"||req.action=="restore"){
            var desired=req.action=="maximize"?WindowVisualState.Maximized:WindowVisualState.Normal;
            pattern.SetWindowVisualState(desired);
            for(int i=0;i<10;i++){
                if(pattern.Current.WindowVisualState==desired&&IsZoomed(handle)==(desired==WindowVisualState.Maximized))
                    return new {done=true};
                System.Threading.Thread.Sleep(50);
            }
        }else{
            bool center=req.action=="layoutCenter";
            int width=work.right-work.left,height=work.bottom-work.top;
            int w=center?Math.Min(current.right-current.left,width):width/2;
            int h=center?Math.Min(current.bottom-current.top,height):height;
            int x=center?work.left+(width-w)/2:req.action=="layoutRight"?work.right-w:work.left;
            int y=center?work.top+(height-h)/2:work.top;
            if(zoom||w<240||h<120||!SetWindowPos(handle,IntPtr.Zero,x,y,w,h,0x0214))
                throw new Denied("layout");
            for(int i=0;i<10;i++){
                Box after;
                if(GetWindowRect(handle,out after)&&Math.Abs(after.left-x)<=2&&Math.Abs(after.top-y)<=2&&
                    Math.Abs(after.right-x-w)<=2&&Math.Abs(after.bottom-y-h)<=2)return new {done=true};
                System.Threading.Thread.Sleep(50);
            }
        }
        throw new Denied("verify");
    }
    // A native multiline EDIT exposes a read-only UIA TextPattern even
    // when the field is writable. Only the verified launcher's own form
    // may use this bridge. There is no caller-specified handle or message.
    private static IntPtr FormInput(Request req,Target target,AutomationElement window,AutomationElement e){
        if(!req.openGui||target.app!="program.exe"||window.Current.ClassName!="DongBeanNativePanelV8")
            return IntPtr.Zero;
        var item=e.Current;
        if(item.NativeWindowHandle==0||item.ControlType!=ControlType.Document||!Candidate(e,target.pid)||
            !Regex.IsMatch(item.AutomationId??"","^100[0-7]$"))return IntPtr.Zero;
        int pid;
        var parent=new IntPtr(target.hwnd);
        var child=new IntPtr(item.NativeWindowHandle);
        var cls=new StringBuilder(128);
        if(GetWindowThreadProcessId(child,out pid)==0||pid!=target.pid||GetAncestor(child,1)!=parent||
            GetDlgItem(parent,Int32.Parse(item.AutomationId))!=child||!IsWindowVisible(child)||!IsWindowEnabled(child)||
            GetClassName(child,cls,128)==0||!String.Equals(cls.ToString(),"Edit",StringComparison.OrdinalIgnoreCase))
            return IntPtr.Zero;
        // ES_MULTILINE required, ES_PASSWORD and ES_READONLY prohibited.
        return (GetWindowLong(child,-16)&0x824)==4?child:IntPtr.Zero;
    }
    private static bool Multi(SelectionItemPattern selection,int pid){
        var owner=selection.Current.SelectionContainer;
        if(owner==null||!Candidate(owner,pid)||!ListContainer(owner.Current.ControlType))return false;
        var pattern=Pattern<SelectionPattern>(owner,SelectionPattern.Pattern);
        return pattern!=null&&pattern.Current.CanSelectMultiple;
    }
    // A Win32 dropdown list may live outside the control's normal UIA
    // subtree. Bind its exact native owner, PID, visibility and class.
    private static AutomationElement DropList(AutomationElement box,int pid){
        var raw=box.Current;
        if(raw.NativeWindowHandle==0||!String.Equals(raw.ClassName,"ComboBox",StringComparison.OrdinalIgnoreCase))return null;
        var info=new ComboInfo();
        info.size=Marshal.SizeOf(typeof(ComboInfo));
        var handle=new IntPtr(raw.NativeWindowHandle);
        int owner;
        if(!GetComboBoxInfo(handle,ref info)||info.combo!=handle||info.list==IntPtr.Zero||
            GetWindowThreadProcessId(info.list,out owner)==0||owner!=pid||!IsWindowVisible(info.list))return null;
        var kind=new StringBuilder(128);
        if(GetClassName(info.list,kind,128)==0||!String.Equals(kind.ToString(),"ComboLBox",StringComparison.OrdinalIgnoreCase))return null;
        var list=AutomationElement.FromHandle(info.list);
        if(!Candidate(list,pid)||list.Current.ControlType!=ControlType.List||
            list.Current.NativeWindowHandle!=info.list.ToInt32())return null;
        return list;
    }
    // No search outside the realized children of the approved combo/list.
    private static string Options(AutomationElement box,int pid,string query,out AutomationElement selected){
        var walker=TreeWalker.RawViewWalker;
        var queue=new Queue<AutomationElement>();
        queue.Enqueue(DropList(box,pid)??box);
        selected=null;
        int count=0,bytes=0,budget=800;
        var rows=new List<string>();
        while(queue.Count>0){
            var parent=queue.Dequeue();
            for(var item=walker.GetFirstChild(parent);item!=null;item=walker.GetNextSibling(item)){
                if(--budget<0)throw new Denied("size");
                if(!Candidate(item,pid))continue;
                if(parent==box&&item.Current.ControlType==ControlType.List){queue.Enqueue(item);continue;}
                if(item.Current.ControlType!=ControlType.ListItem||!SafeAction(item))continue;
                var text=item.Current.Name;
                if(!Literal(text)||text.Length>80||UnsafeLabel.IsMatch(text)||UnsafeAction.IsMatch(text)||
                    UnsafeNavigation.IsMatch(text))throw new Denied("changed");
                if((bytes+=text.Length+(rows.Count>0?1:0))>PageLimit)throw new Denied("size");
                rows.Add(text);
                if(text==query){count++;selected=item;}
            }
        }
        if(count!=1)selected=null;
        return String.Join("\n",rows);
    }
    private static string ValueOf(AutomationElement e,ValuePattern value,TogglePattern toggle,
        SelectionItemPattern selection,RangeValuePattern range){
        if(toggle!=null)return toggle.Current.ToggleState.ToString();
        if(selection!=null)return selection.Current.IsSelected?"true":"false";
        if(range!=null)return range.Current.Value.ToString("R",System.Globalization.CultureInfo.InvariantCulture);
        if(value!=null)return ReadText(e,value,null,PageLimit);
        throw new Denied("control");
    }
    private static string SelectedValue(AutomationElement combo,SelectionPattern pattern,int pid){
        // Non-editable WPF combos expose the displayed choice via Selection,
        // not Value. Only accept the single choice owned by the bound combo.
        var items=pattern.Current.GetSelection();
        if(items==null||items.Length!=1)throw new Denied("option");
        var element=items[0];
        var current=element.Current;
        if(current.ControlType!=ControlType.ListItem||current.IsPassword||current.ProcessId!=pid||
            !current.IsEnabled||UnsafeLabel.IsMatch(current.AutomationId??"")||UnsafeLabel.IsMatch(current.ClassName??"")||
            !SafeAction(element))throw new Denied("option");
        var selected=Pattern<SelectionItemPattern>(element,SelectionItemPattern.Pattern);
        if(selected==null||!selected.Current.IsSelected)throw new Denied("option");
        var container=selected.Current.SelectionContainer;
        if(!Same(combo,container)&&!Same(DropList(combo,pid),container))throw new Denied("option");
        string text=current.Name;
        if(!Literal(text)||UnsafeLabel.IsMatch(text)||UnsafeSurface.IsMatch(text))throw new Denied("option");
        return text;
    }
    private sealed class Scan { public bool truncated; }
    private static IEnumerable<AutomationElement> Walk(AutomationElement root,int pid,Scan scan) {
        // Keep the walk bounded even if a provider materializes a very large document.
        var queue=new Queue<AutomationElement>();
        yield return root;
        queue.Enqueue(root);
        var walker=TreeWalker.RawViewWalker;
        int budget=1200;
        while(queue.Count>0) {
            var parent=queue.Dequeue();
            for(var e=walker.GetFirstChild(parent);e!=null;e=walker.GetNextSibling(e)){
                if(--budget<0){scan.truncated=true;yield break;}
                if(!Candidate(e,pid))continue;
                var kind=e.Current.ControlType;
                if(ScrollContainer(kind)||Scalar(kind)||kind==ControlType.Edit||kind==ControlType.Document||kind==ControlType.Text||kind==ControlType.ComboBox||
                    kind==ControlType.Button||kind==ControlType.CheckBox||kind==ControlType.RadioButton||
                    kind==ControlType.ListItem||kind==ControlType.TabItem||kind==ControlType.TreeItem||kind==ControlType.DataItem)
                    yield return e;
                // Never descend into menus, toolbars, dialogs, title bars or
                // links. A tree node can only disclose its visible subtree.
                if(ScrollContainer(kind)||kind==ControlType.Tab||(kind==ControlType.TreeItem&&SafeAction(e)))
                    queue.Enqueue(e);
            }
        }
    }
    private static object Handle(Request req) {
        if(req.op=="list")return Windows(req.pid);
        var target=Bound(req);
        if(req.op=="grant")return Grant(req,target);
        var window=AutomationElement.FromHandle(new IntPtr(target.hwnd));
        if(!Candidate(window,req.pid))throw new Denied("window");
        var controls=new List<object>();
        int index=0,catalogPage=req.page??0;
        var scan=new Scan();
        bool more=false;
        if(req.op=="inspect"&&(catalogPage<0||catalogPage>9||req.query!=null&&!Literal(req.query)))throw new Denied("page");
        foreach(var e in Walk(window,target.pid,scan)){
            var current=e.Current;
            var kind=current.ControlType;
            string type=kind.ProgrammaticName.Substring("ControlType.".Length);
            var actions=new List<string>();
            bool top=e==window;
            bool combo=kind==ControlType.ComboBox;
            bool field=kind==ControlType.Edit||kind==ControlType.Document;
            bool label=kind==ControlType.Text;
            bool container=ScrollContainer(kind);
            bool scalar=Scalar(kind);
            string name=current.Name??"";
            if(top)type="Window";
            if(req.op=="inspect"&&req.type!=null&&type!=req.type)continue;
            bool actionable=!top&&!field&&!label&&!container&&!scalar;
            if(actionable&&!SafeAction(e))continue;
            // Archive managers can launch, delete or extract arbitrary files.
            // Expose only row selection and list scrolling, not invocation or path edits.
            bool archive=target.app=="7zfm.exe"||target.app=="winrar.exe";
            if(archive&&!top&&kind!=ControlType.DataItem&&kind!=ControlType.ListItem&&
                kind!=ControlType.DataGrid&&kind!=ControlType.List&&kind!=ControlType.Table)continue;
            var rect=current.BoundingRectangle;
            string shown=field||label||container||scalar ? type+" @"+Math.Round(rect.Left)+","+Math.Round(rect.Top) : name;
            if(top)shown="Window · "+target.app;
            // Numeric standard-control IDs improve identification. A class
            // name alone never grants additional privileges or actions.
            if(!top&&(field||combo||label)&&window.Current.ClassName=="DongBeanNativePanelV8"&&
                Regex.IsMatch(current.AutomationId??"","^1[023][0-9][0-9]$"))
                shown=type+" ["+current.AutomationId+"] @"+Math.Round(rect.Left)+","+Math.Round(rect.Top);
            if(scalar&&SafeAction(e))shown=name+" · "+shown;
            if(req.op=="inspect"&&req.query!=null&&shown.IndexOf(req.query,StringComparison.OrdinalIgnoreCase)<0)continue;
            var runtimeId=e.GetRuntimeId();
            string className=current.ClassName,automationId=current.AutomationId;
            string id=Fingerprint(target.identity,runtimeId,type,className,automationId,shown);
            if(req.op!="inspect"&&id!=req.control)continue;
            ValuePattern value=null;
            TextPattern doc=null;
            InvokePattern button=null;
            TogglePattern toggle=null;
            SelectionItemPattern selection=null;
            SelectionPattern currentChoice=null;
            ExpandCollapsePattern expansion=null;
            ScrollPattern scroll=null;
            RangeValuePattern range=null;
            GridPattern grid=null;
            WindowPattern surface=null;
            var state=new Dictionary<string,object>();
            if(top){
                var handle=new IntPtr(target.hwnd);
                surface=Pattern<WindowPattern>(window,WindowPattern.Pattern);
                if(IsZoomed(handle)){
                    if(surface!=null)actions.Add("restore");
                }else{
                    if(surface!=null&&surface.Current.CanMaximize)actions.Add("maximize");
                    // Only normal, resizable windows may be tiled.
                    if((GetWindowLong(handle,-16)&0x40000)!=0){
                        actions.Add("layoutLeft");actions.Add("layoutRight");actions.Add("layoutCenter");
                    }
                }
            }else if(field){
                value=Pattern<ValuePattern>(e,ValuePattern.Pattern);
                doc=Pattern<TextPattern>(e,TextPattern.Pattern);
                if(value!=null||doc!=null){actions.Add("read");actions.Add("readPage");actions.Add("readMatches");}
                if(doc!=null&&doc.SupportedTextSelection!=SupportedTextSelection.None){
                    actions.Add("readSelection");actions.Add("selectText");
                }
                if(value!=null?!value.Current.IsReadOnly:doc!=null&&FormInput(req,target,window,e)!=IntPtr.Zero)actions.Add("write");
            }else if(label){
                if(name.Length>0){actions.Add("read");actions.Add("readPage");actions.Add("readMatches");}
            }else if(scalar){
                range=Pattern<RangeValuePattern>(e,RangeValuePattern.Pattern);
                if(range!=null)actions.Add("readState");
                if(range!=null&&!range.Current.IsReadOnly&&kind!=ControlType.ProgressBar&&SafeAction(e))actions.Add("setRange");
            }else if(combo){
                value=Pattern<ValuePattern>(e,ValuePattern.Pattern);
                expansion=Pattern<ExpandCollapsePattern>(e,ExpandCollapsePattern.Pattern);
                if(expansion!=null){
                    var status=expansion.Current.ExpandCollapseState;
                    if(status==ExpandCollapseState.Collapsed)actions.Add("expand");
                    if(status==ExpandCollapseState.Expanded){
                        // A collapsed virtualized list may expose no item
                        // until the user grants expansion. Never realize one.
                        if(value==null)currentChoice=Pattern<SelectionPattern>(e,SelectionPattern.Pattern);
                        actions.Add("collapse");actions.Add("readOptions");actions.Add("chooseOption");
                    }
                    actions.Add("readState");
                }
            }else if(kind==ControlType.Custom&&SafeAction(e)&&TreeWalker.RawViewWalker.GetFirstChild(e)==null){
                // A named custom leaf may expose a plain value. Containers,
                // embedded editors and command surfaces cannot be traversed
                // via this route. No generic writes or invocations.
                value=Pattern<ValuePattern>(e,ValuePattern.Pattern);
            }else if(!container){
                if(kind==ControlType.Button&&(button=Pattern<InvokePattern>(e,InvokePattern.Pattern))!=null)actions.Add("invoke");
                if((kind==ControlType.CheckBox||kind==ControlType.Button)&&(toggle=Pattern<TogglePattern>(e,TogglePattern.Pattern))!=null)actions.Add("toggle");
                if(kind!=ControlType.Button&&(selection=Pattern<SelectionItemPattern>(e,SelectionItemPattern.Pattern))!=null)actions.Add("select");
                if(kind==ControlType.CheckBox&&toggle!=null){
                    actions.Add("checkOn");actions.Add("checkOff");
                }
                if(selection!=null&&Item(kind)&&Multi(selection,target.pid)){
                    actions.Add("addSelection");actions.Add("removeSelection");
                }
                if(kind==ControlType.TreeItem&&(expansion=Pattern<ExpandCollapsePattern>(e,ExpandCollapsePattern.Pattern))!=null){
                    var status=expansion.Current.ExpandCollapseState;
                    if(status==ExpandCollapseState.Collapsed)actions.Add("expand");
                    if(status==ExpandCollapseState.Expanded)actions.Add("collapse");
                }
                if(toggle!=null||selection!=null||expansion!=null)actions.Add("readState");
            }
            if(value!=null||range!=null||toggle!=null||selection!=null||currentChoice!=null)actions.Add("readValue");
            if(!top&&(container||field)&&(scroll=Pattern<ScrollPattern>(e,ScrollPattern.Pattern))!=null){
                if(scroll.Current.VerticallyScrollable){actions.Add("scrollUp");actions.Add("scrollDown");actions.Add("scrollVertical");}
                if(scroll.Current.HorizontallyScrollable){actions.Add("scrollLeft");actions.Add("scrollRight");actions.Add("scrollHorizontal");}
                if(actions.Contains("scrollUp")||actions.Contains("scrollLeft"))actions.Add("readState");
            }
            if(!top&&ListContainer(kind)){
                actions.Add("readVisible");actions.Add("readSelected");
                if(!archive&&(kind==ControlType.DataGrid||kind==ControlType.Table||kind==ControlType.List)){
                    grid=Pattern<GridPattern>(e,GridPattern.Pattern);
                    if(grid!=null){
                        actions.Add("readGrid");
                        if(!actions.Contains("readState"))actions.Add("readState");
                    }
                }
            }
            if(actions.Count==0)continue;
            if(req.op=="inspect"){
                if(req.allowed==null)throw new Denied("control");
                actions.RemoveAll(a=>Array.IndexOf(req.allowed,a)<0);
                if(actions.Count==0||req.action!=null&&!actions.Contains(req.action))continue;
                if(index++<catalogPage*80)continue;
                if(controls.Count>=80){
                    if(catalogPage<9)more=true;else scan.truncated=true;
                    break;
                }
                controls.Add(new {id=id,name=shown,type=type,actions=actions});
                continue;
            }
            if(!actions.Contains(req.action)||String.IsNullOrEmpty(req.salt))throw new Denied("control");
            if(top)return Layout(req,window,target,id,surface);
            string before="";
            object page=null;
            AutomationElement option=null;
            if(req.action=="readValue"){
                before=currentChoice!=null?SelectedValue(e,currentChoice,target.pid):ValueOf(e,value,toggle,selection,range);
            }else if(req.action=="readOptions"||req.action=="chooseOption"){
                if(req.action=="chooseOption"&&!Literal(req.query))throw new Denied("option");
                before=Options(e,target.pid,req.query,out option);
                if(option!=null)state.Add("option",Fingerprint(option.GetRuntimeId(),option.Current.AutomationId));
                if(value!=null)state.Add("currentValue",ReadText(e,value,null,PageLimit));
                if(currentChoice!=null&&req.action=="chooseOption")state.Add("currentValue",SelectedValue(e,currentChoice,target.pid));
            }else if(req.action=="readPage"){
                before=ReadText(e,value,doc,DocumentLimit);
                page=Page(before,req.page);
            }else if(req.action=="selectText"||req.action=="readMatches"){
                if(!Literal(req.query))throw new Denied("control");
                before=ReadText(e,value,doc,DocumentLimit);
            }else if(req.action=="readGrid"){
                before=ReadCells(e,grid,target.pid,req.grid);
            }else if(req.action=="readVisible"||req.action=="readSelected"){
                before=ReadItems(e,target.pid,req.action=="readSelected",req.op=="run");
            }else if(req.action=="readSelection")before=ReadSelection(doc);
            else if(req.action=="read"||req.action=="write")before=ReadText(e,value,doc,PageLimit);
            if(toggle!=null)state.Add("toggle",toggle.Current.ToggleState.ToString());
            if(selection!=null)state.Add("selected",selection.Current.IsSelected);
            if(expansion!=null)state.Add("expansion",expansion.Current.ExpandCollapseState.ToString());
            if(range!=null){
                var data=range.Current;
                double min=data.Minimum,max=data.Maximum,number=data.Value;
                if(!Finite(min)||!Finite(max)||!Finite(number)||number<min||number>max)throw new Denied("provider");
                state.Add("minimum",min);state.Add("maximum",max);state.Add("value",number);
                if(req.action=="setRange"&&(!req.value.HasValue||!Finite(req.value.Value)||req.value.Value<min||req.value.Value>max))
                    throw new Denied("range");
            }
            if(grid!=null&&(req.action=="readState"||req.action=="readGrid")){
                var info=grid.Current;
                if(info.RowCount<0||info.ColumnCount<0)throw new Denied("grid");
                state.Add("rows",info.RowCount);state.Add("columns",info.ColumnCount);
            }
            if(req.action=="scrollVertical"||req.action=="scrollHorizontal"){
                if(!req.value.HasValue||!Finite(req.value.Value)||req.value.Value<0||req.value.Value>100)throw new Denied("range");
            }
            if(scroll!=null&&(req.action=="readState"||req.action.StartsWith("scroll",StringComparison.Ordinal)))ScrollState(scroll,state);
            // Secret random challenge never leaves the host/helper. Only a stamp of
            // the current value (including write-only grants) goes back on preview.
            string stamp=Fingerprint(req.salt,id,req.action,req.text,req.page,req.query,req.grid,req.value,shown,name,before,state,
                rect.Left,rect.Top,rect.Width,rect.Height);
            if(req.op=="prepare")return new {stamp=stamp};
            if(req.op!="run"||req.stamp!=stamp)throw new Denied("changed");
            Bound(req);
            var latest=e.Current;
            if(!Candidate(e,target.pid)||latest.ControlType!=kind||(latest.Name??"")!=name||
                latest.ClassName!=className||latest.AutomationId!=automationId||latest.BoundingRectangle!=rect||
                (actionable&&!SafeAction(e)))throw new Denied("control");
            if(req.action=="readOptions"&&before.Length==0)throw new Denied("option");
            if(req.action=="readValue"||req.action=="readOptions"||req.action=="read"||req.action=="readSelection"||req.action=="readVisible"||req.action=="readSelected"||
                req.action=="readGrid")return new {text=before};
            if(req.action=="readMatches")return new {text=Matches(before,req.query)};
            if(req.action=="readPage")return page;
            if(req.action=="readState")return new {state=state};
            if(req.action=="write"){
                if(req.text==null||req.text.Length>4000||req.text.IndexOf('\0')>=0)throw new Denied("size");
                if(value!=null)value.SetValue(req.text);
                else{
                    var child=FormInput(req,target,window,e);
                    IntPtr accepted;
                    if(child==IntPtr.Zero)throw new Denied("control");
                    // WM_SETTEXT, SMTO_BLOCK | SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT.
                    if(SetEditText(child,0x000C,IntPtr.Zero,req.text,0x23,1200,out accepted)==IntPtr.Zero||
                        accepted==IntPtr.Zero)throw new Denied("verify");
                }
                if(ReadText(e,value,doc,PageLimit)!=req.text)throw new Denied("verify");
            }else if(req.action=="setRange"){
                if(!SafeAction(e))throw new Denied("control");
                SetNumber(range,req.value.Value);
            }else if(req.action=="selectText"){
                SelectText(doc,req.query,before);
            }else if(req.action=="chooseOption"){
                if(option==null||!Candidate(option,target.pid)||!SafeAction(option)||option.Current.Name!=req.query)
                    throw new Denied("option");
                var selector=Pattern<SelectionItemPattern>(option,SelectionItemPattern.Pattern);
                if(selector==null)throw new Denied("option");
                selector.Select();
                if(value!=null?value.Current.Value!=req.query:!selector.Current.IsSelected)throw new Denied("verify");
            }else if(req.action=="checkOn"||req.action=="checkOff"){
                var wanted=req.action=="checkOn"?ToggleState.On:ToggleState.Off;
                if(toggle.Current.ToggleState==ToggleState.Indeterminate)throw new Denied("control");
                if(toggle.Current.ToggleState!=wanted)toggle.Toggle();
                if(toggle.Current.ToggleState!=wanted)throw new Denied("verify");
            }else if(req.action=="addSelection"||req.action=="removeSelection"){
                bool wanted=req.action=="addSelection";
                if(selection.Current.IsSelected!=wanted){
                    if(wanted)selection.AddToSelection();else selection.RemoveFromSelection();
                }
                if(selection.Current.IsSelected!=wanted)throw new Denied("verify");
            }else if(req.action=="invoke")button.Invoke();
            else if(req.action=="toggle"){
                toggle.Toggle();
                if(toggle.Current.ToggleState.ToString()==(string)state["toggle"])throw new Denied("verify");
            }else if(req.action=="select"){
                selection.Select();
                if(!selection.Current.IsSelected)throw new Denied("verify");
            }else if(req.action=="scrollVertical"||req.action=="scrollHorizontal"){
                Position(scroll,req.action,req.value.Value,state);
            }else if(req.action.StartsWith("scroll",StringComparison.Ordinal)){
                Scroll(scroll,req.action,state);
            }else if(req.action=="expand"||req.action=="collapse"){
                bool opening=req.action=="expand";
                if(opening)expansion.Expand();else expansion.Collapse();
                if(expansion.Current.ExpandCollapseState!=(opening?ExpandCollapseState.Expanded:ExpandCollapseState.Collapsed))
                    throw new Denied("verify");
            }else throw new Denied("control");
            return new {done=true};
        }
        if(req.op!="inspect")throw new Denied("control");
        Bound(req);
        return new {controls=controls,page=catalogPage,more=more,truncated=scan.truncated};
    }
    [MTAThread]
    private static void Main(){
        Console.InputEncoding=new UTF8Encoding(false);
        Console.OutputEncoding=new UTF8Encoding(false);
        var json=new JavaScriptSerializer();
        try {
            string input=Console.ReadLine();
            if(input==null||input.Length>32000)throw new Denied("size");
            var result=Handle(json.Deserialize<Request>(input));
            Console.WriteLine(json.Serialize(new {ok=true,value=result}));
        } catch(Denied e){ Console.WriteLine(json.Serialize(new {ok=false,error=e.Message})); }
        catch(Exception){ Console.WriteLine(json.Serialize(new {ok=false,error="provider"})); }
    }
}
