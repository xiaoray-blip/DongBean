// Windows x64 isolated acceptance harness. Only creates temporary profiles
// under random names. No network, broad filesystem or device capability.
using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Security.AccessControl;
using System.Diagnostics;
using System.ComponentModel;
using System.Collections.Generic;

class Clean23 {
  [StructLayout(LayoutKind.Sequential)] struct Caps { public IntPtr sid,cap; public uint count,reserved; }
  [StructLayout(LayoutKind.Sequential)] struct PI {public IntPtr process,thread; public int pid,tid;}
  [DllImport("userenv.dll", CharSet=CharSet.Unicode,ExactSpelling=true)] static extern int CreateAppContainerProfile(string id,string title,string desc,IntPtr caps,uint count,out IntPtr sid);
  [DllImport("userenv.dll", CharSet=CharSet.Unicode,ExactSpelling=true)] static extern int DeleteAppContainerProfile(string id);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr cb);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr key,ref Caps val,IntPtr cb,IntPtr prev,IntPtr ret);
  [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcessW(string file,StringBuilder args,IntPtr a,IntPtr b,bool inherit,uint flags,IntPtr env,string folder,IntPtr si,out PI pi);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h,uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h,out int code);
  [DllImport("advapi32.dll")] static extern IntPtr FreeSid(IntPtr sid);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int kind,out int state,int size,out int count);
  static void Check(bool ok){if(!ok)throw new Win32Exception(Marshal.GetLastWin32Error());}
  static int Start(string root,IntPtr sid){
    var acl=Directory.GetAccessControl(root);
    acl.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid),FileSystemRights.Modify|FileSystemRights.Synchronize,
      InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
    Directory.SetAccessControl(root,acl);
    var caps=new Caps{sid=sid};IntPtr cb=IntPtr.Zero;
    InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref cb);
    IntPtr list=Marshal.AllocHGlobal(cb),si=Marshal.AllocHGlobal(112);
    Check(InitializeProcThreadAttributeList(list,1,0,ref cb));
    var vars=new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase);
    foreach(var k in new string[]{"SystemRoot","WINDIR","SystemDrive","PROCESSOR_ARCHITECTURE","NUMBER_OF_PROCESSORS","OS"})vars[k]=Environment.GetEnvironmentVariable(k);
    vars["PATH"]=Environment.SystemDirectory;
    // PyTorch uses getpass.getuser() to name its user-local JIT cache.
    // Use a synthetic Windows user, never the host's account name.
    vars["USERNAME"]="DongBeanTest";
    foreach(var k in new string[]{"TEMP","TMP","LOCALAPPDATA","APPDATA","USERPROFILE","HOME"}){
      vars[k]=Directory.CreateDirectory(Path.Combine(root,k)).FullName;
    }
    var block=new StringBuilder();
    foreach(var p in vars)block.Append(p.Key+"="+p.Value+"\0");
    var env=Marshal.StringToHGlobalUni(block.ToString()+"\0");
    try{
      Check(UpdateProcThreadAttribute(list,0,(IntPtr)0x20009,ref caps,(IntPtr)Marshal.SizeOf(caps),IntPtr.Zero,IntPtr.Zero));
      Marshal.Copy(new byte[112],0,si,112);Marshal.WriteInt32(si,112);Marshal.WriteIntPtr(si,104,list);
      string exe=Path.Combine(root,"Harness.exe"); PI pi;
      Check(CreateProcessW(exe,new StringBuilder("\""+exe+"\" --inside"),IntPtr.Zero,IntPtr.Zero,false,0x08080400,env,root,si,out pi));
      CloseHandle(pi.thread);
      try{
        Check(WaitForSingleObject(pi.process,0xffffffff)==0);
        int rc;Check(GetExitCodeProcess(pi.process,out rc));return rc;
      }finally{CloseHandle(pi.process);}
    }finally{
      DeleteProcThreadAttributeList(list);Marshal.FreeHGlobal(list);Marshal.FreeHGlobal(si);Marshal.FreeHGlobal(env);
    }
  }
  static int Run(string exe,string args,bool node){
    var si=new ProcessStartInfo(exe,args){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
    if(node){si.EnvironmentVariables["ELECTRON_RUN_AS_NODE"]="1";si.EnvironmentVariables["ELECTRON_NO_ASAR"]="1";}
    if(exe.EndsWith("python.exe",StringComparison.OrdinalIgnoreCase)){
      si.StandardOutputEncoding=new UTF8Encoding(false);si.StandardErrorEncoding=new UTF8Encoding(false);
    }
    si.EnvironmentVariables["DONGBEAN_CPU"]="1";
    si.EnvironmentVariables["DONGBEAN_MODEL"]=Path.Combine(Directory.GetCurrentDirectory(),"install-test","resources","companion","model");
    si.EnvironmentVariables["HF_HUB_OFFLINE"]="1";
    using(var proc=Process.Start(si)){
      proc.OutputDataReceived+=(s,e)=>{if(e.Data!=null)Append(e.Data);};
      proc.ErrorDataReceived+=(s,e)=>{if(e.Data!=null)Append(e.Data);};
      proc.BeginErrorReadLine();proc.BeginOutputReadLine();
      if(!proc.WaitForExit(600000)){proc.Kill();throw new TimeoutException();}
      proc.WaitForExit();
      return proc.ExitCode;
    }
  }
  static object gate=new object();
  static void Append(string line){lock(gate)File.AppendAllText("isolated.log",line+Environment.NewLine,new UTF8Encoding(false));}
  static int Inside(){
    int flag,n;
    Check(GetTokenInformation(WindowsIdentity.GetCurrent().Token,29,out flag,4,out n));
    if(flag!=1)throw new Exception("Not in an AppContainer");
    Append("AppContainer=1");
    var folder=Directory.GetCurrentDirectory();
    try{using(var f=File.OpenRead(Path.Combine(Directory.GetParent(folder).FullName,"private-canary.txt"))){throw new Exception("Canary accessible");}}
    catch(UnauthorizedAccessException){Append("Outside canary access denied");}
    foreach(string path in new[]{Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),@"Python311\python.exe"),Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),@"Programs\Python\Python311\python.exe")}){
      bool readable=false;
      try{using(var f=File.OpenRead(path)){readable=true;}}
      catch(UnauthorizedAccessException){}catch(IOException){}
      Append("Existing interpreter readable="+readable);
      if(readable)throw new Exception("Host interpreter available");
    }
    Append("Empty home, isolated temp, system-only PATH.");
    if(File.Exists("Install.exe")&&!Directory.Exists("install-test")){
      int rc=Run(Path.Combine(folder,"Install.exe"),"/test",false);Append("Installer exit="+rc);if(rc!=0)return rc;
    }
    int node=Run(Path.Combine(folder,"install-test","DongBean.exe"),"--preserve-symlinks --preserve-symlinks-main -e \"console.log('Electron',process.version,typeof require('node:sqlite').DatabaseSync)\"",true);
    if(node!=0)return node;
    return Run(Path.Combine(folder,"install-test","resources","python23","python.exe"),"-I -B -X utf8 -u offline23.py",false);
  }
  static int Main(string[] args){
    if(args.Length==1&&args[0]=="--inside"){
      try{return Inside();}catch(Exception e){try{Append(e.ToString());}catch{}return 8;}
    }
    if(IntPtr.Size!=8||args.Length!=1)throw new ArgumentException("Specify fresh test staging folder.");
    var root=Path.GetFullPath(args[0]);
    if(!Path.GetFileName(root).StartsWith("M23-clean-")||!File.Exists(Path.Combine(root,"Harness.exe"))||
      File.Exists(Path.Combine(root,"isolated.log"))||!File.Exists(Path.Combine(Directory.GetParent(root).FullName,"private-canary.txt")))throw new Exception("Only fresh isolated test folders");
    for(DirectoryInfo d=new DirectoryInfo(root);d!=null;d=d.Parent)if((d.Attributes&FileAttributes.ReparsePoint)!=0)throw new Exception("Invalid directory");
    string id="DongBean.Test."+Guid.NewGuid().ToString("N");
    IntPtr sid;
    int r=CreateAppContainerProfile(id,id,id,IntPtr.Zero,0,out sid);if(r!=0)throw new Exception("Profile HRESULT "+r.ToString("X"));
    try{return Start(root,sid);}
    finally{FreeSid(sid);int rc=DeleteAppContainerProfile(id);Console.WriteLine("Temporary profile cleanup HRESULT "+rc);}
  }
}
