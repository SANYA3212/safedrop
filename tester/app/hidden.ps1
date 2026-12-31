# Запускает программу на отдельном невидимом рабочем столе Windows: ни окон, ни мигания на экране.
# Всё, что она запустила сама (WebView2), закрывается вместе с этим скриптом.
param([Parameter(Mandatory)][string]$Exe, [string]$Dir = ".", [int]$Owner = 0)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Hidden {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int cb; public string r, desktop, title; public int x, y, w, h, cx, cy, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr p, t; public int pid, tid; }
  [StructLayout(LayoutKind.Sequential)] struct LIM { public long a, b; public int flags; public UIntPtr min, max; public int n; public UIntPtr aff; public int pri, sch; }
  [StructLayout(LayoutKind.Sequential)] struct EXT { public LIM l; public ulong i1, i2, i3, i4, i5, i6; public UIntPtr m1, m2, m3, m4; }
  [DllImport("user32", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktopW(string n, IntPtr d, IntPtr m, int f, uint a, IntPtr s);
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string a, string c, IntPtr p, IntPtr t, bool inh, uint f, IntPtr env, string dir, ref SI si, out PI pi);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr a, string n);
  [DllImport("kernel32", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr j, int c, ref EXT i, int n);
  [DllImport("kernel32", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32")] static extern int ResumeThread(IntPtr t);
  [DllImport("kernel32")] static extern int WaitForSingleObject(IntPtr h, int ms);
  public static void Run(string exe, string dir, int owner) {
    if (CreateDesktopW("SafeDropTester", IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero) == IntPtr.Zero) throw new Exception("CreateDesktop: " + Marshal.GetLastWin32Error());
    var job = CreateJobObjectW(IntPtr.Zero, null); var x = new EXT(); x.l.flags = 0x2000;
    if (!SetInformationJobObject(job, 9, ref x, Marshal.SizeOf(x))) throw new Exception("Job: " + Marshal.GetLastWin32Error());
    var si = new SI(); si.cb = Marshal.SizeOf(si); si.desktop = "SafeDropTester"; PI pi;
    if (!CreateProcessW(exe, null, IntPtr.Zero, IntPtr.Zero, false, 0x4 | 0x4000, IntPtr.Zero, dir, ref si, out pi)) throw new Exception("CreateProcess: " + Marshal.GetLastWin32Error());
    if (!AssignProcessToJobObject(job, pi.p)) throw new Exception("Assign: " + Marshal.GetLastWin32Error());
    ResumeThread(pi.t); Console.WriteLine("pid " + pi.pid); while (WaitForSingleObject(pi.p, 1000) != 0) { if (owner == 0) continue; try { System.Diagnostics.Process.GetProcessById(owner); } catch (ArgumentException) { return; } }
  }
}
'@
[Hidden]::Run($Exe, $Dir, $Owner)
