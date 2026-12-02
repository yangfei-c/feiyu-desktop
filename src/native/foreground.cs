using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class Foreground
{
    private delegate void WinEventProc(IntPtr hook, uint eventType, IntPtr hwnd, int objectId, int childId, uint threadId, uint time);
    private static readonly WinEventProc Callback = OnForeground;
    private static uint ignoredProcess;
    private static IntPtr previousWindow;

    [StructLayout(LayoutKind.Sequential)]
    private struct Message
    {
        public IntPtr Hwnd;
        public uint Id;
        public UIntPtr WParam;
        public IntPtr LParam;
        public uint Time;
        public int X;
        public int Y;
        public uint Private;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module, WinEventProc proc, uint process, uint thread, uint flags);

    [DllImport("user32.dll")]
    private static extern bool UnhookWinEvent(IntPtr hook);

    [DllImport("user32.dll")]
    private static extern int GetMessage(out Message message, IntPtr hwnd, uint min, uint max);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint process);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hwnd);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hwnd);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hwnd, out Rect bounds);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);

    [DllImport("user32.dll")]
    private static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);

    private static void ListenForRaise(long handle, uint owner)
    {
        IntPtr hwnd = new IntPtr(handle);
        string command;
        while ((command = Console.ReadLine()) != null)
        {
            if (command != "raise") continue;
            uint process;
            if (GetWindowThreadProcessId(hwnd, out process) != 0 && process == owner && IsWindowVisible(hwnd))
            {
                const uint NoSize = 0x0001, NoMove = 0x0002, NoActivate = 0x0010, NoOwnerZOrder = 0x0200;
                SetWindowPos(hwnd, new IntPtr(-1), 0, 0, 0, 0, NoSize | NoMove | NoActivate | NoOwnerZOrder);
            }
        }
    }

    [DllImport("user32.dll")]
    private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    [DllImport("user32.dll")]
    private static extern uint GetClipboardSequenceNumber();

    private static int CopySelection()
    {
        const uint KeyUp = 0x0002;
        const byte VkShift = 0x10, VkControl = 0x11, VkMenu = 0x12, VkC = 0x43;
        IntPtr target = GetForegroundWindow();
        if (target == IntPtr.Zero) return 3;
        uint beforeSeq = GetClipboardSequenceNumber();

        // 先释放可能按住的修饰键（例如触发全局快捷键时的 Alt / Shift）
        keybd_event(VkMenu, 0, KeyUp, UIntPtr.Zero);
        keybd_event(VkShift, 0, KeyUp, UIntPtr.Zero);
        Thread.Sleep(25);
        // 注入前复核前台窗口未切换，避免把 Ctrl+C 发错窗口
        if (GetForegroundWindow() != target) return 4;

        keybd_event(VkControl, 0, 0, UIntPtr.Zero);
        keybd_event(VkC, 0, 0, UIntPtr.Zero);
        Thread.Sleep(20);
        keybd_event(VkC, 0, KeyUp, UIntPtr.Zero);
        keybd_event(VkControl, 0, KeyUp, UIntPtr.Zero);

        for (int i = 0; i < 10; i++)
        {
            if (GetClipboardSequenceNumber() != beforeSeq) return 0;
            Thread.Sleep(25);
        }
        return 3;
    }

    [DllImport("kernel32.dll")]
    private static extern IntPtr OpenProcess(uint access, bool inherit, int process);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder path, ref int size);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    private static int FindSnipaste()
    {
        bool running = false;
        using (Process self = Process.GetCurrentProcess())
        foreach (Process candidate in Process.GetProcessesByName("Snipaste"))
        using (candidate)
        {
            try
            {
                if (candidate.SessionId != self.SessionId) continue;
                running = true;
                IntPtr process = OpenProcess(0x1000, false, candidate.Id);
                if (process == IntPtr.Zero) continue;
                try
                {
                    StringBuilder path = new StringBuilder(32768);
                    int size = path.Capacity;
                    if (QueryFullProcessImageName(process, 0, path, ref size))
                    {
                        Console.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(path.ToString())));
                        return 0;
                    }
                }
                finally { CloseHandle(process); }
            }
            catch (InvalidOperationException) { }
        }
        return running ? 0 : 4;
    }

    private static int Capture(long handle, uint expectedProcess)
    {
        SetProcessDPIAware();
        IntPtr hwnd = new IntPtr(handle);
        uint process;
        if (GetWindowThreadProcessId(hwnd, out process) == 0 || process != expectedProcess) return 7;
        Rect bounds;
        if (!IsWindowVisible(hwnd) || IsIconic(hwnd) || !GetWindowRect(hwnd, out bounds)) return 8;
        int width = bounds.Right - bounds.Left;
        int height = bounds.Bottom - bounds.Top;
        if (width < 2 || height < 2 || (long)width * height > 36000000) return 4;
        StringBuilder title = new StringBuilder(260);
        if (GetWindowText(hwnd, title, title.Capacity) == 0) return 9;

        using (Bitmap image = new Bitmap(width, height, PixelFormat.Format24bppRgb))
        {
            using (Graphics graphics = Graphics.FromImage(image))
            {
                IntPtr context = graphics.GetHdc();
                try { if (!PrintWindow(hwnd, context, 2) && !PrintWindow(hwnd, context, 0)) return 5; }
                finally { graphics.ReleaseHdc(context); }
            }
            bool hasVisiblePixels = false;
            for (int x = 1; x < 12 && !hasVisiblePixels; x++)
            for (int y = 1; y < 12 && !hasVisiblePixels; y++)
            {
                Color pixel = image.GetPixel(x * width / 12, y * height / 12);
                hasVisiblePixels = pixel.R > 10 || pixel.G > 10 || pixel.B > 10;
            }
            if (!hasVisiblePixels) return 6;

            double scale = Math.Min(1.0, 2200.0 / Math.Max(width, height));
            using (Bitmap resized = new Bitmap(image, Math.Max(1, (int)(width * scale)), Math.Max(1, (int)(height * scale))))
            using (MemoryStream output = new MemoryStream())
            {
                resized.Save(output, ImageFormat.Png);
                if (output.Length > 8 * 1024 * 1024) { output.SetLength(0); resized.Save(output, ImageFormat.Jpeg); }
                Console.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(title.ToString())));
                Console.WriteLine(Convert.ToBase64String(output.ToArray()));
            }
        }
        return 0;
    }

    private static void OnForeground(IntPtr hook, uint type, IntPtr hwnd, int obj, int child, uint thread, uint time)
    {
        if (hwnd == IntPtr.Zero) return;
        IntPtr root = GetAncestor(hwnd, 2);
        if (root != IntPtr.Zero) hwnd = root;
        uint pid;
        if (GetWindowThreadProcessId(hwnd, out pid) == 0) return;
        if (pid == ignoredProcess) { previousWindow = IntPtr.Zero; return; }
        if (hwnd == previousWindow) return;

        StringBuilder name = new StringBuilder(128);
        GetClassName(hwnd, name, name.Capacity);
        switch (name.ToString())
        {
            case "Shell_TrayWnd":
            case "Shell_SecondaryTrayWnd":
            case "Progman":
            case "WorkerW":
                return;
        }

        previousWindow = hwnd;
        Console.WriteLine(hwnd.ToInt64() + " " + pid);
        Console.Out.Flush();
    }

    private static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--find-snipaste") return FindSnipaste();
        if (args.Length == 1 && args[0] == "--copy-selection") return CopySelection();
        long handle;
        uint captureProcess;
        if (args.Length == 3 && args[0] == "--capture" && Int64.TryParse(args[1], out handle) && UInt32.TryParse(args[2], out captureProcess))
            return Capture(handle, captureProcess);
        if (args.Length < 1 || args.Length > 2 || !UInt32.TryParse(args[0], out ignoredProcess)) return 2;
        if (args.Length == 2)
        {
            long ownerWindow;
            if (!Int64.TryParse(args[1], out ownerWindow)) return 2;
            Thread input = new Thread(delegate() { ListenForRaise(ownerWindow, ignoredProcess); });
            input.IsBackground = true;
            input.Start();
        }
        const uint EventSystemForeground = 3;
        IntPtr hook = SetWinEventHook(EventSystemForeground, EventSystemForeground, IntPtr.Zero, Callback, 0, 0, 0);
        if (hook == IntPtr.Zero) return 3;
        OnForeground(hook, EventSystemForeground, GetForegroundWindow(), 0, 0, 0, 0);
        try
        {
            Message message;
            while (GetMessage(out message, IntPtr.Zero, 0, 0) > 0) { }
        }
        finally { UnhookWinEvent(hook); }
        return 0;
    }
}
