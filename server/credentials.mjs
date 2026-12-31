import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { reject } from './storage.mjs'

// WinCred uses the local Windows user's vault. Secret input is passed on stdin.
const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class IdeaVault {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct Credential {
    public UInt32 Flags, Type;
    public string TargetName, Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public UInt32 Size;
    public IntPtr Blob;
    public UInt32 Persist, AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias, UserName;
  }
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool CredWriteW(ref Credential data, uint flags);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool CredReadW(string target, uint type, uint flags, out IntPtr data);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool CredDeleteW(string target, uint type, uint flags);
  [DllImport("advapi32.dll")]
  static extern void CredFree(IntPtr data);
  public static string Run(string name, string op, string value) {
    if(op=="save"){
      Credential c=new Credential();
      c.Type=1; c.Persist=2; c.TargetName=name; c.UserName="DeepSeek";
      c.Size=(uint)(value.Length*2); c.Blob=Marshal.StringToCoTaskMemUni(value);
      try{if(!CredWriteW(ref c,0))throw new Exception();return "";}
      finally{Marshal.ZeroFreeCoTaskMemUnicode(c.Blob);}
    }
    if(op=="delete"){
      if(!CredDeleteW(name,1,0)&&Marshal.GetLastWin32Error()!=1168)throw new Exception();
      return "";
    }
    IntPtr ptr;
    if(!CredReadW(name,1,0,out ptr)){
      if(Marshal.GetLastWin32Error()==1168)return "";
      throw new Exception();
    }
    try{
      Credential c=(Credential)Marshal.PtrToStructure(ptr,typeof(Credential));
      return Marshal.PtrToStringUni(c.Blob,(int)c.Size/2);
    }finally{CredFree(ptr);}
  }
}
'@
[Console]::Write([IdeaVault]::Run($env:IB_TARGET,$env:IB_OP,[Console]::In.ReadToEnd()))
`

export function windowsVault(directory, service = 'DeepSeek') {
  const name =
    'IdeaBook/' +
    service +
    '/' +
    createHash('sha256').update(directory.toLowerCase()).digest('hex').slice(0, 20)
  return (op, key = '') =>
    new Promise((resolve, rejectPromise) => {
      const file = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      const p = execFile(
        file,
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          service === 'Kimi' ? script.replace('UserName="DeepSeek"', 'UserName="Kimi"') : script,
        ],
        {
          env: { ...process.env, IB_TARGET: name, IB_OP: op },
          windowsHide: true,
          timeout: 15000,
        },
        (err, out) => (err ? rejectPromise(Error('Windows 凭据管理器不可用。')) : resolve(out)),
      )
      p.stdin.on('error', () => {})
      p.stdin.end(key)
    })
}

export async function credentials(vault) {
  let stored = '',
    failure = false
  if (vault)
    try {
      stored = await vault('read')
    } catch {
      failure = true
    }
  async function update(key) {
    if (!vault) reject(400, '当前环境不支持 Windows 凭据管理器。')
    try {
      await vault(key ? 'save' : 'delete', key)
      stored = key
      failure = false
    } catch {
      reject(500, '无法更新 Windows 凭据管理器。可先使用会话密钥。')
    }
  }
  return {
    update,
    key: () => stored,
    status: () => ({ savedKey: !!stored, canSave: !!vault, vaultError: failure }),
  }
}
