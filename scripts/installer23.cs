// DongBean offline, per-user installer. The only accepted command-line
// switch is /test, which extracts into an isolated sibling without shell links.
using System;
using System.IO;
using System.IO.Compression;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;
using System.Security.Principal;
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]
[assembly: AssemblyTitle("DongBean offline installer")]
[assembly: AssemblyVersion("0.19.0.1")]

internal static class Installer {
    const string ArchiveName = "@ARCHIVE_NAME@";
    const string Digest = "@ZIP_SHA@";
    const string Version = "0.19.0-m37.1";
    const long GiB = 1073741824L;
    static readonly StringComparer Same = StringComparer.OrdinalIgnoreCase;
    static readonly Regex Reserved = new Regex(@"^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|(?:lpt|com)[0-9¹²³])(?: *\.|$)",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    static readonly Regex BadName = new Regex(@"[\x00-\x1f<>:""/\\|?*\x7f\ufffd\u202a-\u202e\u2066-\u2069]");
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false,true);
    [DllImport("kernel32.dll")] static extern bool SetDefaultDllDirectories(uint flags);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool CreateDirectory(string path, IntPtr security);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool GetDiskFreeSpaceEx(string path,out ulong available,out ulong size,out ulong free);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern SafeFileHandle CreateFile(string path,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern uint GetFinalPathNameByHandle(SafeFileHandle dir,StringBuilder buffer,uint count,uint flags);
    [DllImport("advapi32.dll",SetLastError=true)]
    static extern bool GetTokenInformation(IntPtr token,int kind,out int value,int size,out int count);
    static bool IsAppContainer(){
        using(var user=WindowsIdentity.GetCurrent()){
            int flag,n;
            return GetTokenInformation(user.Token,29,out flag,4,out n)&&flag==1;
        }
    }
    static string imageVolume;
    static void VerifyFinalPath(string path){
        // Resolve the complete path using the open directory handle, which
        // also detects redirects in ancestors hidden by the container's ACL.
        using(var dir=CreateFile(path,0,3,IntPtr.Zero,3,0x02000000,IntPtr.Zero)){
            Require(!dir.IsInvalid,"无法核查测试根目录。");
            // AppContainer token cannot query the DOS device mappings. Ask
            // for both normalized NT and volume-relative paths instead. Every
            // check is bound to the volume of the running installer image.
            var target=new StringBuilder(32768);
            uint n=GetFinalPathNameByHandle(dir,target,(uint)target.Capacity,2);
            Require(n>0&&n<(uint)target.Capacity,"无法确认安装路径。");
            string absolute=target.ToString();
            target.Length=0;
            n=GetFinalPathNameByHandle(dir,target,(uint)target.Capacity,4);
            Require(n>0&&n<(uint)target.Capacity&&Same.Equals(path.Substring(2),target.ToString())&&
                absolute.EndsWith(target.ToString(),StringComparison.OrdinalIgnoreCase)&&absolute.Length>target.Length,
                "测试路径最终位置与安装目录不符。");
            if(imageVolume==null)imageVolume=absolute.Substring(0,absolute.Length-target.Length);
            Require(Same.Equals(imageVolume+target,absolute),"测试路径与安装器不在同一卷。");
        }
    }
    static void Require(bool ok, string why) {if(!ok)throw new InvalidDataException(why);}
    static bool Exists(string path) {
        try{File.GetAttributes(path);return true;}
        catch(FileNotFoundException){return false;}
        catch(DirectoryNotFoundException){return false;}
    }
    static void Plain(string path, bool directory) {
        var attrs=File.GetAttributes(path);
        Require((attrs&FileAttributes.ReparsePoint)==0 &&
                (((attrs&FileAttributes.Directory)!=0)==directory),"拒绝目录链接、重解析点或类型变化。");
    }
    static string Local(string path,string confinedRoot=null) {
        Require(!String.IsNullOrEmpty(path)&&Regex.IsMatch(path,@"^[a-zA-Z]:\\"),"只支持本机目录。");
        string full=Path.GetFullPath(path);
        Require(new DriveInfo(Path.GetPathRoot(full)).DriveType==DriveType.Fixed,"只允许本地固定磁盘。");
        // Test isolation can deny even GetFileAttributes on the parent of
        // the container. Stop exactly at this process's own read/write root.
        for(DirectoryInfo d=new DirectoryInfo(full);d!=null;d=d.Parent) {
            Plain(d.FullName,true);
            if(confinedRoot!=null&&Same.Equals(confinedRoot,d.FullName)){
                VerifyFinalPath(full);return full;
            }
        }
        Require(confinedRoot==null,"测试目录超出安装器所在位置。");
        return full;
    }
    static string Child(string parent,string name,bool fresh) {
        string child=Path.Combine(parent,name);
        if(fresh||!Exists(child))Require(CreateDirectory(child,IntPtr.Zero),"创建目录失败。目标已存在或没有写入权限。");
        Plain(child,true);
        return child;
    }
    static string FileDigest(Stream stream) {
        using(var h=SHA256.Create())return BitConverter.ToString(h.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
    }
    sealed class Item {
        internal ZipArchiveEntry Entry;
        internal string[] Parts;
        internal bool Folder;
    }
    static List<Item> Check(ZipArchive archive,string root,out long total) {
        total=0;
        var nodes=new Dictionary<string,bool>(Same);
        var entries=new HashSet<string>(Same);
        var items=new List<Item>();
        Require(archive.Entries.Count>0&&archive.Entries.Count<=200000,"压缩包文件数量异常。");
        foreach(var e in archive.Entries){
            var key=e.FullName.Replace('\\','/');
            Require(key.Length>0&&key.Length<=4096,"无效的 ZIP 条目。");
            bool folder=key.EndsWith("/",StringComparison.Ordinal);
            if(folder)key=key.Substring(0,key.Length-1);
            string[] parts=key.Split('/');
            int mode=(e.ExternalAttributes>>16)&0xf000;
            Require((mode==0||mode==(folder?0x4000:0x8000))&&(e.ExternalAttributes&0x400)==0&&
                ((e.ExternalAttributes&0x10)==0||folder),"拒绝压缩包中的链接、设备或异常目录。");
            Require(parts.Length<=100&&entries.Add(key.Normalize()),"路径过深或重复。");
            string rel="";
            for(int i=0;i<parts.Length;i++){
                string part=parts[i];
                Require(part.Length>0&&part.Length<=255&&!BadName.IsMatch(part)&&!Reserved.IsMatch(part)&&
                    !part.EndsWith(".",StringComparison.Ordinal)&&!part.EndsWith(" ",StringComparison.Ordinal),
                    "拒绝路径穿越、保留名或不安全的文件名。");
                rel=rel.Length==0?part:rel+"/"+part;
                bool expected=(i<parts.Length-1)||folder,prior;
                string normalized=rel.Normalize();
                Require(!nodes.TryGetValue(normalized,out prior)||prior&&expected,"文件与目录发生冲突。");
                nodes[normalized]=expected;
            }
            string path=Path.GetFullPath(Path.Combine(root,key.Replace('/','\\')));
            Require(path.StartsWith(root+"\\",StringComparison.OrdinalIgnoreCase),"条目超出安装目录。");
            Require(e.Length>=0&&e.CompressedLength>=0&&(!folder||e.Length==0)&&e.Length<=24*GiB,"条目大小异常。");
            total+=e.Length;
            Require(total<=64*GiB,"安装内容超出发行版上限。");
            items.Add(new Item{Entry=e,Parts=parts,Folder=folder});
        }
        foreach(string key in new[]{"DongBean.exe","resources/app.asar"}){
            bool folder;
            Require(nodes.TryGetValue(key,out folder)&&!folder,"压缩包中缺少咚豆主程序或应用资源。");
        }
        return items;
    }
    static void Unpack(List<Item> items,string stage) {
        var buffer=new byte[512*1024];
        var dirs=new HashSet<string>(Same);
        foreach(Item item in items){
            string dir=stage;
            Plain(stage,true);
            int n=item.Parts.Length;
            for(int i=0;i<n-(item.Folder?0:1);i++){
                string next=Path.Combine(dir,item.Parts[i]);
                if(dirs.Add(next))Child(dir,item.Parts[i],true);
                else Plain(next,true);
                dir=next;
            }
            if(item.Folder)continue;
            string output=Path.Combine(dir,item.Parts[n-1]);
            long left=item.Entry.Length;
            using(var input=item.Entry.Open())
            using(var file=new FileStream(output,FileMode.CreateNew,FileAccess.Write,FileShare.None,65536,FileOptions.SequentialScan)){
                int size;
                while((size=input.Read(buffer,0,buffer.Length))>0){
                    Require(size<=left,"解压内容大于申明的长度。");
                    file.Write(buffer,0,size);
                    left-=size;
                }
                Require(left==0,"解压内容不完整。");
            }
            Plain(output,false);
        }
    }
    [ComImport,Guid("00021401-0000-0000-C000-000000000046")] class ShellLink {}
    [ComImport,Guid("000214F9-0000-0000-C000-000000000046"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellLinkW {
        void GetPath();void GetIDList();void SetIDList();void GetDescription();
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)]string description);
        void GetWorkingDirectory();void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)]string folder);
        void GetArguments();void SetArguments();void GetHotkey();void SetHotkey();void GetShowCmd();void SetShowCmd();
        void GetIconLocation();void SetIconLocation();void SetRelativePath();void Resolve();
        void SetPath([MarshalAs(UnmanagedType.LPWStr)]string target);
    }
    static void MakeShortcut(string destination) {
        string menu=Local(Environment.GetFolderPath(Environment.SpecialFolder.Programs));
        string final=Path.Combine(menu,"咚豆 "+Version+".lnk");
        Require(!Exists(final),"开始菜单已有同名快捷方式，已保留。");
        string temp=Path.Combine(menu,"DongBean-"+Guid.NewGuid().ToString("N")+".lnk");
        string target=Path.Combine(Local(destination),"DongBean.exe");
        Plain(target,false);
        object obj=new ShellLink();
        try{
            IShellLinkW link=(IShellLinkW)obj;
            link.SetPath(target);link.SetWorkingDirectory(destination);link.SetDescription("咚豆 "+Version);
            ((IPersistFile)obj).Save(temp,true);
            Plain(temp,false);
            File.Move(temp,final);
        }finally{Marshal.FinalReleaseComObject(obj);}
    }
    static int Install(bool test){
        string baseDir=Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        string confinedRoot=test&&IsAppContainer()?baseDir:null;
        if(confinedRoot!=null)VerifyFinalPath(Assembly.GetExecutingAssembly().Location);
        string source=Local(baseDir,confinedRoot);
        string archivePath=Path.Combine(source,ArchiveName);
        Plain(archivePath,false);
        if(confinedRoot!=null)VerifyFinalPath(archivePath);
        string parent=test?source:Local(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
        string destination=test?Path.Combine(parent,"install-test"):Path.Combine(parent,"Programs","DongBean",Version);
        Require(!Exists(destination),"目标版本已存在，原有文件保持不变。");
        Console.WriteLine("正在校验安装包 "+ArchiveName);
        using(var file=new FileStream(archivePath,FileMode.Open,FileAccess.Read,FileShare.Read,1024*1024,FileOptions.SequentialScan)){
            Require(file.Length>0&&file.Length<=64*GiB&&Digest==FileDigest(file),"安装包 SHA-256 与安装器不匹配。");
            file.Position=0;
            using(var archive=new ZipArchive(file,ZipArchiveMode.Read,true,Utf8)){
                long bytes;
                var items=Check(archive,destination,out bytes);
                ulong available,size,free;
                Require(GetDiskFreeSpaceEx(parent,out available,out size,out free)&&available>(ulong)bytes+128*1024*1024,
                    "无法确认安装目录有足够可用空间。");
                Console.WriteLine("已核对 SHA-256 "+Digest+"，即将解压 "+items.Count+" 项，共 "+bytes+" 字节。");
                if(!test)parent=Child(Child(parent,"Programs",false),"DongBean",false);
                string stage=Child(Local(parent,confinedRoot),"db-"+Guid.NewGuid().ToString("N").Substring(0,12),true);
                try{
                    Unpack(items,stage);
                    Local(stage,confinedRoot);Plain(Path.Combine(stage,"DongBean.exe"),false);
                    Plain(Path.Combine(stage,"resources","app.asar"),false);
                    if(confinedRoot!=null)VerifyFinalPath(Path.Combine(stage,"DongBean.exe"));
                    Require(!Exists(destination),"安装目标已变化，未覆盖现有内容。");
                    Directory.Move(stage,destination);
                }catch{
                    // Leave failed staging content for the user. Never walk or
                    // recursively remove a folder following an integrity failure.
                    Console.Error.WriteLine("未完成的临时文件留在 "+stage);
                    throw;
                }
            }
        }
        if(!test){
            try{MakeShortcut(destination);}
            catch(Exception e){Console.Error.WriteLine("未创建开始菜单快捷方式。"+e.Message);}
        }
        Console.WriteLine("安装完成。程序位于 "+Path.Combine(destination,"DongBean.exe"));
        return 0;
    }
    [STAThread] static int Main(string[] args){
        try{
            Require(SetDefaultDllDirectories(0x800),"需要受支持的 Windows 系统。");
            AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
            AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
            if(args.Length>1||(args.Length==1&&!Same.Equals(args[0],"/test")))return 2;
            return Install(args.Length==1);
        }catch(Exception e){
            Console.Error.WriteLine("安装已停止。"+e.Message);
            return 1;
        }
    }
}
