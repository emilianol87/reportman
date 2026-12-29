using System;
using System.Collections.Concurrent;
using System.ComponentModel;
using System.Drawing.Printing;
using System.Runtime.InteropServices;

namespace Reportman.Drawing.Forms
{
    /// <summary>
    /// Full DEVMODE per printer, captured on first use. In a process that runs for days, as a print server, the default
    /// settings the driver returns can change from the ones it gave at first: each print starts from the captured ones.
    /// </summary>
    public static class DevModeCache
    {
        // Offsets in DEVMODEW
        private const int DM_SIZE_OFFSET = 68;
        private const int DM_DRIVEREXTRA_OFFSET = 70;
        private const uint GMEM_MOVEABLE = 0x0002;

        private static readonly ConcurrentDictionary<string, byte[]> devmodes =
            new ConcurrentDictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GlobalLock(IntPtr hMem);
        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GlobalUnlock(IntPtr hMem);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GlobalFree(IntPtr hMem);

        /// <summary>
        /// Captures the printer DEVMODE if not captured yet
        /// </summary>
        public static void CaptureFirstDevMode(string printerName)
        {
            devmodes.GetOrAdd(printerName, ReadDevMode);
        }

        /// <summary>
        /// Applies the captured DEVMODE. Call after PrinterName and before Copies/Duplex/Collate
        /// </summary>
        public static void ModifyDevMode(PrinterSettings settings)
        {
            byte[] devmode = devmodes.GetOrAdd(settings.PrinterName, ReadDevMode);
            IntPtr hdevmode = GlobalAlloc(GMEM_MOVEABLE, (UIntPtr)devmode.Length);
            if (hdevmode == IntPtr.Zero)
                throw new Win32Exception(Marshal.GetLastWin32Error());
            try
            {
                IntPtr pointer = GlobalLock(hdevmode);
                if (pointer == IntPtr.Zero)
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                try
                {
                    Marshal.Copy(devmode, 0, pointer, devmode.Length);
                }
                finally
                {
                    GlobalUnlock(hdevmode);
                }
                // SetHdevmode copies the data
                settings.SetHdevmode(hdevmode);
            }
            finally
            {
                GlobalFree(hdevmode);
            }
        }

        private static byte[] ReadDevMode(string printerName)
        {
            // Fresh settings: driver default
            PrinterSettings settings = new PrinterSettings();
            settings.PrinterName = printerName;
            IntPtr hdevmode = settings.GetHdevmode();
            try
            {
                IntPtr pointer = GlobalLock(hdevmode);
                if (pointer == IntPtr.Zero)
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                try
                {
                    int size = (ushort)Marshal.ReadInt16(pointer, DM_SIZE_OFFSET)
                        + (ushort)Marshal.ReadInt16(pointer, DM_DRIVEREXTRA_OFFSET);
                    byte[] devmode = new byte[size];
                    Marshal.Copy(pointer, devmode, 0, size);
                    return devmode;
                }
                finally
                {
                    GlobalUnlock(hdevmode);
                }
            }
            finally
            {
                GlobalFree(hdevmode);
            }
        }
    }
}
